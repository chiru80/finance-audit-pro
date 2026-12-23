-- Apply before the new client. Old clients must refresh to send a retry key.
DROP FUNCTION public.record_weekly_payment(UUID,BIGINT,TEXT,TEXT,TEXT);
CREATE OR REPLACE FUNCTION record_weekly_payment(
    p_customer_id UUID,
    p_amount_paise BIGINT,
    p_method TEXT,
    p_reference TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL,
    p_request_key TEXT DEFAULT NULL,
    p_collection_date DATE DEFAULT CURRENT_DATE
)
RETURNS TABLE(
    success BOOLEAN,
    payment_id UUID,
    error_message TEXT,
    allocated_paise BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_profile_id UUID;
    v_total_weeks INTEGER;
    v_payment_id UUID;
    v_allocated BIGINT;
    v_allow_partial BOOLEAN := TRUE;
    v_direction TEXT := 'fifo';
    v_schedule_count INTEGER := 0;
    v_total_remaining BIGINT := 0;
    v_target_week_remaining BIGINT;
    v_min_required BIGINT;
BEGIN
    IF p_amount_paise <= 0 THEN
        RETURN QUERY SELECT FALSE, NULL::UUID, 'Amount must be greater than 0'::TEXT, 0::BIGINT;
        RETURN;
    END IF;

    IF p_method NOT IN ('cash', 'online', 'cheque', 'other') THEN
        RETURN QUERY SELECT FALSE, NULL::UUID, 'Invalid payment method'::TEXT, 0::BIGINT;
        RETURN;
    END IF;

    SELECT c.profile_id, COALESCE(c.total_weeks, 12)
    INTO v_profile_id, v_total_weeks
    FROM customers c
    WHERE c.id = p_customer_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, NULL::UUID, 'Customer not found'::TEXT, 0::BIGINT;
        RETURN;
    END IF;

    IF auth.uid() IS NULL OR v_profile_id IS DISTINCT FROM auth.uid() THEN
        RETURN QUERY SELECT FALSE, NULL::UUID, 'Access denied - customer does not belong to you'::TEXT, 0::BIGINT;
        RETURN;
    END IF;

    IF NOT is_app_owner() OR p_request_key IS NULL OR length(trim(p_request_key)) NOT BETWEEN 1 AND 160
       OR p_collection_date IS NULL OR p_collection_date > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
        RAISE EXCEPTION 'Invalid owner, request key or collection date';
    END IF;
    -- Serialize per customer before checking retries, including retries after payoff.
    SELECT p.id INTO v_payment_id FROM payments p
    WHERE p.profile_id = v_profile_id AND p.idempotency_key = p_request_key;
    IF FOUND THEN
        IF NOT EXISTS (SELECT 1 FROM payments p WHERE p.id = v_payment_id
            AND p.customer_id = p_customer_id AND p.amount = p_amount_paise
            AND p.payment_method = p_method AND p.payment_date = p_collection_date
            AND p.reference IS NOT DISTINCT FROM p_reference AND p.notes IS NOT DISTINCT FROM p_notes) THEN
            RAISE EXCEPTION 'Request key reused for a different payment';
        END IF;
        RETURN QUERY SELECT TRUE, v_payment_id, NULL::TEXT, p_amount_paise;
        RETURN;
    END IF;

    -- Auto-initialize schedules only if the customer has no schedules at all yet
    SELECT COUNT(*) INTO v_schedule_count
    FROM weekly_schedules
    WHERE customer_id = p_customer_id;

    IF v_schedule_count = 0 THEN
        PERFORM generate_weekly_schedules(p_customer_id, v_total_weeks);
        SELECT COUNT(*) INTO v_schedule_count
        FROM weekly_schedules
        WHERE customer_id = p_customer_id;
    END IF;

    -- Calculate exact remaining unpaid balance across all weeks
    SELECT COALESCE(SUM(GREATEST(0::BIGINT, ws.due_amount - COALESCE(alloc.paid_amt, 0::BIGINT))), 0::BIGINT)
    INTO v_total_remaining
    FROM weekly_schedules ws
    LEFT JOIN (
        SELECT pa.schedule_id, SUM(pa.amount)::BIGINT AS paid_amt
        FROM payment_allocations pa
        JOIN payments p ON p.id = pa.payment_id
        LEFT JOIN payment_history ph ON ph.original_payment_id = p.id
        WHERE p.customer_id = p_customer_id
          AND COALESCE(ph.reversed, FALSE) = FALSE
        GROUP BY pa.schedule_id
    ) alloc ON alloc.schedule_id = ws.id
    WHERE ws.customer_id = p_customer_id
      AND ws.paid = FALSE
      AND ws.due_amount > 0;

    IF v_schedule_count > 0 AND v_total_remaining <= 0 THEN
        RETURN QUERY SELECT
            FALSE,
            NULL::UUID,
            'Loan completed — all weekly installments are already paid in full. No further collections allowed.'::TEXT,
            0::BIGINT;
        RETURN;
    END IF;

    IF v_schedule_count > 0 AND p_amount_paise > v_total_remaining THEN
        RETURN QUERY SELECT
            FALSE,
            NULL::UUID,
            format(
                'Amount (₹%s) exceeds remaining unpaid balance (₹%s) across unpaid weeks.',
                to_char((p_amount_paise::NUMERIC / 100), 'FM999999990.00'),
                to_char((v_total_remaining::NUMERIC / 100), 'FM999999990.00')
            )::TEXT,
            0::BIGINT;
        RETURN;
    END IF;

    SELECT COALESCE((SELECT value FROM settings WHERE key = 'allow_partial_payments'), 'true') = 'true'
    INTO v_allow_partial;

    SELECT COALESCE((SELECT value FROM settings WHERE key = 'payment_allocation_direction'), 'fifo')
    INTO v_direction;

    IF NOT v_allow_partial AND v_schedule_count > 0 THEN
        SELECT GREATEST(0::BIGINT, ws.due_amount - COALESCE(alloc.paid_amt, 0::BIGINT))
        INTO v_target_week_remaining
        FROM weekly_schedules ws
        LEFT JOIN (
            SELECT pa.schedule_id, SUM(pa.amount)::BIGINT AS paid_amt
            FROM payment_allocations pa
            JOIN payments p ON p.id = pa.payment_id
            LEFT JOIN payment_history ph ON ph.original_payment_id = p.id
            WHERE p.customer_id = p_customer_id
              AND COALESCE(ph.reversed, FALSE) = FALSE
            GROUP BY pa.schedule_id
        ) alloc ON alloc.schedule_id = ws.id
        WHERE ws.customer_id = p_customer_id
          AND ws.paid = FALSE
          AND ws.due_amount > 0
          AND GREATEST(0::BIGINT, ws.due_amount - COALESCE(alloc.paid_amt, 0::BIGINT)) > 0
        ORDER BY
            CASE WHEN v_direction = 'lifo' THEN ws.due_date END DESC,
            CASE WHEN v_direction <> 'lifo' THEN ws.due_date END ASC
        LIMIT 1;

        IF v_target_week_remaining IS NOT NULL THEN
            v_min_required := LEAST(v_target_week_remaining, v_total_remaining);
            IF p_amount_paise < v_min_required THEN
                RETURN QUERY SELECT
                    FALSE,
                    NULL::UUID,
                    'Partial payments are disabled; amount must cover the next unpaid week balance'::TEXT,
                    0::BIGINT;
                RETURN;
            END IF;
        END IF;
    END IF;

    INSERT INTO payments (
        customer_id, profile_id, amount, payment_method, reference, payment_date, notes, created_at, idempotency_key
    ) VALUES (
        p_customer_id, v_profile_id, p_amount_paise, p_method, p_reference, p_collection_date, p_notes, NOW(), p_request_key
    ) RETURNING id INTO v_payment_id;

    PERFORM allocate_payment_to_schedules(v_payment_id, p_customer_id, p_amount_paise, v_direction);

    SELECT COALESCE(SUM(pa.amount), 0)::BIGINT INTO v_allocated
    FROM payment_allocations pa
    WHERE pa.payment_id = v_payment_id;

    IF v_allocated <> p_amount_paise THEN
        RAISE EXCEPTION 'Payment could not be fully allocated';
    END IF;
    PERFORM log_audit_entry(
        v_profile_id, 'payment_made', 'payments', v_payment_id, NULL,
        jsonb_build_object('customer_id', p_customer_id, 'amount', p_amount_paise, 'method', p_method, 'reference', p_reference)
    );

    RETURN QUERY SELECT TRUE, v_payment_id, NULL::TEXT, COALESCE(v_allocated, 0::BIGINT);
END;
$$;

REVOKE ALL ON FUNCTION public.record_weekly_payment(UUID, BIGINT, TEXT, TEXT, TEXT, TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_weekly_payment(UUID, BIGINT, TEXT, TEXT, TEXT, TEXT, DATE) TO authenticated;

CREATE OR REPLACE FUNCTION reverse_payment(
    p_payment_id UUID,
    p_reason TEXT
)
RETURNS TABLE(success BOOLEAN, error_message TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_profile_id UUID;
    v_customer_id UUID;
    v_already_reversed BOOLEAN;
    v_total_due BIGINT := 0;
    v_total_allocated BIGINT := 0;
    v_new_balance BIGINT := 0;
    v_new_credit BIGINT := 0;
BEGIN
    IF p_reason IS NULL OR length(trim(p_reason)) = 0 THEN
        RETURN QUERY SELECT FALSE, 'A reversal reason is required'::TEXT;
        RETURN;
    END IF;

    SELECT p.profile_id, p.customer_id
    INTO v_profile_id, v_customer_id
    FROM payments p
    WHERE p.id = p_payment_id;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'Payment not found'::TEXT;
        RETURN;
    END IF;

    IF auth.uid() IS NULL OR v_profile_id IS DISTINCT FROM auth.uid() THEN
        RETURN QUERY SELECT FALSE, 'Access denied'::TEXT;
        RETURN;
    END IF;

    IF NOT is_app_owner() THEN RAISE EXCEPTION 'Owner access required'; END IF;
    PERFORM 1 FROM customers WHERE id = v_customer_id FOR UPDATE;
    SELECT COALESCE(ph.reversed, FALSE) INTO v_already_reversed
    FROM payment_history ph
    WHERE ph.original_payment_id = p_payment_id;

    IF NOT FOUND THEN RAISE EXCEPTION 'Missing payment history'; END IF;
    IF v_already_reversed THEN
        RETURN QUERY SELECT FALSE, 'Payment is already reversed'::TEXT;
        RETURN;
    END IF;

    UPDATE payment_history
    SET reversed = TRUE,
        reversed_reason = p_reason,
        reversed_at = NOW()
    WHERE original_payment_id = p_payment_id;

    UPDATE weekly_schedules
    SET paid = FALSE,
        payment_id = NULL,
        updated_at = NOW()
    WHERE customer_id = v_customer_id
      AND id IN (SELECT pa.schedule_id FROM payment_allocations pa WHERE pa.payment_id = p_payment_id);

    -- Reversing a ledger entry does not issue a refund at the gateway.

    SELECT COALESCE(SUM(ws.due_amount), 0)::BIGINT INTO v_total_due
    FROM weekly_schedules ws
    WHERE ws.customer_id = v_customer_id;

    SELECT COALESCE(SUM(pa.amount), 0)::BIGINT INTO v_total_allocated
    FROM payment_allocations pa
    JOIN payments p ON p.id = pa.payment_id
    LEFT JOIN payment_history ph ON ph.original_payment_id = p.id
    WHERE p.customer_id = v_customer_id
      AND COALESCE(ph.reversed, FALSE) = FALSE;

    v_new_credit := GREATEST(0::BIGINT, v_total_allocated - v_total_due);
    v_new_balance := GREATEST(0::BIGINT, v_total_due - v_total_allocated);

    UPDATE customers c
    SET outstanding_balance = v_new_balance,
        total_paid = v_total_allocated,
        total_due = v_total_due,
        credit_balance = v_new_credit,
        updated_at = NOW()
    WHERE c.id = v_customer_id;

    PERFORM log_audit_entry(
        v_profile_id,
        'payment_reversed',
        'payments',
        p_payment_id,
        NULL,
        jsonb_build_object('reason', p_reason, 'customer_id', v_customer_id)
    );

    RETURN QUERY SELECT TRUE, NULL::TEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_online_payment_status(
    p_payment_id UUID, p_new_status TEXT, p_paid_at TIMESTAMPTZ DEFAULT NULL
) RETURNS TABLE(success BOOLEAN, error_message TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    op online_payments%ROWTYPE;
    posted RECORD;
    paid_time timestamptz := COALESCE(p_paid_at,now());
BEGIN
    IF NOT is_app_owner() OR p_new_status IS NULL OR p_new_status NOT IN ('completed','failed') THEN
        RAISE EXCEPTION 'Invalid owner or reconciliation status';
    END IF;
    SELECT o.* INTO STRICT op FROM online_payments o JOIN customers c ON c.id=o.customer_id
    WHERE o.id=p_payment_id AND c.profile_id=auth.uid() FOR UPDATE OF c;
    SELECT * INTO STRICT op FROM online_payments WHERE id=p_payment_id FOR UPDATE;
    IF op.status=p_new_status AND (op.status='failed' OR op.payment_id IS NOT NULL) THEN
        RETURN QUERY SELECT true,NULL::text;
        RETURN;
    END IF;
    IF op.status <> 'pending' OR op.payment_id IS NOT NULL THEN
        RAISE EXCEPTION 'Already processed or linked. Review ledger before reconciling.';
    END IF;
    IF p_new_status='completed' THEN
        -- A manual collection with the same reference needs human matching.
        IF EXISTS (SELECT 1 FROM payments p WHERE p.customer_id=op.customer_id
                   AND p.payment_method='online' AND p.reference=op.transaction_id) THEN
            RAISE EXCEPTION 'Online reference already exists in ledger';
        END IF;
        SELECT * INTO STRICT posted FROM record_weekly_payment(
            op.customer_id,op.amount,'online',op.transaction_id,NULL,'gateway:'||op.id,
            (paid_time AT TIME ZONE 'Asia/Kolkata')::date);
        IF NOT posted.success THEN
            RETURN QUERY SELECT false, posted.error_message;
            RETURN;
        END IF;
        op.payment_id := posted.payment_id;
    END IF;
    UPDATE online_payments SET status=p_new_status, payment_id=op.payment_id,
        paid_at=CASE WHEN p_new_status='completed' THEN paid_time END WHERE id=op.id;
    RETURN QUERY SELECT true,NULL::text;
END;
$$;

UPDATE online_payments SET paid_at=NULL WHERE status IN ('failed','pending') AND paid_at IS NOT NULL;
REVOKE INSERT,UPDATE,DELETE ON payments,payment_history,payment_allocations FROM authenticated,anon;
REVOKE UPDATE,DELETE ON online_payments FROM authenticated,anon;
CREATE POLICY pending_only ON online_payments AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (status='pending' AND payment_id IS NULL AND paid_at IS NULL);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['profiles','customers','weekly_schedules','payments','payment_history',
        'payment_allocations','online_payments','absences','villages','audit_logs','settings']
    LOOP
        EXECUTE format('CREATE POLICY owner_required ON public.%I AS RESTRICTIVE TO authenticated
          USING (public.is_app_owner()) WITH CHECK (public.is_app_owner())',t);
    END LOOP;
END $$;

CREATE VIEW public.open_installments WITH (security_invoker=true) AS
SELECT s.customer_id,s.due_date,
    greatest(0,s.due_amount-coalesce(sum(a.amount) FILTER (WHERE h.reversed IS NOT TRUE),0))::bigint AS remaining
FROM weekly_schedules s LEFT JOIN payment_allocations a ON a.schedule_id=s.id
LEFT JOIN payment_history h ON h.original_payment_id=a.payment_id
WHERE NOT s.paid GROUP BY s.id;
GRANT SELECT ON public.open_installments TO authenticated;

CREATE FUNCTION public.collection_totals(p_today date)
RETURNS TABLE(week_remaining bigint, overdue bigint, overdue_customers bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT coalesce(sum(remaining) FILTER (WHERE due_date BETWEEN date_trunc('week',p_today)::date
      AND date_trunc('week',p_today)::date+6),0)::bigint,
      coalesce(sum(remaining) FILTER (WHERE due_date < p_today),0)::bigint,
      count(DISTINCT customer_id) FILTER (WHERE due_date < p_today AND remaining>0)
  FROM open_installments;
$$;
REVOKE EXECUTE ON FUNCTION public.collection_totals(date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.collection_totals(date) TO authenticated;
