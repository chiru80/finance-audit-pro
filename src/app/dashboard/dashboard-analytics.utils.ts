import { aggregateMonthlyCollections } from './dashboard.service';
import type { MonthlyCollection } from './dashboard.service';
import type { PendingPayment } from '../core/outbox.service';

export type PeriodPreset = 'today' | '7d' | 'this_month' | '30d' | 'all' | 'custom';
export type ActivityStatus = 'collected' | 'pending' | 'overdue' | 'failed' | 'reversed';
export type ActivityFilter = 'all' | 'collected' | 'pending' | 'overdue' | 'failed' | 'reversed';

export interface CustomerRecord {
  id: string;
  name: string;
  phone: string | null;
  status: 'active' | 'inactive' | 'suspended' | string;
  village_id: string | null;
  village_name: string | null;
  loan_amount: number;
  amount_given: number;
  weekly_due_amount: number;
  outstanding_balance: number;
  total_paid: number;
  total_due: number;
  credit_balance: number;
}

export interface VillageRecord {
  id: string;
  name: string;
  is_active: boolean;
}

export interface LedgerPaymentRecord {
  id: string;
  original_payment_id: string;
  customer_id: string;
  customer_name: string;
  village_id: string | null;
  village_name: string | null;
  amount: number;
  payment_method: string;
  reference: string | null;
  payment_date: string;
  notes: string | null;
  reversed: boolean;
  reversed_at: string | null;
  reversed_reason: string | null;
  created_at: string;
}

export interface ScheduleRecord {
  id: string;
  customer_id: string;
  customer_name: string;
  village_id: string | null;
  village_name: string | null;
  week_start_date: string;
  week_end_date: string;
  due_date: string;
  due_amount: number;
  paid: boolean;
  absence_recorded: boolean;
  absence_approved: boolean | null;
}

export interface OnlinePaymentRecord {
  id: string;
  customer_id: string;
  customer_name: string;
  village_id: string | null;
  village_name: string | null;
  gateway: string;
  transaction_id: string;
  amount: number;
  status: 'pending' | 'completed' | 'failed' | 'refunded' | string;
  paid_at: string | null;
  created_at: string;
}

export interface AbsenceAlertRecord {
  id: string;
  customer_id: string;
  customer_name: string;
  village_name: string | null;
  week_start_date: string;
  reason: string | null;
  status: string;
  created_at: string;
}

export interface AuditAlertRecord {
  id: string;
  action: string;
  table_name: string;
  record_id: string | null;
  new_values: Record<string, unknown> | null;
  created_at: string;
}

export interface OperationsSnapshot {
  fetchedAt: string;
  customers: CustomerRecord[];
  villages: VillageRecord[];
  payments: LedgerPaymentRecord[];
  schedules: ScheduleRecord[];
  onlinePayments: OnlinePaymentRecord[];
  pendingAbsences: AbsenceAlertRecord[];
  auditLogs: AuditAlertRecord[];
}

export interface DashboardFilter {
  preset: PeriodPreset;
  villageId: string; // 'all' or village UUID
  customFrom: string;
  customTo: string;
}

export interface DateWindow {
  from: string | null;
  to: string;
  label: string;
}

export interface ActionQueueItem {
  id: string;
  customerId?: string;
  title: string;
  subtitle: string;
  amountPaise: number | null;
  date: string;
  severity: 'danger' | 'warning' | 'info';
  badge: string;
  route: string[];
  queryParams?: Record<string, string>;
}

export interface DailyCollectionPoint {
  date: string;
  label: string;
  amount: number;
  count: number;
  heightPct: number;
}

export interface VillagePerformanceRow {
  villageId: string | null;
  villageName: string;
  isActive: boolean;
  customerCount: number;
  periodCollected: number;
  totalCollected: number;
  totalDue: number;
  outstanding: number;
  efficiencyPct: number;
  sharePct: number;
}

export interface OutstandingTrendPoint {
  month: string;
  label: string;
  scheduledCumulative: number;
  collectedCumulative: number;
  outstanding: number;
}

export interface RecentActivityRow {
  id: string;
  customerId: string | null;
  customerName: string;
  villageName: string;
  amount: number;
  date: string;
  sortKey: string;
  methodOrSource: string;
  reference: string | null;
  status: ActivityStatus;
  route: string[];
  queryParams?: Record<string, string>;
}

export interface PeriodComparison {
  label: string;
  currentLabel: string;
  previousLabel: string;
  currentAmount: number;
  previousAmount: number;
  deltaAmount: number;
  deltaPct: number | null;
}

export interface ComputedDashboardMetrics {
  dateWindow: DateWindow;
  summary: {
    periodCollected: number;
    periodCount: number;
    todaysCollected: number;
    todaysCount: number;
    weeklyCollected: number;
    weeklyCount: number;
    outstandingAmount: number;
  };
  kpis: {
    totalCustomers: number;
    activeCustomers: number;
    customersWithDues: number;
    totalVillages: number;
    activeVillages: number;
    totalCollectionsLifetime: number;
    totalAllocatedRecovered: number;
    totalCreditBalance: number;
    outstandingDues: number;
    overdueAmount: number;
    overdueCount: number;
  };
  actionCenter: {
    totalAlerts: number;
    overdueItems: ActionQueueItem[];
    overdueTotalCount: number;
    overdueTotalAmount: number;
    pendingItems: ActionQueueItem[];
    pendingTotalCount: number;
    pendingTotalAmount: number;
    failedItems: ActionQueueItem[];
    failedTotalCount: number;
    failedTotalAmount: number;
    offlineItems: ActionQueueItem[];
    offlineFailedCount: number;
    offlinePendingCount: number;
    auditAlerts: ActionQueueItem[];
  };
  analytics: {
    monthlyTrends: Array<MonthlyCollection & { label: string; heightPct: number; count: number }>;
    dailyPerformance: DailyCollectionPoint[];
    dailyPeakAmount: number;
    dailyAverageAmount: number;
    villagePerformance: VillagePerformanceRow[];
    collectionEfficiency: {
      maturedDue: number;
      maturedCollected: number;
      maturedEfficiencyPct: number;
      totalDue: number;
      totalPaid: number;
      portfolioEfficiencyPct: number;
      uncollectedMatured: number;
    };
    outstandingTrends: OutstandingTrendPoint[];
  };
  recentActivity: RecentActivityRow[];
  comparisons: {
    weekly: PeriodComparison;
    monthly: PeriodComparison;
  };
  reconciliation: {
    ledgerVerifiedTotal: number;
    customerAllocatedTotal: number;
    creditBalanceTotal: number;
    customerScheduledTotal: number;
    customerOutstandingTotal: number;
    isBalanced: boolean;
  };
}

export function formatIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addUtcDays(date: Date, deltaDays: number): Date {
  const next = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  next.setUTCDate(next.getUTCDate() + deltaDays);
  return next;
}

export function getLocalTodayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toUtcNoonDateFromIso(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map((part) => parseInt(part, 10));
  return new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1));
}

export function getDateRangeForPreset(
  preset: PeriodPreset,
  now: Date = new Date(),
  customFrom?: string,
  customTo?: string,
): DateWindow {
  const todayIso = getLocalTodayIso(now);
  const todayUtc = toUtcNoonDateFromIso(todayIso);

  switch (preset) {
    case 'today':
      return { from: todayIso, to: todayIso, label: 'Today' };
    case '7d':
      return {
        from: formatIsoDate(addUtcDays(todayUtc, -6)),
        to: todayIso,
        label: 'Last 7 Days',
      };
    case 'this_month': {
      const monthStart = `${todayIso.slice(0, 7)}-01`;
      return { from: monthStart, to: todayIso, label: 'This Month' };
    }
    case '30d':
      return {
        from: formatIsoDate(addUtcDays(todayUtc, -29)),
        to: todayIso,
        label: 'Last 30 Days',
      };
    case 'custom': {
      const fromVal = customFrom && /^\d{4}-\d{2}-\d{2}$/.test(customFrom) ? customFrom : null;
      const toVal = customTo && /^\d{4}-\d{2}-\d{2}$/.test(customTo) ? customTo : todayIso;
      if (fromVal && toVal && fromVal > toVal) {
        return { from: toVal, to: fromVal, label: `${toVal} — ${fromVal}` };
      }
      return {
        from: fromVal,
        to: toVal,
        label: fromVal ? `${fromVal} — ${toVal}` : `Up to ${toVal}`,
      };
    }
    case 'all':
    default:
      return { from: null, to: todayIso, label: 'All Time' };
  }
}

export function computeDeltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

function inDateRange(
  dateStr: string | null | undefined,
  from: string | null,
  to: string | null,
): boolean {
  if (!dateStr) return false;
  const d = dateStr.slice(0, 10);
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

export function computeDashboardMetrics(
  snapshot: OperationsSnapshot,
  filter: DashboardFilter,
  outboxItems: readonly PendingPayment[],
  now: Date = new Date(),
): ComputedDashboardMetrics {
  const todayIso = getLocalTodayIso(now);
  const todayUtc = toUtcNoonDateFromIso(todayIso);
  const sevenDaysAgoIso = formatIsoDate(addUtcDays(todayUtc, -6));
  const dow = todayUtc.getUTCDay(); // 0=Sun..6=Sat
  const daysSinceMonday = dow === 0 ? 6 : dow - 1;
  const currentWeekStartIso = formatIsoDate(addUtcDays(todayUtc, -daysSinceMonday));
  const currentWeekEndIso = formatIsoDate(addUtcDays(todayUtc, 6 - daysSinceMonday));
  const prevWeekStartIso = formatIsoDate(addUtcDays(toUtcNoonDateFromIso(currentWeekStartIso), -7));
  const prevWeekEndIso = formatIsoDate(addUtcDays(toUtcNoonDateFromIso(currentWeekStartIso), -1));

  const currentMonthPrefix = todayIso.slice(0, 7);
  const thisMonthStartIso = `${currentMonthPrefix}-01`;
  const prevMonthFirst = new Date(
    Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth() - 1, 1),
  );
  const prevMonthLast = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 0));
  const prevMonthStartIso = formatIsoDate(prevMonthFirst);
  const prevMonthEndIso = formatIsoDate(prevMonthLast);

  const window = getDateRangeForPreset(filter.preset, now, filter.customFrom, filter.customTo);
  const villageFilterActive = filter.villageId && filter.villageId !== 'all';

  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c]));

  const scopedCustomers = villageFilterActive
    ? snapshot.customers.filter((c) => c.village_id === filter.villageId)
    : snapshot.customers;

  const scopedPayments = villageFilterActive
    ? snapshot.payments.filter((p) => {
        const cust = customerMap.get(p.customer_id);
        return (p.village_id ?? cust?.village_id) === filter.villageId;
      })
    : snapshot.payments;

  const scopedSchedules = villageFilterActive
    ? snapshot.schedules.filter((s) => {
        const cust = customerMap.get(s.customer_id);
        return (s.village_id ?? cust?.village_id) === filter.villageId;
      })
    : snapshot.schedules;

  const scopedOnline = villageFilterActive
    ? snapshot.onlinePayments.filter((op) => {
        const cust = customerMap.get(op.customer_id);
        return (op.village_id ?? cust?.village_id) === filter.villageId;
      })
    : snapshot.onlinePayments;

  const scopedPendingAbsences = villageFilterActive
    ? snapshot.pendingAbsences.filter(
        (a) => customerMap.get(a.customer_id)?.village_id === filter.villageId,
      )
    : snapshot.pendingAbsences;

  const activePayments = scopedPayments.filter((p) => !p.reversed);

  // Main Summary Metrics (from real non-reversed ledger payments & customer balances)
  const periodPayments = activePayments.filter((p) =>
    inDateRange(p.payment_date, window.from, filter.preset === 'all' ? null : window.to),
  );
  const periodCollected = periodPayments.reduce((sum, p) => sum + p.amount, 0);

  const todaysPayments = activePayments.filter((p) => p.payment_date.slice(0, 10) === todayIso);
  const todaysCollected = todaysPayments.reduce((sum, p) => sum + p.amount, 0);

  const weeklyPayments = activePayments.filter((p) =>
    inDateRange(p.payment_date, sevenDaysAgoIso, todayIso),
  );
  const weeklyCollected = weeklyPayments.reduce((sum, p) => sum + p.amount, 0);

  const outstandingAmount = scopedCustomers.reduce(
    (sum, c) => sum + Math.max(0, c.outstanding_balance || 0),
    0,
  );

  // KPI Card Metrics
  const activeCustomers = scopedCustomers.filter((c) => c.status === 'active').length;
  const customersWithDues = scopedCustomers.filter((c) => (c.outstanding_balance || 0) > 0).length;
  const activeVillages = snapshot.villages.filter((v) => v.is_active).length;

  const totalCollectionsLifetime = activePayments.reduce((sum, p) => sum + p.amount, 0);
  const totalAllocatedRecovered = scopedCustomers.reduce((sum, c) => sum + (c.total_paid || 0), 0);
  const totalCreditBalance = scopedCustomers.reduce((sum, c) => sum + (c.credit_balance || 0), 0);
  const totalScheduledDue = scopedCustomers.reduce((sum, c) => sum + (c.total_due || 0), 0);

  // Overdue Schedules (due_date < today and unpaid and due_amount > 0)
  const overdueSchedules = scopedSchedules
    .filter((s) => !s.paid && s.due_amount > 0 && s.due_date.slice(0, 10) < todayIso)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  const overdueByCustomer = new Map<
    string,
    {
      customerName: string;
      villageName: string | null;
      count: number;
      amount: number;
      oldestDate: string;
    }
  >();
  for (const s of overdueSchedules) {
    const existing = overdueByCustomer.get(s.customer_id);
    if (existing) {
      existing.count += 1;
      existing.amount += s.due_amount;
      if (s.due_date < existing.oldestDate) existing.oldestDate = s.due_date;
    } else {
      const cust = customerMap.get(s.customer_id);
      overdueByCustomer.set(s.customer_id, {
        customerName: s.customer_name || cust?.name || 'Customer',
        villageName: s.village_name || cust?.village_name || null,
        count: 1,
        amount: s.due_amount,
        oldestDate: s.due_date,
      });
    }
  }

  const overdueItems: ActionQueueItem[] = [...overdueByCustomer.entries()]
    .sort((a, b) => b[1].amount - a[1].amount)
    .slice(0, 6)
    .map(([customerId, info]) => ({
      id: `overdue-${customerId}`,
      customerId,
      title: info.customerName,
      subtitle: `${info.villageName || 'Unassigned'} · ${info.count} overdue week(s)`,
      amountPaise: info.amount,
      date: info.oldestDate,
      severity: 'danger' as const,
      badge: 'Overdue',
      route: ['/collections'],
      queryParams: { customerId },
    }));

  const overdueTotalAmount = overdueSchedules.reduce((sum, s) => sum + s.due_amount, 0);

  // Pending Customer Payments: pending online payments + upcoming due this week (not yet paid)
  const pendingOnline = scopedOnline.filter((o) => o.status === 'pending');
  const dueThisWeek = scopedSchedules.filter(
    (s) =>
      !s.paid &&
      s.due_amount > 0 &&
      s.due_date.slice(0, 10) >= todayIso &&
      s.due_date.slice(0, 10) <= currentWeekEndIso,
  );

  const pendingItems: ActionQueueItem[] = [
    ...pendingOnline.map((op) => ({
      id: `online-pending-${op.id}`,
      customerId: op.customer_id,
      title: op.customer_name || 'Customer',
      subtitle: `${op.gateway.toUpperCase()} · ${op.transaction_id}`,
      amountPaise: op.amount,
      date: op.created_at.slice(0, 10),
      severity: 'warning' as const,
      badge: 'Pending Online',
      route: ['/online-payments'],
    })),
    ...dueThisWeek.map((s) => ({
      id: `due-week-${s.id}`,
      customerId: s.customer_id,
      title: s.customer_name || customerMap.get(s.customer_id)?.name || 'Customer',
      subtitle: `${s.village_name || 'Unassigned'} · Scheduled due`,
      amountPaise: s.due_amount,
      date: s.due_date,
      severity: 'info' as const,
      badge: 'Due This Week',
      route: ['/collections'],
      queryParams: { customerId: s.customer_id },
    })),
  ].slice(0, 6);

  const pendingTotalCount = pendingOnline.length + dueThisWeek.length;
  const pendingTotalAmount =
    pendingOnline.reduce((sum, o) => sum + o.amount, 0) +
    dueThisWeek.reduce((sum, s) => sum + s.due_amount, 0);

  // Failed Payments (online_payments with status === 'failed')
  const failedOnline = scopedOnline.filter((o) => o.status === 'failed');
  const failedItems: ActionQueueItem[] = failedOnline.slice(0, 6).map((op) => ({
    id: `online-failed-${op.id}`,
    customerId: op.customer_id,
    title: op.customer_name || 'Customer',
    subtitle: `${op.gateway.toUpperCase()} · ${op.transaction_id}`,
    amountPaise: op.amount,
    date: op.created_at.slice(0, 10),
    severity: 'danger' as const,
    badge: 'Failed',
    route: ['/online-payments'],
  }));
  const failedTotalAmount = failedOnline.reduce((sum, o) => sum + o.amount, 0);

  // Offline Synchronization Failures & Queue (OutboxService)
  const scopedOutbox = villageFilterActive
    ? outboxItems.filter(
        (item) => customerMap.get(item.customerId)?.village_id === filter.villageId,
      )
    : outboxItems;
  const offlineFailed = scopedOutbox.filter((o) => o.status === 'failed' || o.attempts > 0);
  const offlinePending = scopedOutbox.filter((o) => o.status !== 'failed' && o.attempts === 0);
  const offlineItems: ActionQueueItem[] = scopedOutbox.slice(0, 6).map((o, idx) => ({
    id: `outbox-${o.id ?? idx}`,
    customerId: o.customerId,
    title: o.customerName || customerMap.get(o.customerId)?.name || 'Queued Collection',
    subtitle: o.lastError ? o.lastError : `${o.method.toUpperCase()} · Pending offline sync`,
    amountPaise: o.amountPaise,
    date: new Date(o.createdAt).toISOString().slice(0, 10),
    severity: o.status === 'failed' || o.attempts > 0 ? ('danger' as const) : ('warning' as const),
    badge: o.status === 'failed' || o.attempts > 0 ? 'Sync Failed' : 'Queued',
    route: ['/outbox'],
  }));

  // Important Audit Alerts (pending absences + recent high-signal audit log events)
  const importantActions = new Set([
    'payment_reversed',
    'absence_recorded',
    'absence_rejected',
    'customer_deleted',
  ]);
  const absenceAlerts: ActionQueueItem[] = scopedPendingAbsences.map((ab) => ({
    id: `absence-${ab.id}`,
    customerId: ab.customer_id,
    title: `${ab.customer_name || 'Customer'} — Absence Approval`,
    subtitle: `${ab.village_name || 'Portfolio'} · Week of ${ab.week_start_date}${ab.reason ? ` (${ab.reason})` : ''}`,
    amountPaise: null,
    date: ab.week_start_date,
    severity: 'warning' as const,
    badge: 'Approval Needed',
    route: ['/customers', ab.customer_id],
  }));

  const logAlerts: ActionQueueItem[] = snapshot.auditLogs
    .filter((log) => importantActions.has(log.action))
    .slice(0, 5)
    .map((log) => ({
      id: `audit-${log.id}`,
      title: formatAuditTitle(log.action),
      subtitle: `${log.table_name}${extractAuditReason(log.new_values)}`,
      amountPaise: extractAuditAmount(log.new_values),
      date: log.created_at.slice(0, 10),
      severity:
        log.action === 'payment_reversed' || log.action === 'customer_deleted'
          ? 'danger'
          : 'warning',
      badge: 'Audit Alert',
      route: ['/audit-log'],
    }));

  const auditAlerts = [...absenceAlerts, ...logAlerts].slice(0, 6);

  const totalAlerts =
    overdueByCustomer.size +
    pendingOnline.length +
    failedOnline.length +
    offlineFailed.length +
    scopedPendingAbsences.length +
    snapshot.auditLogs.filter((l) => l.action === 'payment_reversed').length;

  // Monthly Trends (Trailing 6 calendar months from real non-reversed payments)
  const monthlyRaw = aggregateMonthlyCollections(
    activePayments.map((p) => ({ date: p.payment_date, amount: p.amount })),
    todayUtc,
  );
  const monthlyCounts = new Map<string, number>();
  for (const p of activePayments) {
    const key = p.payment_date.slice(0, 7);
    monthlyCounts.set(key, (monthlyCounts.get(key) ?? 0) + 1);
  }
  const maxMonthAmount = Math.max(0, ...monthlyRaw.map((m) => m.amount));
  const monthFmt = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
  const monthlyTrends = monthlyRaw.map((m) => ({
    ...m,
    count: monthlyCounts.get(m.month) ?? 0,
    label: monthFmt.format(new Date(`${m.month}-01T00:00:00.000Z`)),
    heightPct: maxMonthAmount > 0 ? Math.round((m.amount / maxMonthAmount) * 100) : 0,
  }));

  // Daily Collection Performance (last 14 days ending on window.to, capped <= todayIso)
  const perfEndIso = window.to <= todayIso ? window.to : todayIso;
  const perfEndUtc = toUtcNoonDateFromIso(perfEndIso);
  const dailyWindowDays = 14;
  const dailyDates = Array.from({ length: dailyWindowDays }, (_, idx) =>
    formatIsoDate(addUtcDays(perfEndUtc, idx - (dailyWindowDays - 1))),
  );
  const dailySums = new Map<string, { amount: number; count: number }>(
    dailyDates.map((d) => [d, { amount: 0, count: 0 }]),
  );
  for (const p of activePayments) {
    const key = p.payment_date.slice(0, 10);
    const bucket = dailySums.get(key);
    if (bucket) {
      bucket.amount += p.amount;
      bucket.count += 1;
    }
  }
  const dayFmt = new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  });
  const maxDaily = Math.max(0, ...[...dailySums.values()].map((v) => v.amount));
  const dailyPerformance: DailyCollectionPoint[] = dailyDates.map((d) => {
    const entry = dailySums.get(d)!;
    return {
      date: d,
      label: dayFmt.format(toUtcNoonDateFromIso(d)),
      amount: entry.amount,
      count: entry.count,
      heightPct: maxDaily > 0 ? Math.round((entry.amount / maxDaily) * 100) : 0,
    };
  });
  const total14Day = dailyPerformance.reduce((sum, d) => sum + d.amount, 0);
  const dailyAverageAmount = Math.round(total14Day / dailyWindowDays);

  // Village-wise Collection Performance (ALL villages, plus Unassigned only if customers exist without village_id)
  const villageBuckets = new Map<
    string,
    {
      villageId: string | null;
      villageName: string;
      isActive: boolean;
      customerCount: number;
      periodCollected: number;
      totalCollected: number;
      totalDue: number;
      outstanding: number;
    }
  >();

  for (const v of snapshot.villages) {
    villageBuckets.set(v.id, {
      villageId: v.id,
      villageName: v.name,
      isActive: v.is_active,
      customerCount: 0,
      periodCollected: 0,
      totalCollected: 0,
      totalDue: 0,
      outstanding: 0,
    });
  }

  for (const c of snapshot.customers) {
    const bucketKey = c.village_id ?? '__unassigned__';
    if (!villageBuckets.has(bucketKey)) {
      villageBuckets.set(bucketKey, {
        villageId: c.village_id,
        villageName: c.village_name || 'Unassigned',
        isActive: true,
        customerCount: 0,
        periodCollected: 0,
        totalCollected: 0,
        totalDue: 0,
        outstanding: 0,
      });
    }
    const bucket = villageBuckets.get(bucketKey)!;
    bucket.customerCount += 1;
    bucket.totalCollected += c.total_paid || 0;
    bucket.totalDue += c.total_due || 0;
    bucket.outstanding += Math.max(0, c.outstanding_balance || 0);
  }

  for (const p of snapshot.payments) {
    if (p.reversed) continue;
    if (!inDateRange(p.payment_date, window.from, filter.preset === 'all' ? null : window.to))
      continue;
    const cust = customerMap.get(p.customer_id);
    const bucketKey = p.village_id ?? cust?.village_id ?? '__unassigned__';
    const bucket = villageBuckets.get(bucketKey);
    if (bucket) {
      bucket.periodCollected += p.amount;
    }
  }

  const allVillageRows = [...villageBuckets.values()].filter(
    (b) => !villageFilterActive || b.villageId === filter.villageId,
  );
  const grandVillagePeriodTotal = allVillageRows.reduce((sum, v) => sum + v.periodCollected, 0);
  const grandVillageTotal = allVillageRows.reduce((sum, v) => sum + v.totalCollected, 0);
  const shareDenominator =
    grandVillagePeriodTotal > 0 ? grandVillagePeriodTotal : grandVillageTotal;

  const villagePerformance: VillagePerformanceRow[] = allVillageRows
    .map((v) => {
      const num = grandVillagePeriodTotal > 0 ? v.periodCollected : v.totalCollected;
      return {
        ...v,
        efficiencyPct:
          v.totalDue > 0 ? Math.min(100, Math.round((v.totalCollected / v.totalDue) * 100)) : 0,
        sharePct: shareDenominator > 0 ? Math.round((num / shareDenominator) * 100) : 0,
      };
    })
    .sort((a, b) => b.periodCollected - a.periodCollected || b.totalCollected - a.totalCollected);

  // Collection Efficiency (matured schedules due <= today vs total paid, and full portfolio efficiency)
  const maturedDue = scopedSchedules
    .filter((s) => s.due_date.slice(0, 10) <= todayIso)
    .reduce((sum, s) => sum + (s.due_amount || 0), 0);
  const maturedPaidByFlag = scopedSchedules
    .filter((s) => s.due_date.slice(0, 10) <= todayIso && s.paid)
    .reduce((sum, s) => sum + (s.due_amount || 0), 0);
  // Use customer total_paid bounded by maturedDue when schedules carry partial payments cleanly
  const maturedCollected =
    maturedDue > 0
      ? Math.min(maturedDue, Math.max(maturedPaidByFlag, totalAllocatedRecovered))
      : totalAllocatedRecovered;
  const maturedEfficiencyPct =
    maturedDue > 0 ? Math.min(100, Math.round((maturedCollected / maturedDue) * 100)) : 0;
  const portfolioEfficiencyPct =
    totalScheduledDue > 0
      ? Math.min(100, Math.round((totalAllocatedRecovered / totalScheduledDue) * 100))
      : 0;

  // Outstanding Amount Trends (last 6 months cumulative scheduled due <= monthEnd - cumulative collected <= monthEnd)
  const outstandingTrends: OutstandingTrendPoint[] = monthlyRaw.map((m) => {
    const [yr, mo] = m.month.split('-').map((n) => parseInt(n, 10));
    const endOfMonthIso = formatIsoDate(new Date(Date.UTC(yr, mo, 0)));
    const scheduledCumulative = scopedSchedules
      .filter((s) => s.due_date.slice(0, 10) <= endOfMonthIso)
      .reduce((sum, s) => sum + (s.due_amount || 0), 0);
    const collectedCumulative = activePayments
      .filter((p) => p.payment_date.slice(0, 10) <= endOfMonthIso)
      .reduce((sum, p) => sum + p.amount, 0);
    return {
      month: m.month,
      label: monthFmt.format(new Date(`${m.month}-01T00:00:00.000Z`)),
      scheduledCumulative,
      collectedCumulative,
      outstanding: Math.max(0, scheduledCumulative - collectedCumulative),
    };
  });

  // Unified Recent Activity Feed (Collected + Pending + Overdue + Failed + Reversed)
  const ledgerRows: RecentActivityRow[] = scopedPayments.map((p) => {
    const cust = customerMap.get(p.customer_id);
    return {
      id: `pay-${p.id}`,
      customerId: p.customer_id,
      customerName: p.customer_name || cust?.name || 'Customer',
      villageName: p.village_name || cust?.village_name || 'Unassigned',
      amount: p.amount,
      date: p.payment_date.slice(0, 10),
      sortKey: `${p.payment_date.slice(0, 10)}T${(p.created_at || '').slice(11, 19) || '12:00:00'}`,
      methodOrSource: p.payment_method.toUpperCase(),
      reference: p.reference,
      status: p.reversed ? ('reversed' as const) : ('collected' as const),
      route: ['/ledger'],
      queryParams: { customerId: p.customer_id },
    };
  });

  const onlinePendingOrFailedRows: RecentActivityRow[] = scopedOnline
    .filter((o) => o.status === 'pending' || o.status === 'failed')
    .map((op) => {
      const cust = customerMap.get(op.customer_id);
      return {
        id: `online-${op.id}`,
        customerId: op.customer_id,
        customerName: op.customer_name || cust?.name || 'Customer',
        villageName: op.village_name || cust?.village_name || 'Unassigned',
        amount: op.amount,
        date: op.created_at.slice(0, 10),
        sortKey: op.created_at,
        methodOrSource: op.gateway.toUpperCase(),
        reference: op.transaction_id,
        status: op.status === 'failed' ? ('failed' as const) : ('pending' as const),
        route: ['/online-payments'],
      };
    });

  const overdueActivityRows: RecentActivityRow[] = overdueSchedules.slice(0, 15).map((s) => {
    const cust = customerMap.get(s.customer_id);
    return {
      id: `sched-overdue-${s.id}`,
      customerId: s.customer_id,
      customerName: s.customer_name || cust?.name || 'Customer',
      villageName: s.village_name || cust?.village_name || 'Unassigned',
      amount: s.due_amount,
      date: s.due_date.slice(0, 10),
      sortKey: `${s.due_date.slice(0, 10)}T00:00:00`,
      methodOrSource: 'WEEKLY DUE',
      reference: `${s.week_start_date} – ${s.week_end_date}`,
      status: 'overdue' as const,
      route: ['/collections'],
      queryParams: { customerId: s.customer_id },
    };
  });

  const recentActivity = [...ledgerRows, ...onlinePendingOrFailedRows, ...overdueActivityRows].sort(
    (a, b) => b.sortKey.localeCompare(a.sortKey),
  );

  // Weekly & Monthly Comparisons
  const thisWeekAmount = activePayments
    .filter((p) => inDateRange(p.payment_date, currentWeekStartIso, currentWeekEndIso))
    .reduce((sum, p) => sum + p.amount, 0);
  const prevWeekAmount = activePayments
    .filter((p) => inDateRange(p.payment_date, prevWeekStartIso, prevWeekEndIso))
    .reduce((sum, p) => sum + p.amount, 0);

  const thisMonthAmount = activePayments
    .filter((p) => inDateRange(p.payment_date, thisMonthStartIso, todayIso))
    .reduce((sum, p) => sum + p.amount, 0);
  const prevMonthAmount = activePayments
    .filter((p) => inDateRange(p.payment_date, prevMonthStartIso, prevMonthEndIso))
    .reduce((sum, p) => sum + p.amount, 0);

  // Reconciliation Check (Customers outstanding + total_paid vs total_due; Ledger verified vs allocated + credit)
  const reconciliation = {
    ledgerVerifiedTotal: totalCollectionsLifetime,
    customerAllocatedTotal: totalAllocatedRecovered,
    creditBalanceTotal: totalCreditBalance,
    customerScheduledTotal: totalScheduledDue,
    customerOutstandingTotal: outstandingAmount,
    isBalanced:
      totalScheduledDue === 0
        ? outstandingAmount === 0
        : outstandingAmount === Math.max(0, totalScheduledDue - totalAllocatedRecovered),
  };

  return {
    dateWindow: window,
    summary: {
      periodCollected,
      periodCount: periodPayments.length,
      todaysCollected,
      todaysCount: todaysPayments.length,
      weeklyCollected,
      weeklyCount: weeklyPayments.length,
      outstandingAmount,
    },
    kpis: {
      totalCustomers: scopedCustomers.length,
      activeCustomers,
      customersWithDues,
      totalVillages: villageFilterActive ? 1 : snapshot.villages.length,
      activeVillages: villageFilterActive
        ? snapshot.villages.some((v) => v.id === filter.villageId && v.is_active)
          ? 1
          : 0
        : activeVillages,
      totalCollectionsLifetime,
      totalAllocatedRecovered,
      totalCreditBalance,
      outstandingDues: outstandingAmount,
      overdueAmount: overdueTotalAmount,
      overdueCount: overdueSchedules.length,
    },
    actionCenter: {
      totalAlerts,
      overdueItems,
      overdueTotalCount: overdueSchedules.length,
      overdueTotalAmount,
      pendingItems,
      pendingTotalCount,
      pendingTotalAmount,
      failedItems,
      failedTotalCount: failedOnline.length,
      failedTotalAmount,
      offlineItems,
      offlineFailedCount: offlineFailed.length,
      offlinePendingCount: offlinePending.length,
      auditAlerts,
    },
    analytics: {
      monthlyTrends,
      dailyPerformance,
      dailyPeakAmount: maxDaily,
      dailyAverageAmount,
      villagePerformance,
      collectionEfficiency: {
        maturedDue,
        maturedCollected,
        maturedEfficiencyPct,
        totalDue: totalScheduledDue,
        totalPaid: totalAllocatedRecovered,
        portfolioEfficiencyPct,
        uncollectedMatured: Math.max(0, maturedDue - maturedCollected),
      },
      outstandingTrends,
    },
    recentActivity,
    comparisons: {
      weekly: {
        label: 'Weekly Comparison',
        currentLabel: `This Week (${currentWeekStartIso})`,
        previousLabel: `Last Week (${prevWeekStartIso})`,
        currentAmount: thisWeekAmount,
        previousAmount: prevWeekAmount,
        deltaAmount: thisWeekAmount - prevWeekAmount,
        deltaPct: computeDeltaPct(thisWeekAmount, prevWeekAmount),
      },
      monthly: {
        label: 'Monthly Comparison',
        currentLabel: `This Month (${currentMonthPrefix})`,
        previousLabel: `Last Month (${prevMonthStartIso.slice(0, 7)})`,
        currentAmount: thisMonthAmount,
        previousAmount: prevMonthAmount,
        deltaAmount: thisMonthAmount - prevMonthAmount,
        deltaPct: computeDeltaPct(thisMonthAmount, prevMonthAmount),
      },
    },
    reconciliation,
  };
}

function formatAuditTitle(action: string): string {
  switch (action) {
    case 'payment_reversed':
      return 'Payment Reversed';
    case 'absence_recorded':
      return 'Customer Absence Logged';
    case 'absence_rejected':
      return 'Absence Rejected';
    case 'customer_deleted':
      return 'Customer Deleted';
    default:
      return action.replace(/_/g, ' ');
  }
}

function extractAuditReason(values: Record<string, unknown> | null): string {
  const reason = values?.['reason'];
  return typeof reason === 'string' && reason.trim() ? ` · "${reason.trim()}"` : '';
}

function extractAuditAmount(values: Record<string, unknown> | null): number | null {
  const amt = values?.['amount'];
  return typeof amt === 'number' && Number.isFinite(amt) ? amt : null;
}
