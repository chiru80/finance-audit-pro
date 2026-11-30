import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { CollectionService } from './collection.service';
import { SupabaseService } from './supabase.service';
import { AuthService } from './auth/auth.service';

describe('CollectionService', () => {
  let mockSupabaseService: any;
  let mockAuthService: any;

  beforeEach(() => {
    vi.clearAllMocks();

    mockAuthService = {
      user: () => ({ id: 'owner-uuid-1', email: 'owner@example.com' }),
    };

    mockSupabaseService = {
      client: {
        rpc: vi.fn(),
        from: vi.fn(),
      },
    };
  });

  const createService = () => {
    const injector = Injector.create({
      providers: [
        { provide: SupabaseService, useValue: mockSupabaseService },
        { provide: AuthService, useValue: mockAuthService },
      ],
    });
    return runInInjectionContext(injector, () => new CollectionService());
  };

  describe('recordWeeklyPayment', () => {
    it('calls record_weekly_payment RPC with paise integer and returns success', async () => {
      mockSupabaseService.client.rpc.mockResolvedValueOnce({
        data: [
          {
            success: true,
            payment_id: 'pay-123',
            error_message: null,
            allocated_paise: 50000,
          },
        ],
        error: null,
      });

      const service = createService();
      const res = await service.recordWeeklyPayment(
        'cust-1',
        50000,
        'cash',
        'REC-001',
        'Weekly collection',
      );

      expect(mockSupabaseService.client.rpc).toHaveBeenCalledWith('record_weekly_payment', {
        p_customer_id: 'cust-1',
        p_amount_paise: 50000,
        p_method: 'cash',
        p_reference: 'REC-001',
        p_notes: 'Weekly collection',
      });
      expect(res.success).toBe(true);
      expect(res.data).toEqual({
        success: true,
        payment_id: 'pay-123',
        error_message: null,
        allocated_paise: 50000,
      });
      expect(service.success()).toBe('Payment recorded successfully');
    });

    it('returns allocation errors reported in the RPC result row', async () => {
      mockSupabaseService.client.rpc.mockResolvedValueOnce({
        data: [
          {
            success: false,
            payment_id: null,
            error_message: 'Customer not found',
            allocated_paise: 0,
          },
        ],
        error: null,
      });

      const service = createService();
      const res = await service.recordWeeklyPayment('cust-missing', 50000, 'cash');

      expect(res).toEqual({ success: false, error: 'Customer not found' });
      expect(service.success()).toBe(null);
    });

    it('handles RPC error gracefully without throwing', async () => {
      mockSupabaseService.client.rpc.mockResolvedValueOnce({
        data: null,
        error: new Error('Database RPC failure'),
      });

      const service = createService();
      const res = await service.recordWeeklyPayment('cust-1', 50000, 'cash');

      expect(res.success).toBe(false);
      expect(res.error).toBe('Database RPC failure');
    });

    it('falls back to direct table insert when RPC fails with 42804 return type mismatch', async () => {
      mockSupabaseService.client.rpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: '42804',
          message: 'structure of query does not match function result type',
        },
      });

      const existingSchedules = [
        {
          id: 'sch-1',
          due_amount: 50000,
          week_start_date: '2026-11-23',
          week_end_date: '2026-11-29',
          due_date: '2026-11-23',
          paid: false,
        },
      ];
      const existingCheckChain = {
        select: vi.fn(() => ({
          eq: vi.fn().mockResolvedValue({ data: existingSchedules, error: null }),
        })),
      };
      const unpaidQueryChain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        gt: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: existingSchedules, error: null }),
      };
      const updateScheduleChain = {
        update: vi.fn(() => ({
          eq: vi.fn().mockResolvedValue({ error: null }),
        })),
      };

      const paymentsInsertSingle = vi
        .fn()
        .mockResolvedValue({ data: { id: 'pay-fallback-1' }, error: null });
      const paymentsChain = {
        insert: vi.fn(() => ({
          select: vi.fn(() => ({ single: paymentsInsertSingle })),
        })),
      };
      const allocChain = {
        insert: vi.fn().mockResolvedValue({ error: null }),
      };

      let weeklyScheduleCalls = 0;
      mockSupabaseService.client.from.mockImplementation((table: string) => {
        if (table === 'weekly_schedules') {
          weeklyScheduleCalls++;
          // Call 1: preflight getCustomerScheduleStatuses; Call 2: ensureSchedulesDirect; Call 3: unpaid query; Call 4+: update
          if (weeklyScheduleCalls <= 2) return existingCheckChain;
          if (weeklyScheduleCalls === 3) return unpaidQueryChain;
          return updateScheduleChain;
        }
        if (table === 'payments') return paymentsChain;
        if (table === 'payment_allocations') return allocChain;
        return {};
      });

      const service = createService();
      const res = await service.recordWeeklyPayment('cust-1', 50000, 'cash');

      expect(res.success).toBe(true);
      expect(paymentsChain.insert).toHaveBeenCalled();
      expect(allocChain.insert).toHaveBeenCalledWith({
        payment_id: 'pay-fallback-1',
        schedule_id: 'sch-1',
        amount: 50000,
      });
    });

    it('falls back to direct table insert when RPC fails with 42703 column "p_payment_id" does not exist', async () => {
      mockSupabaseService.client.rpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: '42703',
          message: 'column "p_payment_id" does not exist',
        },
      });

      const existingSchedules = [
        {
          id: 'sch-1',
          due_amount: 50000,
          week_start_date: '2026-11-23',
          week_end_date: '2026-11-29',
          due_date: '2026-11-23',
          paid: false,
        },
      ];
      const existingCheckChain = {
        select: vi.fn(() => ({
          eq: vi.fn().mockResolvedValue({ data: existingSchedules, error: null }),
        })),
      };
      const unpaidQueryChain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        gt: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: existingSchedules, error: null }),
      };
      const updateScheduleChain = {
        update: vi.fn(() => ({
          eq: vi.fn().mockResolvedValue({ error: null }),
        })),
      };

      const paymentsInsertSingle = vi
        .fn()
        .mockResolvedValue({ data: { id: 'pay-fallback-42703' }, error: null });
      const paymentsChain = {
        insert: vi.fn(() => ({
          select: vi.fn(() => ({ single: paymentsInsertSingle })),
        })),
      };
      const allocChain = {
        insert: vi.fn().mockResolvedValue({ error: null }),
      };

      let weeklyScheduleCalls = 0;
      mockSupabaseService.client.from.mockImplementation((table: string) => {
        if (table === 'weekly_schedules') {
          weeklyScheduleCalls++;
          if (weeklyScheduleCalls <= 2) return existingCheckChain;
          if (weeklyScheduleCalls === 3) return unpaidQueryChain;
          return updateScheduleChain;
        }
        if (table === 'payments') return paymentsChain;
        if (table === 'payment_allocations') return allocChain;
        return {};
      });

      const service = createService();
      const res = await service.recordWeeklyPayment('cust-1', 50000, 'cash');

      expect(res.success).toBe(true);
      expect(paymentsChain.insert).toHaveBeenCalled();
      expect(allocChain.insert).toHaveBeenCalledWith({
        payment_id: 'pay-fallback-42703',
        schedule_id: 'sch-1',
        amount: 50000,
      });
    });

    it('blocks exact ₹500 collection when all weekly schedules are already completed', async () => {
      const completedSchedules = [
        {
          id: 'sch-1',
          week_start_date: '2026-11-02',
          week_end_date: '2026-11-08',
          due_date: '2026-11-02',
          due_amount: 50000,
          paid: true,
        },
      ];
      mockSupabaseService.client.from.mockImplementation((table: string) => {
        if (table === 'weekly_schedules') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({ data: completedSchedules, error: null }),
            })),
          };
        }
        if (table === 'payment_allocations') {
          return {
            select: vi.fn(() => ({
              in: vi
                .fn()
                .mockResolvedValue({ data: [{ payment_id: 'p1', schedule_id: 'sch-1', amount: 50000 }], error: null }),
            })),
          };
        }
        return {};
      });

      const service = createService();
      const res = await service.recordWeeklyPayment('cust-1', 50000, 'cash');

      expect(res.success).toBe(false);
      expect(res.error).toContain('Loan completed');
      expect(mockSupabaseService.client.rpc).not.toHaveBeenCalled();
    });

    it('blocks overpayment when ₹500 exceeds remaining unpaid balance across weeks', async () => {
      const schedules = [
        {
          id: 'sch-1',
          week_start_date: '2026-11-02',
          week_end_date: '2026-11-08',
          due_date: '2026-11-02',
          due_amount: 50000,
          paid: false,
        },
      ];
      mockSupabaseService.client.from.mockImplementation((table: string) => {
        if (table === 'weekly_schedules') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({ data: schedules, error: null }),
            })),
          };
        }
        if (table === 'payment_allocations') {
          return {
            select: vi.fn(() => ({
              in: vi
                .fn()
                .mockResolvedValue({ data: [{ payment_id: 'p1', schedule_id: 'sch-1', amount: 20000 }], error: null }),
            })),
          };
        }
        if (table === 'payment_history') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn().mockResolvedValue({ data: [], error: null }),
              })),
            })),
          };
        }
        return {};
      });

      const service = createService();
      const res = await service.recordWeeklyPayment('cust-1', 50000, 'cash');

      expect(res.success).toBe(false);
      expect(res.error).toContain('exceeds remaining unpaid balance');
      expect(mockSupabaseService.client.rpc).not.toHaveBeenCalled();
    });

    it('allocates week-by-week respecting prior partial allocations in fallback mode', async () => {
      mockSupabaseService.client.rpc.mockResolvedValueOnce({
        data: null,
        error: { code: '42703', message: 'column "p_payment_id" does not exist' },
      });

      const schedules = [
        {
          id: 'sch-1',
          due_amount: 50000,
          week_start_date: '2026-11-02',
          week_end_date: '2026-11-08',
          due_date: '2026-11-02',
          paid: false,
        },
        {
          id: 'sch-2',
          due_amount: 50000,
          week_start_date: '2026-11-09',
          week_end_date: '2026-11-15',
          due_date: '2026-11-09',
          paid: false,
        },
      ];
      const existingAllocs = [{ payment_id: 'p-prev', schedule_id: 'sch-1', amount: 20000 }];

      const allocInserts: Array<{ payment_id: string; schedule_id: string; amount: number }> = [];
      const schedUpdates: Array<{ paid: boolean }> = [];
      let schedCall = 0;

      mockSupabaseService.client.from.mockImplementation((table: string) => {
        if (table === 'weekly_schedules') {
          schedCall++;
          if (schedCall <= 2) {
            return { select: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ data: schedules, error: null }) })) };
          }
          if (schedCall === 3) {
            return {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              gt: vi.fn().mockReturnThis(),
              order: vi.fn().mockResolvedValue({ data: schedules, error: null }),
            };
          }
          return {
            update: vi.fn((payload: { paid: boolean }) => {
              schedUpdates.push(payload);
              return { eq: vi.fn().mockResolvedValue({ error: null }) };
            }),
          };
        }
        if (table === 'payment_allocations') {
          return {
            select: vi.fn(() => ({
              in: vi.fn().mockResolvedValue({ data: existingAllocs, error: null }),
            })),
            insert: vi.fn((payload: { payment_id: string; schedule_id: string; amount: number }) => {
              allocInserts.push(payload);
              return Promise.resolve({ error: null });
            }),
          };
        }
        if (table === 'payment_history') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn().mockResolvedValue({ data: [], error: null }),
              })),
            })),
          };
        }
        if (table === 'payments') {
          return {
            insert: vi.fn(() => ({
              select: vi.fn(() => ({
                single: vi.fn().mockResolvedValue({ data: { id: 'pay-week-split' }, error: null }),
              })),
            })),
          };
        }
        return {};
      });

      const service = createService();
      const res = await service.recordWeeklyPayment('cust-1', 50000, 'cash');

      expect(res.success).toBe(true);
      expect(allocInserts).toEqual([
        { payment_id: 'pay-week-split', schedule_id: 'sch-1', amount: 30000 },
        { payment_id: 'pay-week-split', schedule_id: 'sch-2', amount: 20000 },
      ]);
      expect(schedUpdates[0].paid).toBe(true);
      expect(schedUpdates[1].paid).toBe(false);
    });

    it('calls reverse_payment RPC cleanly via reversePayment()', async () => {
      mockSupabaseService.client.rpc.mockResolvedValueOnce({
        data: [{ success: true, error_message: null }],
        error: null,
      });

      const service = createService();
      const res = await service.reversePayment('pay-orig-1', 'Duplicate entry');

      expect(mockSupabaseService.client.rpc).toHaveBeenCalledWith('reverse_payment', {
        p_payment_id: 'pay-orig-1',
        p_reason: 'Duplicate entry',
      });
      expect(res.success).toBe(true);
    });
  });

  describe('getCustomerPaymentSummary', () => {
    it('calls get_customer_payment_summary RPC and returns financial summary', async () => {
      const summaryData = {
        success: true,
        outstanding_balance: 100000,
        total_due: 200000,
        total_paid: 100000,
        next_due_date: '2026-11-16',
        next_due_amount: 50000,
        error_message: null,
      };

      mockSupabaseService.client.rpc.mockResolvedValueOnce({
        data: [summaryData],
        error: null,
      });

      const service = createService();
      const res = await service.getCustomerPaymentSummary('cust-1');

      expect(mockSupabaseService.client.rpc).toHaveBeenCalledWith('get_customer_payment_summary', {
        p_customer_id: 'cust-1',
      });
      expect(res).toEqual(summaryData);
    });
  });

  describe('getPaymentHistory', () => {
    it('queries payment_history table with allocations and schedules', async () => {
      const mockHistory = [
        {
          id: 'p1',
          original_payment_id: 'pay-1',
          amount: 50000,
          payment_method: 'cash',
          payment_date: '2026-11-10',
        },
      ];
      const mockAllocs = [
        {
          id: 'a1',
          amount: 50000,
          schedule_id: 's1',
          payment_id: 'pay-1',
          weekly_schedules: { week_start_date: '2026-11-10' },
        },
      ];

      const mockOrder = vi.fn().mockResolvedValueOnce({ data: mockHistory, error: null });
      const mockEq = vi.fn().mockReturnValue({ order: mockOrder });
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq });

      const mockIn = vi.fn().mockResolvedValueOnce({ data: mockAllocs, error: null });
      const mockAllocSelect = vi.fn().mockReturnValue({ in: mockIn });

      mockSupabaseService.client.from
        .mockReturnValueOnce({ select: mockSelect })
        .mockReturnValueOnce({ select: mockAllocSelect });

      const service = createService();
      const res = await service.getPaymentHistory('cust-1');

      expect(mockSupabaseService.client.from).toHaveBeenNthCalledWith(1, 'payment_history');
      expect(mockEq).toHaveBeenCalledWith('customer_id', 'cust-1');
      expect(mockOrder).toHaveBeenCalledWith('payment_date', { ascending: false });
      expect(mockSupabaseService.client.from).toHaveBeenNthCalledWith(2, 'payment_allocations');
      expect(res).toEqual([{ ...mockHistory[0], payment_allocations: mockAllocs }]);
    });
  });

  describe('recordAbsence', () => {
    it('calls record_absence RPC and records customer reason', async () => {
      mockSupabaseService.client.rpc.mockResolvedValueOnce({
        data: { success: true, absence_id: 'abs-1' },
        error: null,
      });

      const service = createService();
      const res = await service.recordAbsence('cust-1', '2026-11-09', 'Customer out of town');

      expect(mockSupabaseService.client.rpc).toHaveBeenCalledWith('record_absence', {
        p_customer_id: 'cust-1',
        p_week_start: '2026-11-09',
        p_reason: 'Customer out of town',
      });
      expect(res.success).toBe(true);
      expect(service.success()).toBe('Absence recorded');
    });
  });

  describe('approveAbsence', () => {
    it('calls approve_absence RPC to approve and preserve debt under Option A', async () => {
      mockSupabaseService.client.rpc.mockResolvedValueOnce({
        data: { success: true, message: 'Absence approved' },
        error: null,
      });

      const service = createService();
      const res = await service.approveAbsence('abs-1', true);

      expect(mockSupabaseService.client.rpc).toHaveBeenCalledWith('approve_absence', {
        p_absence_id: 'abs-1',
        p_approve: true,
      });
      expect(res.success).toBe(true);
      expect(service.success()).toBe('Absence approved');
    });

    it('falls back to direct table update without updated_at when approve_absence returns 42703', async () => {
      mockSupabaseService.client.rpc.mockResolvedValueOnce({
        data: null,
        error: { code: '42703', message: 'record "new" has no field "updated_at"' },
      });

      const fetchSingle = vi.fn().mockResolvedValue({
        data: { id: 'abs-1', customer_id: 'cust-1', week_start_date: '2026-11-09' },
        error: null,
      });
      const absUpdateEq = vi.fn().mockResolvedValue({ error: null });
      const absUpdate = vi.fn(() => ({ eq: absUpdateEq }));
      const schedEq2 = vi.fn().mockResolvedValue({ error: null });
      const schedEq1 = vi.fn(() => ({ eq: schedEq2 }));
      const schedUpdate = vi.fn(() => ({ eq: schedEq1 }));

      let absCalls = 0;
      mockSupabaseService.client.from.mockImplementation((table: string) => {
        if (table === 'absences') {
          absCalls++;
          if (absCalls === 1) {
            return { select: vi.fn(() => ({ eq: vi.fn(() => ({ single: fetchSingle })) })) };
          }
          return { update: absUpdate };
        }
        if (table === 'weekly_schedules') {
          return { update: schedUpdate };
        }
        return {};
      });

      const service = createService();
      const res = await service.approveAbsence('abs-1', true);

      expect(res.success).toBe(true);
      expect(absUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'approved',
          approved_by: 'owner-uuid-1',
        }),
      );
      expect((absUpdate.mock.calls[0][0] as any).updated_at).toBeUndefined();
    });
  });

  describe('getCustomerAbsences', () => {
    it('queries absences table sorted by week_start_date descending', async () => {
      const mockAbsences = [
        { id: 'abs-1', week_start_date: '2026-11-09', reason: 'Medical', status: 'approved' },
      ];

      const mockOrder = vi.fn().mockResolvedValueOnce({ data: mockAbsences, error: null });
      const mockEq = vi.fn().mockReturnValue({ order: mockOrder });
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq });

      mockSupabaseService.client.from.mockReturnValueOnce({ select: mockSelect });

      const service = createService();
      const res = await service.getCustomerAbsences('cust-1');

      expect(mockSupabaseService.client.from).toHaveBeenCalledWith('absences');
      expect(mockEq).toHaveBeenCalledWith('customer_id', 'cust-1');
      expect(res).toEqual(mockAbsences);
    });
  });

  describe('getWeeklySchedules', () => {
    it('queries weekly_schedules table sorted by due_date ascending', async () => {
      const mockSchedules = [
        { id: 'sch-1', due_date: '2026-11-16', due_amount: 50000, paid: false },
      ];

      const mockOrder = vi.fn().mockResolvedValueOnce({ data: mockSchedules, error: null });
      const mockEq = vi.fn().mockReturnValue({ order: mockOrder });
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq });

      mockSupabaseService.client.from.mockReturnValueOnce({ select: mockSelect });

      const service = createService();
      const res = await service.getWeeklySchedules('cust-1');

      expect(mockSupabaseService.client.from).toHaveBeenCalledWith('weekly_schedules');
      expect(mockEq).toHaveBeenCalledWith('customer_id', 'cust-1');
      expect(res).toEqual(mockSchedules);
    });
  });
});
