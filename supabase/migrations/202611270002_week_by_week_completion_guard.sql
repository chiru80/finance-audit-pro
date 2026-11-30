-- Finance Audit Pro - Week-by-Week Allocation & Loan Completion Closure Guard
-- Migration: 202611270002_week_by_week_completion_guard.sql
-- Fixes:
--   1. allocate_payment_to_schedules now subtracts prior non-reversed allocations per week
--      so partial payments accumulate cleanly week-by-week without over-allocating a week
--      and mark weekly_schedules.paid = TRUE as soon as cumulative allocations >= due_amount.
--   2. record_weekly_payment enforces week-by-week remaining balance checks:
--      - Blocks additional collections once all scheduled weeks are paid in full (loan completed)
--      - Blocks overpayments exceeding remaining unpaid balance across unpaid weeks
--      - Evaluates allow_partial_payments against actual next-week remaining balance

CREATE OR REPLACE FUNCTION allocate_payment_to_schedules(
    p_payment_id UUID,
    p_customer_id UUID,
    p_amount BIGINT,
    p_direction TEXT DEFAULT 'fifo'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    remaining_amount BIGINT := p_amount;
    schedule_rec RECORD;
    already_allocated BIGINT;
    week_remaining BIGINT;
    allocated_amount BIGINT;
BEGIN
    IF auth.uid() IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM payments p
        WHERE p.id = p_payment_id AND p.customer_id = p_customer_id AND p.profile_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'Access denied: payment does not belong to the current user';
    END IF;

    IF p_direction = 'lifo' THEN
        FOR schedule_rec IN
            SELECT ws.id, ws.due_amount, ws.due_date
            FROM weekly_schedules ws
            WHERE ws.customer_id = p_customer_id AND ws.paid = FALSE AND ws.due_amount > 0
            ORDER BY ws.due_date DESC, ws.week_start_date DESC
        LOOP
            IF remaining_amount <= 0 THEN EXIT; END IF;

            SELECT COALESCE(SUM(pa.amount), 0)::BIGINT INTO already_allocated
            FROM payment_allocations pa
            JOIN payments p ON p.id = pa.payment_id
            LEFT JOIN payment_history ph ON ph.original_payment_id = p.id
            WHERE pa.schedule_id = schedule_rec.id
              AND COALESCE(ph.reversed, FALSE) = FALSE;

            week_remaining := GREATEST(0::BIGINT, schedule_rec.due_amount - already_allocated);
            IF week_remaining <= 0 THEN
                UPDATE weekly_schedules
                SET paid = TRUE, updated_at = NOW()
                WHERE id = schedule_rec.id;
                CONTINUE;
            END IF;

            allocated_amount := LEAST(remaining_amount, week_remaining);
            INSERT INTO payment_allocations (payment_id, schedule_id, amount)
            VALUES (p_payment_id, schedule_rec.id, allocated_amount);

            UPDATE weekly_schedules
            SET paid = ((already_allocated + allocated_amount) >= due_amount),
                payment_id = p_payment_id,
                updated_at = NOW()
            WHERE id = schedule_rec.id;

            remaining_amount := remaining_amount - allocated_amount;
        END LOOP;
    ELSE
        FOR schedule_rec IN
            SELECT ws.id, ws.due_amount, ws.due_date
            FROM weekly_schedules ws
            WHERE ws.customer_id = p_customer_id AND ws.paid = FALSE AND ws.due_amount > 0
            ORDER BY ws.due_date ASC, ws.week_start_date ASC
        LOOP
            IF remaining_amount <= 0 THEN EXIT; END IF;

            SELECT COALESCE(SUM(pa.amount), 0)::BIGINT INTO already_allocated
            FROM payment_allocations pa
            JOIN payments p ON p.id = pa.payment_id
            LEFT JOIN payment_history ph ON ph.original_payment_id = p.id
            WHERE pa.schedule_id = schedule_rec.id
              AND COALESCE(ph.reversed, FALSE) = FALSE;

            week_remaining := GREATEST(0::BIGINT, schedule_rec.due_amount - already_allocated);
            IF week_remaining <= 0 THEN
                UPDATE weekly_schedules
                SET paid = TRUE, updated_at = NOW()
                WHERE id = schedule_rec.id;
                CONTINUE;
            END IF;

            allocated_amount := LEAST(remaining_amount, week_remaining);
            INSERT INTO payment_allocations (payment_id, schedule_id, amount)
            VALUES (p_payment_id, schedule_rec.id, allocated_amount);

            UPDATE weekly_schedules
            SET paid = ((already_allocated + allocated_amount) >= due_amount),
                payment_id = p_payment_id,
                updated_at = NOW()
            WHERE id = schedule_rec.id;

            remaining_amount := remaining_amount - allocated_amount;
        END LOOP;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION record_weekly_payment(
    p_customer_id UUID,
    p_amount_paise BIGINT,
    p_method TEXT,
    p_reference TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL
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
    WHERE c.id = p_customer_id;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, NULL::UUID, 'Customer not found'::TEXT, 0::BIGINT;
        RETURN;
    END IF;

    IF auth.uid() IS NULL OR v_profile_id IS DISTINCT FROM auth.uid() THEN
        RETURN QUERY SELECT FALSE, NULL::UUID, 'Access denied - customer does not belong to you'::TEXT, 0::BIGINT;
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
        customer_id, profile_id, amount, payment_method, reference, payment_date, notes, created_at
    ) VALUES (
        p_customer_id, v_profile_id, p_amount_paise, p_method, p_reference, CURRENT_DATE, p_notes, NOW()
    ) RETURNING id INTO v_payment_id;

    PERFORM allocate_payment_to_schedules(v_payment_id, p_customer_id, p_amount_paise, v_direction);

    SELECT COALESCE(SUM(pa.amount), 0)::BIGINT INTO v_allocated
    FROM payment_allocations pa
    WHERE pa.payment_id = v_payment_id;

    PERFORM log_audit_entry(
        v_profile_id, 'payment_made', 'payments', v_payment_id, NULL,
        jsonb_build_object('customer_id', p_customer_id, 'amount', p_amount_paise, 'method', p_method, 'reference', p_reference)
    );

    RETURN QUERY SELECT TRUE, v_payment_id, NULL::TEXT, COALESCE(v_allocated, 0::BIGINT);
END;
$$;

REVOKE ALL ON FUNCTION public.record_weekly_payment(UUID, BIGINT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_weekly_payment(UUID, BIGINT, TEXT, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.allocate_payment_to_schedules(UUID, UUID, BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
