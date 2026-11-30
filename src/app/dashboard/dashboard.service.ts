import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../supabase.service';
import { Observable } from 'rxjs';
import type {
  AbsenceAlertRecord,
  AuditAlertRecord,
  CustomerRecord,
  LedgerPaymentRecord,
  OnlinePaymentRecord,
  OperationsSnapshot,
  ScheduleRecord,
  VillageRecord,
} from './dashboard-analytics.utils';

/**
 * All monetary fields below are integer paise, matching the rest of the app
 * (see currency.utils.ts). The presentation layer performs the single
 * paise -> rupee conversion via MoneyPipe / rupees().
 */
export interface MonthlyCollection {
  month: string;
  amount: number;
}

export interface DashboardStats {
  totalCustomers: number;
  todaysCollection: number;
  weeklyCollection: number;
  monthlyCollection: number;
  totalOutstanding: number;
  pendingPayments: number;
  monthlyCollections: MonthlyCollection[];
}

export function aggregateMonthlyCollections(
  rows: readonly { date: string; amount: number | string | null }[],
  now: Date = new Date(),
): MonthlyCollection[] {
  const months = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + index, 1));
    return date.toISOString().slice(0, 7);
  });
  const totals = new Map(months.map((month) => [month, 0]));

  for (const row of rows) {
    const month = row.date.slice(0, 7);
    if (!totals.has(month)) continue;

    const amount = Number(row.amount);
    if (Number.isFinite(amount)) totals.set(month, (totals.get(month) ?? 0) + amount);
  }

  return months.map((month) => ({ month, amount: totals.get(month) ?? 0 }));
}

export interface Transaction {
  id: string;
  date: string;
  customer_name: string;
  amount: number;
  type: 'collection' | 'payment';
  status: 'paid' | 'pending';
  description?: string;
}

/** Explicit load lifecycle so callers never mistake a failed fetch for real zeros. */
export type LoadState<T> =
  { status: 'loading' } | { status: 'success'; data: T } | { status: 'error'; message: string };

type AggregateResult = {
  data: Array<Record<string, unknown>> | null;
  error: { message: string } | null;
  count?: number | null;
};

const STATS_ERROR = 'We could not load your dashboard figures. Please try again.';
const TRANSACTIONS_ERROR = 'We could not load recent transactions. Please try again.';

@Injectable({
  providedIn: 'root',
})
export class DashboardService {
  private readonly _supabaseService = inject(SupabaseService);

  /**
   * Dashboard statistics in paise. Emits loading, then success or error so the
   * UI can show a retry instead of silently rendering zero-value figures.
   */
  getStats(): Observable<LoadState<DashboardStats>> {
    return new Observable((subscriber) => {
      subscriber.next({ status: 'loading' });

      const client = this._supabaseService.client;
      const today = new Date();
      const dateStr = today.toISOString().split('T')[0];
      const sevenDaysAgo = new Date(today);
      sevenDaysAgo.setDate(today.getDate() - 7);
      const thirtyDaysAgo = new Date(today);
      thirtyDaysAgo.setDate(today.getDate() - 30);

      Promise.all([
        this.countRows(client.from('customers').select('id', { count: 'exact', head: true })),
        this.sumColumn(
          client
            .from('transactions')
            .select('amount')
            .eq('date', dateStr)
            .eq('type', 'collection')
            .eq('status', 'paid'),
          'amount',
        ),
        this.sumColumn(
          client
            .from('transactions')
            .select('amount')
            .gte('date', sevenDaysAgo.toISOString().split('T')[0])
            .eq('type', 'collection')
            .eq('status', 'paid'),
          'amount',
        ),
        this.sumColumn(
          client
            .from('transactions')
            .select('amount')
            .gte('date', thirtyDaysAgo.toISOString().split('T')[0])
            .eq('type', 'collection')
            .eq('status', 'paid'),
          'amount',
        ),
        this.sumColumn(
          client.from('customers').select('outstanding_balance'),
          'outstanding_balance',
        ),
        this.sumColumn(
          client.from('transactions').select('amount').eq('status', 'pending'),
          'amount',
        ),
        this.getMonthlyCollections(today),
      ])
        .then(
          ([
            totalCustomers,
            todaysCollection,
            weeklyCollection,
            monthlyCollection,
            totalOutstanding,
            pendingPayments,
            monthlyCollections,
          ]) => {
            subscriber.next({
              status: 'success',
              data: {
                totalCustomers,
                todaysCollection,
                weeklyCollection,
                monthlyCollection,
                totalOutstanding,
                pendingPayments,
                monthlyCollections,
              },
            });
            subscriber.complete();
          },
        )
        .catch((err) => {
          console.error('Dashboard stats error:', err);
          subscriber.next({ status: 'error', message: STATS_ERROR });
          subscriber.complete();
        });
    });
  }

  /**
   * Recent transactions with amounts in paise. Failures surface as an error
   * state rather than an empty list that looks like "no activity".
   */
  getRecentTransactions(limit: number = 10): Observable<LoadState<Transaction[]>> {
    return new Observable((subscriber) => {
      subscriber.next({ status: 'loading' });

      (async () => {
        try {
          const result = await this._supabaseService.client
            .from('transactions')
            .select('*')
            .order('date', { ascending: false })
            .limit(limit);

          if (result.error) {
            throw new Error(result.error.message);
          }

          const transactions: Transaction[] = (result.data ?? []).map(
            (t: Record<string, unknown>) => ({
              id: t['id'] as string,
              date: t['date'] as string,
              customer_name: t['customer_name'] as string,
              amount: Number(t['amount']) || 0,
              type: t['type'] as 'collection' | 'payment',
              status: t['status'] as 'paid' | 'pending',
              description: t['description'] as string | undefined,
            }),
          );

          subscriber.next({ status: 'success', data: transactions });
        } catch (err) {
          console.error('Recent transactions error:', err);
          subscriber.next({ status: 'error', message: TRANSACTIONS_ERROR });
        } finally {
          subscriber.complete();
        }
      })();
    });
  }

  private async getMonthlyCollections(now: Date): Promise<MonthlyCollection[]> {
    const currentDate = now.toISOString().slice(0, 10);
    const firstMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1))
      .toISOString()
      .slice(0, 10);
    const rows: Array<{ date: string; amount: number | string | null }> = [];
    const pageSize = 1000;

    for (let from = 0; ; from += pageSize) {
      const { data, error } = await this._supabaseService.client
        .from('transactions')
        .select('date, amount')
        .eq('type', 'collection')
        .eq('status', 'paid')
        .gte('date', firstMonth)
        .lte('date', currentDate)
        .order('date', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + pageSize - 1);

      if (error) throw new Error(error.message);

      const page = (data ?? []) as Array<Record<string, unknown>>;
      rows.push(
        ...page.map((row) => ({
          date: String(row['date'] ?? ''),
          amount: (row['amount'] as number | string | null) ?? 0,
        })),
      );

      if (page.length < pageSize) break;
    }

    return aggregateMonthlyCollections(rows, now);
  }

  /** A database error must not be treated as a zero/empty result. */
  private async sumColumn(query: PromiseLike<AggregateResult>, column: string): Promise<number> {
    const { data, error } = await query;
    if (error) {
      throw new Error(error.message);
    }
    return (data ?? []).reduce((sum, row) => sum + (Number(row[column]) || 0), 0);
  }

  private async countRows(query: PromiseLike<AggregateResult>): Promise<number> {
    const { count, error } = await query;
    if (error) {
      throw new Error(error.message);
    }
    return count ?? 0;
  }

  /**
   * Single parallel fetch of live ledger, customers, villages, schedules, online
   * payments, pending absences, and recent audit alerts. Client-side period and
   * village filters derive views from this snapshot without duplicate API calls.
   */
  getOperationsSnapshot(): Observable<LoadState<OperationsSnapshot>> {
    return new Observable((subscriber) => {
      subscriber.next({ status: 'loading' });

      const client = this._supabaseService.client;

      Promise.all([
        client
          .from('customers')
          .select(
            'id, name, phone, status, village_id, villages(name), loan_amount, amount_given, weekly_due_amount, outstanding_balance, total_paid, total_due, credit_balance',
          )
          .order('name', { ascending: true }),
        client.from('villages').select('id, name, is_active').order('name', { ascending: true }),
        client
          .from('payment_history')
          .select(
            'id, original_payment_id, customer_id, amount, payment_method, reference, payment_date, notes, reversed, reversed_at, reversed_reason, created_at',
          )
          .order('payment_date', { ascending: false })
          .limit(2000),
        client
          .from('weekly_schedules')
          .select(
            'id, customer_id, week_start_date, week_end_date, due_date, due_amount, paid, absence_recorded, absence_approved',
          )
          .order('due_date', { ascending: true })
          .limit(2000),
        client
          .from('online_payments')
          .select('id, customer_id, gateway, transaction_id, amount, status, paid_at, created_at')
          .order('created_at', { ascending: false })
          .limit(500),
        client
          .from('absences')
          .select('id, customer_id, week_start_date, reason, status, created_at')
          .eq('status', 'pending')
          .order('week_start_date', { ascending: true })
          .limit(100),
        client
          .from('audit_logs')
          .select('id, action, table_name, record_id, new_values, created_at')
          .order('created_at', { ascending: false })
          .limit(30),
      ])
        .then(
          ([
            custRes,
            villRes,
            payRes,
            schedRes,
            onlineRes,
            absRes,
            auditRes,
          ]) => {
            const firstErr =
              custRes.error ||
              villRes.error ||
              payRes.error ||
              schedRes.error ||
              onlineRes.error ||
              absRes.error ||
              auditRes.error;

            if (firstErr) {
              throw new Error(firstErr.message || STATS_ERROR);
            }

            const villages: VillageRecord[] = ((villRes.data ?? []) as Array<Record<string, unknown>>).map(
              (v) => ({
                id: String(v['id'] ?? ''),
                name: String(v['name'] ?? ''),
                is_active: v['is_active'] !== false,
              }),
            );
            const villageNameById = new Map(villages.map((v) => [v.id, v.name]));

            const customers: CustomerRecord[] = (
              (custRes.data ?? []) as Array<Record<string, unknown>>
            ).map((c) => {
              const villageId = (c['village_id'] as string | null) ?? null;
              const joinedVillage = (c['villages'] as { name?: string } | null)?.name ?? null;
              return {
                id: String(c['id'] ?? ''),
                name: String(c['name'] ?? 'Customer'),
                phone: (c['phone'] as string | null) ?? null,
                status: String(c['status'] ?? 'active'),
                village_id: villageId,
                village_name:
                  joinedVillage ?? (villageId ? (villageNameById.get(villageId) ?? null) : null),
                loan_amount: Number(c['loan_amount']) || 0,
                amount_given: Number(c['amount_given']) || 0,
                weekly_due_amount: Number(c['weekly_due_amount']) || 0,
                outstanding_balance: Number(c['outstanding_balance']) || 0,
                total_paid: Number(c['total_paid']) || 0,
                total_due: Number(c['total_due']) || 0,
                credit_balance: Number(c['credit_balance']) || 0,
              };
            });
            const customerById = new Map(customers.map((c) => [c.id, c]));

            const payments: LedgerPaymentRecord[] = (
              (payRes.data ?? []) as Array<Record<string, unknown>>
            ).map((p) => {
              const cid = String(p['customer_id'] ?? '');
              const cust = customerById.get(cid);
              return {
                id: String(p['id'] ?? ''),
                original_payment_id: String(p['original_payment_id'] ?? p['id'] ?? ''),
                customer_id: cid,
                customer_name: cust?.name ?? 'Customer',
                village_id: cust?.village_id ?? null,
                village_name: cust?.village_name ?? null,
                amount: Number(p['amount']) || 0,
                payment_method: String(p['payment_method'] ?? 'cash'),
                reference: (p['reference'] as string | null) ?? null,
                payment_date: String(p['payment_date'] ?? ''),
                notes: (p['notes'] as string | null) ?? null,
                reversed: Boolean(p['reversed']),
                reversed_at: (p['reversed_at'] as string | null) ?? null,
                reversed_reason: (p['reversed_reason'] as string | null) ?? null,
                created_at: String(p['created_at'] ?? ''),
              };
            });

            const schedules: ScheduleRecord[] = (
              (schedRes.data ?? []) as Array<Record<string, unknown>>
            ).map((s) => {
              const cid = String(s['customer_id'] ?? '');
              const cust = customerById.get(cid);
              return {
                id: String(s['id'] ?? ''),
                customer_id: cid,
                customer_name: cust?.name ?? 'Customer',
                village_id: cust?.village_id ?? null,
                village_name: cust?.village_name ?? null,
                week_start_date: String(s['week_start_date'] ?? ''),
                week_end_date: String(s['week_end_date'] ?? ''),
                due_date: String(s['due_date'] ?? ''),
                due_amount: Number(s['due_amount']) || 0,
                paid: Boolean(s['paid']),
                absence_recorded: Boolean(s['absence_recorded']),
                absence_approved:
                  s['absence_approved'] === null || s['absence_approved'] === undefined
                    ? null
                    : Boolean(s['absence_approved']),
              };
            });

            const onlinePayments: OnlinePaymentRecord[] = (
              (onlineRes.data ?? []) as Array<Record<string, unknown>>
            ).map((op) => {
              const cid = String(op['customer_id'] ?? '');
              const cust = customerById.get(cid);
              return {
                id: String(op['id'] ?? ''),
                customer_id: cid,
                customer_name: cust?.name ?? 'Customer',
                village_id: cust?.village_id ?? null,
                village_name: cust?.village_name ?? null,
                gateway: String(op['gateway'] ?? 'other'),
                transaction_id: String(op['transaction_id'] ?? ''),
                amount: Number(op['amount']) || 0,
                status: String(op['status'] ?? 'pending'),
                paid_at: (op['paid_at'] as string | null) ?? null,
                created_at: String(op['created_at'] ?? ''),
              };
            });

            const pendingAbsences: AbsenceAlertRecord[] = (
              (absRes.data ?? []) as Array<Record<string, unknown>>
            ).map((a) => {
              const cid = String(a['customer_id'] ?? '');
              const cust = customerById.get(cid);
              return {
                id: String(a['id'] ?? ''),
                customer_id: cid,
                customer_name: cust?.name ?? 'Customer',
                village_name: cust?.village_name ?? null,
                week_start_date: String(a['week_start_date'] ?? ''),
                reason: (a['reason'] as string | null) ?? null,
                status: String(a['status'] ?? 'pending'),
                created_at: String(a['created_at'] ?? ''),
              };
            });

            const auditLogs: AuditAlertRecord[] = (
              (auditRes.data ?? []) as Array<Record<string, unknown>>
            ).map((l) => ({
              id: String(l['id'] ?? ''),
              action: String(l['action'] ?? ''),
              table_name: String(l['table_name'] ?? ''),
              record_id: (l['record_id'] as string | null) ?? null,
              new_values: (l['new_values'] as Record<string, unknown> | null) ?? null,
              created_at: String(l['created_at'] ?? ''),
            }));

            subscriber.next({
              status: 'success',
              data: {
                fetchedAt: new Date().toISOString(),
                customers,
                villages,
                payments,
                schedules,
                onlinePayments,
                pendingAbsences,
                auditLogs,
              },
            });
            subscriber.complete();
          },
        )
        .catch((err) => {
          console.error('Operations snapshot error:', err);
          subscriber.next({
            status: 'error',
            message: err instanceof Error && err.message ? err.message : STATS_ERROR,
          });
          subscriber.complete();
        });
    });
  }
}
