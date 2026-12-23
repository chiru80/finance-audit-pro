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
        p_request_key: expect.any(String),
        p_collection_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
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

    it.each(['42804', '42703', 'PGRST202'])('fails closed on RPC error %s', async (code) => {
      mockSupabaseService.client.rpc.mockResolvedValue({
        error: { code, message: 'RPC unavailable' },
      });
      const res = await createService().recordWeeklyPayment('c', 500, 'cash', '', '', {
        requestKey: 'retry',
        collectionDate: '2026-01-01',
      });
      expect(res.success).toBe(false);
      expect(mockSupabaseService.client.from).not.toHaveBeenCalled();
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
              in: vi.fn().mockResolvedValue({
                data: [{ payment_id: 'p1', schedule_id: 'sch-1', amount: 50000 }],
                error: null,
              }),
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
              in: vi.fn().mockResolvedValue({
                data: [{ payment_id: 'p1', schedule_id: 'sch-1', amount: 20000 }],
                error: null,
              }),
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

    it('rejects missing payment confirmation', async () => {
      mockSupabaseService.client.rpc.mockResolvedValue({ data: [] });
      expect((await createService().recordWeeklyPayment('c', 500, 'cash')).success).toBe(false);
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

    it('does not update schedules after absence RPC failure', async () => {
      mockSupabaseService.client.rpc.mockResolvedValue({
        error: { code: '42703', message: 'migration required' },
      });
      expect((await createService().approveAbsence('abs')).success).toBe(false);
      expect(mockSupabaseService.client.from).not.toHaveBeenCalled();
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
