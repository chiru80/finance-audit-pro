import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { paymentRequest } from './utils/payment-request';
import {
  computeCustomerScheduleSummary,
  type CustomerScheduleSummary,
  type RawAllocationRow,
  type RawScheduleRow,
} from './utils/allocation.utils';
import { formatPaiseToINR } from './utils/currency.utils';
import { toAppError } from './utils/error.utils';

export interface ScheduleRow {
  id: string;
  week_start_date: string;
  week_end_date: string;
  due_date: string;
  due_amount: number;
  payment_id: string | null;
  paid: boolean;
  absence_recorded: boolean;
  absence_approved: boolean | null;
}
interface HistoryRow {
  id: string;
  original_payment_id: string;
  customer_id: string;
  payment_date: string;
  payment_method: string;
  amount: number;
  reference?: string;
  notes?: string;
  reversed: boolean;
}
interface AllocationRow {
  id: string;
  payment_id: string;
  schedule_id: string;
  amount: number;
  weekly_schedules?: { week_start_date: string; due_date: string };
}
@Injectable({
  providedIn: 'root',
})
export class CollectionService {
  private readonly _supabaseService = inject(SupabaseService);

  success = signal<string | null>(null);

  showSuccess(message: string) {
    this.success.set(message);
    setTimeout(() => this.success.set(null), 3000);
  }

  /**
   * Computes exact week-by-week balances (subtracting non-reversed partial allocations).
   */
  async getCustomerScheduleStatuses(
    customerId: string,
    direction: 'fifo' | 'lifo' = 'fifo',
  ): Promise<CustomerScheduleSummary | null> {
    const client = this._supabaseService.client;
    const schedBuilder = client.from('weekly_schedules');
    if (!schedBuilder || typeof schedBuilder.select !== 'function') {
      return null;
    }

    const eqRes = schedBuilder
      .select(
        'id, week_start_date, week_end_date, due_date, due_amount, paid, payment_id, absence_recorded, absence_approved',
      )
      .eq('customer_id', customerId) as unknown as {
      order?: (
        col: string,
        opts: { ascending: boolean },
      ) => Promise<{ data: unknown; error: unknown }>;
    } & Promise<{ data: unknown; error: unknown }>;

    const { data: schedRows, error: schedErr } =
      typeof eqRes?.order === 'function'
        ? await eqRes.order('due_date', { ascending: true })
        : await eqRes;

    if (schedErr || !Array.isArray(schedRows)) {
      return null;
    }

    const schedules = schedRows as RawScheduleRow[];
    if (schedules.length === 0) {
      return computeCustomerScheduleSummary([], [], [], direction);
    }

    let allocs: RawAllocationRow[] = [];
    const reversedIds = new Set<string>();
    const schedIds = schedules.map((s) => s.id).filter(Boolean);

    const allocBuilder = client.from('payment_allocations');
    if (schedIds.length > 0 && allocBuilder && typeof allocBuilder.select === 'function') {
      const { data: allocRows } = await allocBuilder
        .select('payment_id, schedule_id, amount')
        .in('schedule_id', schedIds);
      if (Array.isArray(allocRows)) {
        allocs = allocRows as RawAllocationRow[];
      }
    }

    const histBuilder = client.from('payment_history');
    if (histBuilder && typeof histBuilder.select === 'function') {
      const { data: reversedRows } = await histBuilder
        .select('original_payment_id')
        .eq('customer_id', customerId)
        .eq('reversed', true);
      if (Array.isArray(reversedRows)) {
        for (const r of reversedRows as Array<{ original_payment_id?: string }>) {
          if (r.original_payment_id) reversedIds.add(r.original_payment_id);
        }
      }
    }

    return computeCustomerScheduleSummary(schedules, allocs, reversedIds, direction);
  }

  async recordWeeklyPayment(
    customerId: string,
    amount_paise: number,
    method: 'cash' | 'online' | 'cheque' | 'other',
    reference: string = '',
    notes: string = '',
    request?: ReturnType<typeof paymentRequest>,
  ) {
    try {
      if (!Number.isSafeInteger(amount_paise) || amount_paise <= 0) {
        throw new Error('Amount must be greater than 0');
      }

      // Retries must reach the database even when the original request settled the loan.
      const schedSummary = request ? null : await this.getCustomerScheduleStatuses(customerId);
      if (schedSummary && schedSummary.totalWeeks > 0) {
        if (schedSummary.isCompleted || schedSummary.totalRemainingPaise <= 0) {
          throw new Error(
            'Loan completed — all weekly installments are already paid in full. No further collections allowed.',
          );
        }
        if (amount_paise > schedSummary.totalRemainingPaise) {
          throw new Error(
            `Amount (${formatPaiseToINR(amount_paise)}) exceeds remaining unpaid balance (${formatPaiseToINR(schedSummary.totalRemainingPaise)}) across unpaid weeks.`,
          );
        }
      }

      const { requestKey, collectionDate } = request ?? paymentRequest();
      const { data, error } = await this._supabaseService.client.rpc('record_weekly_payment', {
        p_customer_id: customerId,
        p_amount_paise: amount_paise,
        p_method: method,
        p_reference: reference || null,
        p_notes: notes || null,
        p_request_key: requestKey,
        p_collection_date: collectionDate,
      });

      if (error) {
        throw this.toError(error, 'Failed to record payment');
      }

      const result = Array.isArray(data) ? data[0] : data;
      if (!result?.success || !result.payment_id) {
        throw new Error(result?.error_message || 'Payment recording failed');
      }

      this.showSuccess('Payment recorded successfully');
      return { success: true, data: result };
    } catch (err) {
      const message = this.toError(err, 'Failed to record payment').message;
      return { success: false, error: message };
    }
  }

  async generateSchedulesForCustomer(customerId: string, weeksCount = 4) {
    try {
      const { data, error } = await this._supabaseService.client.rpc('generate_weekly_schedules', {
        p_customer_id: customerId,
        p_weeks_count: weeksCount,
      });

      if (error) {
        throw this.toError(error, 'Failed to generate schedules');
      }

      const res = Array.isArray(data) ? data[0] : data;
      if (res && res.success === false) {
        throw new Error(res.error_message || 'Failed to generate schedules');
      }
      return { success: true, schedules_created: res?.schedules_created ?? weeksCount };
    } catch (err) {
      return {
        success: false,
        error: this.toError(err, 'Failed to generate schedules').message,
      };
    }
  }

  private toError(err: unknown, fallback: string): Error {
    return toAppError(err, fallback);
  }

  async getCustomerPaymentSummary(customerId: string) {
    try {
      const { data, error } = await this._supabaseService.client.rpc(
        'get_customer_payment_summary',
        {
          p_customer_id: customerId,
        },
      );

      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      return result as {
        success: boolean;
        outstanding_balance: number;
        total_due: number;
        total_paid: number;
        next_due_date: string | null;
        next_due_amount: number;
        error_message: string | null;
      };
    } catch (err) {
      console.error('Failed to get payment summary:', err);
      return null;
    }
  }

  async getPaymentHistory(customerId: string) {
    try {
      const { data: history, error } = await this._supabaseService.client
        .from('payment_history')
        .select('*')
        .eq('customer_id', customerId)
        .order('payment_date', { ascending: false });

      if (error) throw error;

      const rows = (history || []) as HistoryRow[];
      const paymentIds = rows.map((r) => r.original_payment_id).filter(Boolean);

      const allocationsByPayment = new Map<string, AllocationRow[]>();
      if (paymentIds.length) {
        const { data: allocs, error: allocError } = await this._supabaseService.client
          .from('payment_allocations')
          .select(
            'id, amount, schedule_id, payment_id, weekly_schedules(week_start_date, due_date)',
          )
          .in('payment_id', paymentIds);

        if (allocError) throw allocError;
        for (const a of (allocs || []) as unknown as AllocationRow[]) {
          if (!allocationsByPayment.has(a.payment_id)) allocationsByPayment.set(a.payment_id, []);
          allocationsByPayment.get(a.payment_id)!.push(a);
        }
      }

      return rows.map((r) => ({
        ...r,
        payment_allocations: allocationsByPayment.get(r.original_payment_id) || [],
      }));
    } catch (err) {
      throw this.toError(err, 'Failed to get payment history');
    }
  }

  async recordAbsence(customerId: string, weekStartDate: string, reason: string) {
    try {
      const { data, error } = await this._supabaseService.client.rpc('record_absence', {
        p_customer_id: customerId,
        p_week_start: weekStartDate,
        p_reason: reason,
      });

      if (error) {
        throw this.toError(error, 'Failed to record absence');
      }
      const res = Array.isArray(data) ? data[0] : data;
      if (res && res.success === false) {
        throw new Error(res.error_message || 'Failed to record absence');
      }

      this.showSuccess('Absence recorded');
      return { success: true, data: res };
    } catch (err) {
      return { success: false, error: this.toError(err, 'Failed to record absence').message };
    }
  }

  async approveAbsence(absenceId: string, approve: boolean = true) {
    try {
      const { data, error } = await this._supabaseService.client.rpc('approve_absence', {
        p_absence_id: absenceId,
        p_approve: approve,
      });

      if (error) {
        throw this.toError(error, 'Failed to update absence approval');
      }
      const res = Array.isArray(data) ? data[0] : data;
      if (res && res.success === false) {
        throw new Error(res.error_message || 'Failed to update absence approval');
      }

      this.showSuccess(approve ? 'Absence approved' : 'Absence rejected');
      return { success: true, data: res };
    } catch (err) {
      return {
        success: false,
        error: this.toError(err, 'Failed to update absence approval').message,
      };
    }
  }

  async reversePayment(paymentId: string, reason: string) {
    try {
      const { data, error } = await this._supabaseService.client.rpc('reverse_payment', {
        p_payment_id: paymentId,
        p_reason: reason,
      });
      if (error) throw this.toError(error, 'Failed to reverse payment');
      const res = Array.isArray(data) ? data[0] : data;
      if (res && res.success === false) {
        throw new Error(res.error_message || 'Reversal failed');
      }
      this.showSuccess('Payment reversed');
      return { success: true, data: res };
    } catch (err) {
      return { success: false, error: this.toError(err, 'Failed to reverse payment').message };
    }
  }

  async getCustomerAbsences(customerId: string) {
    try {
      const { data, error } = await this._supabaseService.client
        .from('absences')
        .select('*')
        .eq('customer_id', customerId)
        .order('week_start_date', { ascending: false });

      if (error) throw error;
      return data || [];
    } catch (err) {
      console.error('Failed to get absences:', err);
      return [];
    }
  }

  async getWeeklySchedules(customerId: string) {
    try {
      const { data, error } = await this._supabaseService.client
        .from('weekly_schedules')
        .select('*')
        .eq('customer_id', customerId)
        .order('due_date', { ascending: true });

      if (error) throw error;
      return data || [];
    } catch (err) {
      console.error('Failed to get schedules:', err);
      return [];
    }
  }
}
