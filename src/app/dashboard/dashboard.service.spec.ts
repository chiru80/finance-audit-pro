import { Injector, runInInjectionContext } from '@angular/core';
import { firstValueFrom, take, toArray } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PendingPayment } from '../core/outbox.service';
import { SupabaseService } from '../supabase.service';
import {
  computeDashboardMetrics,
  computeDeltaPct,
  getDateRangeForPreset,
  type OperationsSnapshot,
} from './dashboard-analytics.utils';
import { DashboardService, aggregateMonthlyCollections } from './dashboard.service';

describe('aggregateMonthlyCollections', () => {
  const now = new Date('2026-03-15T12:00:00.000Z');

  it('returns six ordered calendar months and sums paise values within the range', () => {
    const result = aggregateMonthlyCollections(
      [
        { date: '2025-10-02', amount: 1000 },
        { date: '2025-10-20', amount: '250' },
        { date: '2026-03-07', amount: 75 },
        { date: '2025-09-30', amount: 9000 },
        { date: '2026-04-01', amount: 8000 },
      ],
      now,
    );

    expect(result).toEqual([
      { month: '2025-10', amount: 1250 },
      { month: '2025-11', amount: 0 },
      { month: '2025-12', amount: 0 },
      { month: '2026-01', amount: 0 },
      { month: '2026-02', amount: 0 },
      { month: '2026-03', amount: 75 },
    ]);
  });

  it('returns explicit zero-value months when no paid collections exist', () => {
    const result = aggregateMonthlyCollections([], now);

    expect(result).toHaveLength(6);
    expect(result.every(({ amount }) => amount === 0)).toBe(true);
  });
});

describe('getDateRangeForPreset & computeDeltaPct', () => {
  const now = new Date('2026-11-27T10:00:00');

  it('computes today, 7d, this_month, 30d, all, and normalizes swapped custom bounds', () => {
    expect(getDateRangeForPreset('today', now)).toEqual({
      from: '2026-11-27',
      to: '2026-11-27',
      label: 'Today',
    });
    expect(getDateRangeForPreset('7d', now)).toEqual({
      from: '2026-11-21',
      to: '2026-11-27',
      label: 'Last 7 Days',
    });
    expect(getDateRangeForPreset('this_month', now)).toEqual({
      from: '2026-11-01',
      to: '2026-11-27',
      label: 'This Month',
    });
    expect(getDateRangeForPreset('30d', now)).toEqual({
      from: '2026-10-29',
      to: '2026-11-27',
      label: 'Last 30 Days',
    });
    expect(getDateRangeForPreset('all', now)).toEqual({
      from: null,
      to: '2026-11-27',
      label: 'All Time',
    });
    expect(getDateRangeForPreset('custom', now, '2026-11-25', '2026-11-10')).toEqual({
      from: '2026-11-10',
      to: '2026-11-25',
      label: '2026-11-10 — 2026-11-25',
    });
  });

  it('returns null percentage when baseline is zero to avoid misleading infinity', () => {
    expect(computeDeltaPct(50000, 0)).toBeNull();
    expect(computeDeltaPct(125000, 100000)).toBe(25);
    expect(computeDeltaPct(75000, 100000)).toBe(-25);
  });
});

describe('computeDashboardMetrics', () => {
  // Friday Nov 27, 2026 (Current week Mon=2026-11-23..Sun=2026-11-29; Previous week 2026-11-16..2026-11-22)
  const now = new Date('2026-11-27T11:30:00');

  const snapshot: OperationsSnapshot = {
    fetchedAt: '2026-11-27T06:00:00.000Z',
    villages: [
      { id: 'v1', name: 'Kothuru', is_active: true },
      { id: 'v2', name: 'Rampuram', is_active: true },
    ],
    customers: [
      {
        id: 'c1',
        name: 'Srinu',
        phone: '9876543210',
        status: 'active',
        village_id: 'v1',
        village_name: 'Kothuru',
        loan_amount: 1000000,
        amount_given: 980000,
        weekly_due_amount: 50000,
        outstanding_balance: 50000,
        total_paid: 100000,
        total_due: 150000,
        credit_balance: 0,
      },
      {
        id: 'c2',
        name: 'Lakshmi',
        phone: '9876500000',
        status: 'active',
        village_id: 'v2',
        village_name: 'Rampuram',
        loan_amount: 500000,
        amount_given: 490000,
        weekly_due_amount: 50000,
        outstanding_balance: 50000,
        total_paid: 50000,
        total_due: 100000,
        credit_balance: 0,
      },
    ],
    payments: [
      // Reversed entry should NEVER count toward collections totals
      {
        id: 'p-rev',
        original_payment_id: 'p-rev',
        customer_id: 'c1',
        customer_name: 'Srinu',
        village_id: 'v1',
        village_name: 'Kothuru',
        amount: 99000,
        payment_method: 'cash',
        reference: 'REV-1',
        payment_date: '2026-11-27',
        notes: null,
        reversed: true,
        reversed_at: '2026-11-27T04:00:00Z',
        reversed_reason: 'Duplicate entry',
        created_at: '2026-11-27T03:00:00Z',
      },
      // Today (c1)
      {
        id: 'p1',
        original_payment_id: 'p1',
        customer_id: 'c1',
        customer_name: 'Srinu',
        village_id: 'v1',
        village_name: 'Kothuru',
        amount: 50000,
        payment_method: 'cash',
        reference: 'REC-101',
        payment_date: '2026-11-27',
        notes: null,
        reversed: false,
        reversed_at: null,
        reversed_reason: null,
        created_at: '2026-11-27T05:00:00Z',
      },
      // This week / Nov 24 (c2)
      {
        id: 'p2',
        original_payment_id: 'p2',
        customer_id: 'c2',
        customer_name: 'Lakshmi',
        village_id: 'v2',
        village_name: 'Rampuram',
        amount: 50000,
        payment_method: 'online',
        reference: 'ONL-202',
        payment_date: '2026-11-24',
        notes: null,
        reversed: false,
        reversed_at: null,
        reversed_reason: null,
        created_at: '2026-11-24T09:00:00Z',
      },
      // Previous week / Nov 18 (c1)
      {
        id: 'p3',
        original_payment_id: 'p3',
        customer_id: 'c1',
        customer_name: 'Srinu',
        village_id: 'v1',
        village_name: 'Kothuru',
        amount: 50000,
        payment_method: 'cash',
        reference: 'REC-090',
        payment_date: '2026-11-18',
        notes: null,
        reversed: false,
        reversed_at: null,
        reversed_reason: null,
        created_at: '2026-11-18T10:00:00Z',
      },
      // Prior month (Oct 2026) — tests all-time vs this_month + monthly comparison
      {
        id: 'p4',
        original_payment_id: 'p4',
        customer_id: 'c2',
        customer_name: 'Lakshmi',
        village_id: 'v2',
        village_name: 'Rampuram',
        amount: 30000,
        payment_method: 'cash',
        reference: 'REC-050',
        payment_date: '2026-10-15',
        notes: null,
        reversed: false,
        reversed_at: null,
        reversed_reason: null,
        created_at: '2026-10-15T10:00:00Z',
      },
    ],
    schedules: [
      {
        id: 's1',
        customer_id: 'c1',
        customer_name: 'Srinu',
        village_id: 'v1',
        village_name: 'Kothuru',
        week_start_date: '2026-11-16',
        week_end_date: '2026-11-22',
        due_date: '2026-11-22',
        due_amount: 50000,
        paid: true,
        absence_recorded: false,
        absence_approved: null,
      },
      // Overdue unpaid (due_date < 2026-11-27)
      {
        id: 's2',
        customer_id: 'c1',
        customer_name: 'Srinu',
        village_id: 'v1',
        village_name: 'Kothuru',
        week_start_date: '2026-11-19',
        week_end_date: '2026-11-25',
        due_date: '2026-11-25',
        due_amount: 50000,
        paid: false,
        absence_recorded: false,
        absence_approved: null,
      },
      // Due later this week (2026-11-28 >= today and <= 2026-11-29) -> Pending queue
      {
        id: 's3',
        customer_id: 'c2',
        customer_name: 'Lakshmi',
        village_id: 'v2',
        village_name: 'Rampuram',
        week_start_date: '2026-11-23',
        week_end_date: '2026-11-29',
        due_date: '2026-11-28',
        due_amount: 50000,
        paid: false,
        absence_recorded: false,
        absence_approved: null,
      },
    ],
    onlinePayments: [
      {
        id: 'op-pending',
        customer_id: 'c2',
        customer_name: 'Lakshmi',
        village_id: 'v2',
        village_name: 'Rampuram',
        gateway: 'upi',
        transaction_id: 'UPI-WAIT-1',
        amount: 25000,
        status: 'pending',
        paid_at: null,
        created_at: '2026-11-27T04:30:00Z',
      },
      {
        id: 'op-failed',
        customer_id: 'c1',
        customer_name: 'Srinu',
        village_id: 'v1',
        village_name: 'Kothuru',
        gateway: 'razorpay',
        transaction_id: 'RZP-ERR-9',
        amount: 50000,
        status: 'failed',
        paid_at: null,
        created_at: '2026-11-26T16:00:00Z',
      },
    ],
    pendingAbsences: [
      {
        id: 'abs-1',
        customer_id: 'c2',
        customer_name: 'Lakshmi',
        village_name: 'Rampuram',
        week_start_date: '2026-11-23',
        reason: 'Medical leave',
        status: 'pending',
        created_at: '2026-11-26T08:00:00Z',
      },
    ],
    auditLogs: [
      {
        id: 'log-1',
        action: 'payment_reversed',
        table_name: 'payment_history',
        record_id: 'p-rev',
        new_values: { amount: 99000, reason: 'Duplicate entry' },
        created_at: '2026-11-27T04:05:00Z',
      },
    ],
  };

  const outbox: PendingPayment[] = [
    {
      id: 'out-1',
      customerId: 'c1',
      customerName: 'Srinu',
      amountPaise: 50000,
      method: 'cash',
      reference: 'OFF-1',
      notes: '',
      createdAt: '2026-11-27T05:15:00Z',
      attempts: 2,
      lastError: 'Network timeout',
      status: 'failed',
    },
  ];

  it('reconciles summary metrics, KPIs, action queues, comparisons, and analytics from real records', () => {
    const metrics = computeDashboardMetrics(
      snapshot,
      { preset: 'this_month', villageId: 'all', customFrom: '', customTo: '' },
      outbox,
      now,
    );

    // Main financial summary excludes reversed rows
    expect(metrics.summary.periodCollected).toBe(150000); // p1 + p2 + p3
    expect(metrics.summary.periodCount).toBe(3);
    expect(metrics.summary.todaysCollected).toBe(50000); // p1 only
    expect(metrics.summary.todaysCount).toBe(1);
    expect(metrics.summary.weeklyCollected).toBe(100000); // p1 + p2 within Nov 21..Nov 27
    expect(metrics.summary.weeklyCount).toBe(2);
    expect(metrics.summary.outstandingAmount).toBe(100000); // c1 + c2

    // KPIs & ledger reconciliation check
    expect(metrics.kpis.totalCustomers).toBe(2);
    expect(metrics.kpis.totalVillages).toBe(2);
    expect(metrics.kpis.totalCollectionsLifetime).toBe(180000); // p1 + p2 + p3 + p4
    expect(metrics.kpis.totalAllocatedRecovered).toBe(150000); // c1.total_paid + c2.total_paid
    expect(metrics.reconciliation.isBalanced).toBe(true); // 250000 - 150000 === 100000

    // Action Center queues
    expect(metrics.actionCenter.overdueTotalCount).toBe(1);
    expect(metrics.actionCenter.overdueTotalAmount).toBe(50000);
    expect(metrics.actionCenter.pendingTotalCount).toBe(2); // 1 pending online + 1 due this week
    expect(metrics.actionCenter.pendingTotalAmount).toBe(75000);
    expect(metrics.actionCenter.failedTotalCount).toBe(1);
    expect(metrics.actionCenter.failedTotalAmount).toBe(50000);
    expect(metrics.actionCenter.offlineFailedCount).toBe(1);
    expect(metrics.actionCenter.auditAlerts).toHaveLength(2); // pending absence + reversal audit log

    // Comparisons: This week (p1 + p2 = 100000) vs Last week (p3 = 50000) => +100%
    expect(metrics.comparisons.weekly.currentAmount).toBe(100000);
    expect(metrics.comparisons.weekly.previousAmount).toBe(50000);
    expect(metrics.comparisons.weekly.deltaAmount).toBe(50000);
    expect(metrics.comparisons.weekly.deltaPct).toBe(100);

    // Monthly comparison: Nov (150000) vs Oct (30000) => +400%
    expect(metrics.comparisons.monthly.currentAmount).toBe(150000);
    expect(metrics.comparisons.monthly.previousAmount).toBe(30000);
    expect(metrics.comparisons.monthly.deltaPct).toBe(400);

    // Unified activity contains collected, reversed, pending, failed, overdue statuses
    const statuses = new Set(metrics.recentActivity.map((r) => r.status));
    expect(statuses.has('collected')).toBe(true);
    expect(statuses.has('reversed')).toBe(true);
    expect(statuses.has('pending')).toBe(true);
    expect(statuses.has('failed')).toBe(true);
    expect(statuses.has('overdue')).toBe(true);
  });

  it('scopes all summary, KPI, queue, and village analytics strictly when a village filter is active', () => {
    const metrics = computeDashboardMetrics(
      snapshot,
      { preset: 'all', villageId: 'v1', customFrom: '', customTo: '' },
      outbox,
      now,
    );

    expect(metrics.kpis.totalCustomers).toBe(1);
    expect(metrics.kpis.totalVillages).toBe(1);
    expect(metrics.summary.periodCollected).toBe(100000); // p1 (50k) + p3 (50k) in Kothuru
    expect(metrics.summary.outstandingAmount).toBe(50000);
    expect(metrics.analytics.villagePerformance).toHaveLength(1);
    expect(metrics.analytics.villagePerformance[0].villageName).toBe('Kothuru');
    expect(metrics.actionCenter.pendingTotalCount).toBe(0); // pending online & due-this-week belong to v2
    expect(metrics.actionCenter.failedTotalCount).toBe(1); // c1 belongs to v1
  });
});

describe('DashboardService.getOperationsSnapshot', () => {
  const createChainableQuery = (result: { data: unknown; error: unknown }) => {
    const chain: Record<string, unknown> = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue(result),
      then: (resolve: (val: unknown) => unknown, reject?: (err: unknown) => unknown) =>
        Promise.resolve(result).then(resolve, reject),
    };
    return chain;
  };

  let mockSupabaseService: { client: { from: ReturnType<typeof vi.fn> } };
  let service: DashboardService;

  beforeEach(() => {
    mockSupabaseService = {
      client: {
        from: vi.fn(),
      },
    };
    const injector = Injector.create({
      providers: [{ provide: SupabaseService, useValue: mockSupabaseService }],
    });
    service = runInInjectionContext(injector, () => new DashboardService());
  });

  it('emits loading then success with enriched customer/village names in one parallel pass', async () => {
    const tables: Record<string, { data: unknown; error: null }> = {
      customers: {
        data: [
          {
            id: 'c1',
            name: 'Srinu',
            phone: null,
            status: 'active',
            village_id: 'v1',
            villages: { name: 'Kothuru' },
            loan_amount: 600000,
            amount_given: 588000,
            weekly_due_amount: 50000,
            outstanding_balance: 50000,
            total_paid: 50000,
            total_due: 100000,
            credit_balance: 0,
          },
        ],
        error: null,
      },
      villages: { data: [{ id: 'v1', name: 'Kothuru', is_active: true }], error: null },
      payment_history: {
        data: [
          {
            id: 'p1',
            original_payment_id: 'p1',
            customer_id: 'c1',
            amount: 50000,
            payment_method: 'cash',
            reference: 'R-1',
            payment_date: '2026-11-27',
            notes: null,
            reversed: false,
            reversed_at: null,
            reversed_reason: null,
            created_at: '2026-11-27T05:00:00Z',
          },
        ],
        error: null,
      },
      weekly_schedules: { data: [], error: null },
      online_payments: { data: [], error: null },
      absences: { data: [], error: null },
      audit_logs: { data: [], error: null },
    };

    mockSupabaseService.client.from.mockImplementation((table: string) =>
      createChainableQuery(tables[table] ?? { data: [], error: null }),
    );

    const emissions = await firstValueFrom(
      service.getOperationsSnapshot().pipe(take(2), toArray()),
    );

    expect(emissions[0]).toEqual({ status: 'loading' });
    expect(emissions[1].status).toBe('success');
    if (emissions[1].status === 'success') {
      expect(emissions[1].data.customers[0].village_name).toBe('Kothuru');
      expect(emissions[1].data.payments[0].customer_name).toBe('Srinu');
      expect(emissions[1].data.payments[0].village_name).toBe('Kothuru');
    }
    expect(mockSupabaseService.client.from).toHaveBeenCalledTimes(7);
  });

  it('surfaces explicit error state rather than fake zero metrics if any query fails', async () => {
    mockSupabaseService.client.from.mockImplementation((table: string) => {
      if (table === 'payment_history') {
        return createChainableQuery({ data: null, error: { message: 'Ledger timeout' } });
      }
      return createChainableQuery({ data: [], error: null });
    });

    const emissions = await firstValueFrom(
      service.getOperationsSnapshot().pipe(take(2), toArray()),
    );

    expect(emissions[0]).toEqual({ status: 'loading' });
    expect(emissions[1]).toEqual({ status: 'error', message: 'Ledger timeout' });
  });
});
