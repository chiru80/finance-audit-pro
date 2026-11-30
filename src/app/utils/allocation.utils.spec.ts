import { describe, it, expect, beforeEach } from 'vitest';
import {
  allocatePaymentFIFO,
  calculateBalance,
  calculateTotalOutstanding,
  calculateTotalPaid,
  calculateCredit,
  processPartialPayment,
  calculateAbsenceImpact,
  calculateBalanceWithAbsences,
  validateAllocation,
  canAllocatePayment,
  computeCustomerScheduleSummary,
  previewWeekByWeekPayment,
  type WeeklySchedule,
} from './allocation.utils';

describe('Allocation Utilities', () => {
  describe('allocatePaymentFIFO', () => {
    let scheduleCounter = 1;
    beforeEach(() => {
      scheduleCounter = 1;
    });

    // Helper to create a weekly schedule with default values
    const createSchedule = (overrides: Partial<WeeklySchedule> = {}): WeeklySchedule => ({
      id: overrides.id ?? `schedule-${scheduleCounter++}`,
      weekStartDate: new Date('2024-01-01'),
      weekEndDate: new Date('2024-01-07'),
      dueDate: new Date('2024-01-01'),
      dueAmount: 50000,
      paid: false,
      paymentId: null,
      absenceRecorded: false,
      absenceApproved: null,
      ...overrides,
    });

    it('should fully allocate payment to single schedule', () => {
      const schedules = [createSchedule({ dueAmount: 50000 })];
      const result = allocatePaymentFIFO('p1', 50000, schedules);

      expect(result.allocationCount).toBe(1);
      expect(result.totalAllocated).toBe(50000);
      expect(result.creditAmount).toBe(0);
      expect(result.allocations).toHaveLength(1);
    });

    it('should allocate to oldest schedule first (FIFO)', () => {
      const schedules = [
        createSchedule({ dueAmount: 50000, dueDate: new Date('2024-01-01') }),
        createSchedule({ dueAmount: 50000, dueDate: new Date('2024-01-08') }),
      ];
      const result = allocatePaymentFIFO('p1', 50000, schedules);

      expect(result.allocationCount).toBe(1);
      expect(result.allocations[0].scheduleId).toBe('schedule-1');
    });

    it('should partially allocate payment when amount is less than due', () => {
      const schedules = [createSchedule({ dueAmount: 50000 })];
      const result = allocatePaymentFIFO('p1', 30000, schedules);

      expect(result.allocationCount).toBe(1);
      expect(result.totalAllocated).toBe(30000);
      expect(result.creditAmount).toBe(0);
    });

    it('should allocate to multiple schedules in FIFO order', () => {
      const schedules = [
        createSchedule({ dueAmount: 50000 }),
        createSchedule({ dueAmount: 50000 }),
        createSchedule({ dueAmount: 50000 }),
      ];
      const result = allocatePaymentFIFO('p1', 80000, schedules);

      expect(result.allocationCount).toBe(2);
      expect(result.totalAllocated).toBe(80000);
      expect(result.creditAmount).toBe(0);
      expect(result.allocations[0].scheduleId).toBe('schedule-1');
      expect(result.allocations[1].scheduleId).toBe('schedule-2');
    });

    it('should allocate excess payment as credit (never discard)', () => {
      const schedules = [
        createSchedule({ dueAmount: 50000 }),
        createSchedule({ dueAmount: 50000 }),
        createSchedule({ dueAmount: 50000 }),
      ];
      const result = allocatePaymentFIFO('p1', 180000, schedules);

      // Total due = 150000, payment = 180000
      expect(result.allocationCount).toBe(3);
      expect(result.totalAllocated).toBe(150000);
      expect(result.creditAmount).toBe(30000); // 180000 - 150000 = 30000 credit
    });

    it('should skip already paid schedules', () => {
      const schedules = [
        createSchedule({ dueAmount: 50000, paid: true }),
        createSchedule({ dueAmount: 50000 }),
      ];
      const result = allocatePaymentFIFO('p1', 50000, schedules);

      expect(result.allocationCount).toBe(1);
      expect(result.allocations[0].scheduleId).toBe('schedule-2');
    });

    it('should skip zero due amount schedules', () => {
      const schedules = [createSchedule({ dueAmount: 0 }), createSchedule({ dueAmount: 50000 })];
      const result = allocatePaymentFIFO('p1', 50000, schedules);

      expect(result.allocationCount).toBe(1);
      expect(result.allocations[0].scheduleId).toBe('schedule-2');
    });

    it('should return zero allocations for empty schedules', () => {
      const result = allocatePaymentFIFO('p1', 50000, []);

      expect(result.allocationCount).toBe(0);
      expect(result.totalAllocated).toBe(0);
      expect(result.creditAmount).toBe(50000);
      expect(result.allocations).toHaveLength(0);
    });

    it('should return credit equal to payment when no unpaid schedules', () => {
      const schedules = [createSchedule({ dueAmount: 50000, paid: true })];
      const result = allocatePaymentFIFO('p1', 50000, schedules);

      expect(result.allocationCount).toBe(0);
      expect(result.creditAmount).toBe(50000);
    });

    it('should sort schedules by dueDate ascending (oldest first)', () => {
      const schedules = [
        createSchedule({ dueAmount: 50000, dueDate: new Date('2024-01-15') }),
        createSchedule({ dueAmount: 50000, dueDate: new Date('2024-01-01') }),
        createSchedule({ dueAmount: 50000, dueDate: new Date('2024-01-08') }),
      ];
      const result = allocatePaymentFIFO('p1', 50000, schedules);

      // First allocation should be to the oldest schedule (schedule-2, Jan 1)
      expect(result.allocations[0].scheduleId).toBe('schedule-2');
    });
  });

  describe('calculateBalance', () => {
    it('should calculate correct outstanding balance', () => {
      expect(calculateBalance(200000, 180000, 150000)).toBe(50000);
    });

    it('should return zero when fully paid', () => {
      expect(calculateBalance(150000, 150000, 150000)).toBe(0);
    });

    it('should return positive when not fully paid', () => {
      expect(calculateBalance(200000, 150000, 100000)).toBe(100000);
    });
  });

  describe('calculateTotalOutstanding', () => {
    const createSchedule = (
      overrides: Partial<{ paid: boolean; dueAmount: number }> = {},
    ): WeeklySchedule => ({
      id: 's1',
      weekStartDate: new Date(),
      weekEndDate: new Date(),
      dueDate: new Date(),
      dueAmount: 50000,
      paid: false,
      paymentId: null,
      absenceRecorded: false,
      absenceApproved: null,
      ...overrides,
    });

    it('should sum unpaid schedules with positive due amounts', () => {
      const schedules = [
        createSchedule({ dueAmount: 50000, paid: false }),
        createSchedule({ dueAmount: 30000, paid: false }),
        createSchedule({ dueAmount: 20000, paid: true }), // paid - not counted
        createSchedule({ dueAmount: 0, paid: false }), // zero due - not counted
      ];

      expect(calculateTotalOutstanding(schedules)).toBe(80000);
    });

    it('should return zero for all paid schedules', () => {
      const schedules = [
        createSchedule({ dueAmount: 50000, paid: true }),
        createSchedule({ dueAmount: 30000, paid: true }),
      ];

      expect(calculateTotalOutstanding(schedules)).toBe(0);
    });

    it('should return zero for empty schedules', () => {
      expect(calculateTotalOutstanding([])).toBe(0);
    });
  });

  describe('calculateTotalPaid', () => {
    const createSchedule = (
      overrides: Partial<{ paid: boolean; dueAmount: number }> = {},
    ): WeeklySchedule => ({
      id: 's1',
      weekStartDate: new Date(),
      weekEndDate: new Date(),
      dueDate: new Date(),
      dueAmount: 50000,
      paid: false,
      paymentId: null,
      absenceRecorded: false,
      absenceApproved: null,
      ...overrides,
    });

    it('should sum paid schedules', () => {
      const schedules = [
        createSchedule({ dueAmount: 50000, paid: true }),
        createSchedule({ dueAmount: 30000, paid: true }),
        createSchedule({ dueAmount: 20000, paid: false }), // not paid
      ];

      expect(calculateTotalPaid(schedules)).toBe(80000);
    });

    it('should return zero for all unpaid schedules', () => {
      const schedules = [
        createSchedule({ dueAmount: 50000, paid: false }),
        createSchedule({ dueAmount: 30000, paid: false }),
      ];

      expect(calculateTotalPaid(schedules)).toBe(0);
    });
  });

  describe('calculateCredit', () => {
    it('should calculate credit correctly', () => {
      // Customer pays 180000, 150000 allocated
      expect(calculateCredit(180000, 150000)).toBe(30000);
    });

    it('should return zero when no credit', () => {
      expect(calculateCredit(150000, 150000)).toBe(0);
    });

    it('should return zero (not negative) when over-allocated', () => {
      expect(calculateCredit(150000, 180000)).toBe(0);
    });

    it('should handle zero inputs', () => {
      expect(calculateCredit(0, 0)).toBe(0);
    });
  });

  describe('processPartialPayment', () => {
    it('should apply full payment when outstanding is less', () => {
      const result = processPartialPayment(30000, 20000, 50000);

      expect(result.appliedAmount).toBe(20000);
      expect(result.remainingBalance).toBe(0);
    });

    it('should apply partial payment and keep remaining balance', () => {
      const result = processPartialPayment(25000, 50000, 50000);

      expect(result.appliedAmount).toBe(25000);
      expect(result.remainingBalance).toBe(25000);
    });

    it('should calculate new outstanding due correctly', () => {
      const result = processPartialPayment(20000, 50000, 50000);

      expect(result.newOutstandingDue).toBe(30000);
    });

    it('should set outstanding due to zero when payment covers it', () => {
      const result = processPartialPayment(50000, 50000, 50000);

      expect(result.newOutstandingDue).toBe(0);
    });
  });

  describe('calculateAbsenceImpact', () => {
    it('should return full due amount when absence is approved under Option A (debt carries forward)', () => {
      expect(calculateAbsenceImpact(true, 50000)).toBe(50000);
    });

    it('should return full due when absence is not approved', () => {
      expect(calculateAbsenceImpact(false, 50000)).toBe(50000);
    });
  });

  describe('calculateBalanceWithAbsences', () => {
    const createSchedule = (
      overrides: Partial<{
        paid: boolean;
        dueAmount: number;
        absenceRecorded: boolean;
        absenceApproved: boolean | null;
      }> = {},
    ): WeeklySchedule => ({
      id: 's1',
      weekStartDate: new Date(),
      weekEndDate: new Date(),
      dueDate: new Date(),
      dueAmount: 50000,
      paid: false,
      paymentId: null,
      absenceRecorded: false,
      absenceApproved: null,
      ...overrides,
    });

    it('should count approved absences toward balance (Option A: due is still charged)', () => {
      // Under Option A, approved absences still contribute to outstanding balance
      const schedules = [
        createSchedule({
          dueAmount: 50000,
          absenceRecorded: true,
          absenceApproved: true,
        }),
      ];

      expect(calculateBalanceWithAbsences(schedules)).toBe(50000);
    });

    it('should count unapproved/pending absences toward balance', () => {
      const schedules = [
        createSchedule({
          dueAmount: 50000,
          absenceRecorded: true,
          absenceApproved: null, // pending
        }),
      ];

      expect(calculateBalanceWithAbsences(schedules)).toBe(50000);
    });

    it('should only exclude already paid schedules', () => {
      const schedules = [
        createSchedule({ dueAmount: 50000, paid: true }),
        createSchedule({
          dueAmount: 50000,
          absenceRecorded: true,
          absenceApproved: true,
        }),
      ];

      // First schedule is paid (excluded), second has approved absence but still counts
      expect(calculateBalanceWithAbsences(schedules)).toBe(50000);
    });

    it('should count rejected absences toward balance', () => {
      const schedules = [
        createSchedule({
          dueAmount: 50000,
          absenceRecorded: true,
          absenceApproved: false, // rejected
        }),
      ];

      expect(calculateBalanceWithAbsences(schedules)).toBe(50000);
    });
  });

  describe('validateAllocation', () => {
    it('should validate correct allocation', () => {
      const schedules = [
        { id: 's1', paid: true, dueAmount: 50000, paymentId: 'p1' } as WeeklySchedule,
        { id: 's2', paid: false, dueAmount: 50000, paymentId: null } as WeeklySchedule,
      ];

      const result = validateAllocation(50000, 50000, schedules);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should error when allocated exceeds payment', () => {
      const schedules: WeeklySchedule[] = [];
      const result = validateAllocation(50000, 60000, schedules);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Allocated amount cannot exceed payment amount');
    });

    it('should error when paid schedule has no allocation', () => {
      const schedules = [
        { id: 's1', paid: true, dueAmount: 50000, paymentId: null } as WeeklySchedule,
      ];

      const result = validateAllocation(50000, 50000, schedules);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Schedule s1 is marked paid but has no allocation');
    });
  });

  describe('canAllocatePayment', () => {
    const payments = [
      { id: 'p1', customerId: 'c1', amount: 50000 },
      { id: 'p2', customerId: 'c2', amount: 100000 },
    ];

    it('should return true for valid allocation', () => {
      expect(canAllocatePayment('c1', 'p1', 50000, payments)).toBe(true);
    });

    it('should return false when payment not found', () => {
      expect(canAllocatePayment('c1', 'p999', 50000, payments)).toBe(false);
    });

    it('should return false when customer mismatch', () => {
      expect(canAllocatePayment('c1', 'p2', 100000, payments)).toBe(false);
    });

    it('should return false when amount mismatch', () => {
      expect(canAllocatePayment('c1', 'p1', 100000, payments)).toBe(false);
    });
  });

  describe('computeCustomerScheduleSummary & previewWeekByWeekPayment', () => {
    it('subtracts prior non-reversed allocations per week and detects completion', () => {
      const schedules = [
        {
          id: 'w1',
          week_start_date: '2026-11-02',
          week_end_date: '2026-11-08',
          due_date: '2026-11-02',
          due_amount: 50000,
          paid: true,
        },
        {
          id: 'w2',
          week_start_date: '2026-11-09',
          week_end_date: '2026-11-15',
          due_date: '2026-11-09',
          due_amount: 50000,
          paid: false,
        },
        {
          id: 'w3',
          week_start_date: '2026-11-16',
          week_end_date: '2026-11-22',
          due_date: '2026-11-16',
          due_amount: 50000,
          paid: false,
        },
      ];
      const allocs = [
        { payment_id: 'p1', schedule_id: 'w1', amount: 50000 },
        { payment_id: 'p2', schedule_id: 'w2', amount: 20000 },
        // Reversed allocation should be ignored
        { payment_id: 'p-rev', schedule_id: 'w3', amount: 50000 },
      ];

      const summary = computeCustomerScheduleSummary(schedules, allocs, new Set(['p-rev']));

      expect(summary.totalWeeks).toBe(3);
      expect(summary.paidWeeks).toBe(1);
      expect(summary.nextUnpaidWeek?.id).toBe('w2');
      expect(summary.nextUnpaidWeek?.remainingPaise).toBe(30000);
      expect(summary.totalRemainingPaise).toBe(80000);
      expect(summary.isCompleted).toBe(false);

      // Preview ₹500 (50000 paise): finishes remaining ₹300 on Week 2 and applies ₹200 to Week 3
      const preview500 = previewWeekByWeekPayment(summary, 50000);
      expect(preview500.excessPaise).toBe(0);
      expect(preview500.willCompleteLoan).toBe(false);
      expect(preview500.items).toEqual([
        {
          scheduleId: 'w2',
          weekNumber: 2,
          dueDate: '2026-11-09',
          currentRemainingPaise: 30000,
          applyPaise: 30000,
          remainingAfterPaise: 0,
          willCompleteWeek: true,
        },
        {
          scheduleId: 'w3',
          weekNumber: 3,
          dueDate: '2026-11-16',
          currentRemainingPaise: 50000,
          applyPaise: 20000,
          remainingAfterPaise: 30000,
          willCompleteWeek: false,
        },
      ]);

      // Preview ₹900 exceeds ₹800 remaining
      const previewOver = previewWeekByWeekPayment(summary, 90000);
      expect(previewOver.totalAppliedPaise).toBe(80000);
      expect(previewOver.excessPaise).toBe(10000);
      expect(previewOver.willCompleteLoan).toBe(false);

      // Exact remaining ₹800 closes loan
      const previewClose = previewWeekByWeekPayment(summary, 80000);
      expect(previewClose.excessPaise).toBe(0);
      expect(previewClose.willCompleteLoan).toBe(true);
    });

    it('marks loan as completed when all weeks have zero remaining balance', () => {
      const summary = computeCustomerScheduleSummary(
        [
          {
            id: 'w1',
            week_start_date: '2026-11-02',
            week_end_date: '2026-11-08',
            due_date: '2026-11-02',
            due_amount: 50000,
            paid: true,
          },
        ],
        [{ payment_id: 'p1', schedule_id: 'w1', amount: 50000 }],
      );
      expect(summary.isCompleted).toBe(true);
      expect(summary.totalRemainingPaise).toBe(0);
      expect(summary.nextUnpaidWeek).toBeNull();
    });
  });
});
