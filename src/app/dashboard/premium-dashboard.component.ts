import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { Subject, startWith, switchMap } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { OutboxService } from '../core/outbox.service';
import { GlassGoldStatCardComponent } from '../design-system/components/glass-gold-stat-card.component';
import { I18nPipe } from '../shared/i18n.pipe';
import { MoneyPipe } from '../shared/money-pipe';
import { downloadCsv } from '../utils/csv.utils';
import type {
  ActivityFilter,
  ActivityStatus,
  OperationsSnapshot,
  PeriodPreset,
} from './dashboard-analytics.utils';
import { computeDashboardMetrics, getLocalTodayIso } from './dashboard-analytics.utils';
import type { LoadState } from './dashboard.service';
import { DashboardService } from './dashboard.service';

@Component({
  selector: 'app-premium-dashboard',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MoneyPipe,
    I18nPipe,
    GlassGoldStatCardComponent,
  ],
  templateUrl: './premium-dashboard.component.html',
  styleUrls: ['./premium-dashboard.component.css'],
})
export class PremiumDashboardComponent {
  private readonly dashboardService = inject(DashboardService);
  private readonly authService = inject(AuthService);
  private readonly outboxService = inject(OutboxService);

  private readonly snapshotReload = new Subject<void>();

  readonly snapshotState = toSignal(
    this.snapshotReload.pipe(
      startWith(undefined),
      switchMap(() => this.dashboardService.getOperationsSnapshot()),
    ),
    { initialValue: { status: 'loading' } as LoadState<OperationsSnapshot> },
  );

  // Filter & UI state (instant signal derivation — 0 duplicate API calls)
  readonly selectedPreset = signal<PeriodPreset>('this_month');
  readonly selectedVillageId = signal<string>('all');
  readonly customFrom = signal<string>(getLocalTodayIso());
  readonly customTo = signal<string>(getLocalTodayIso());
  readonly actionTab = signal<'all' | 'overdue' | 'pending' | 'failed' | 'offline' | 'audit'>(
    'all',
  );
  readonly activityFilter = signal<ActivityFilter>('all');
  readonly activitySearch = signal<string>('');
  readonly notificationsOpen = signal<boolean>(false);

  readonly skeletonSlots = [0, 1, 2, 3];

  readonly periodPresets: ReadonlyArray<{ id: PeriodPreset; label: string }> = [
    { id: 'today', label: 'Today' },
    { id: '7d', label: 'Last 7 Days' },
    { id: 'this_month', label: 'This Month' },
    { id: '30d', label: 'Last 30 Days' },
    { id: 'all', label: 'All Time' },
    { id: 'custom', label: 'Custom' },
  ];

  readonly activityFilters: ReadonlyArray<{ id: ActivityFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'collected', label: 'Collected' },
    { id: 'pending', label: 'Pending' },
    { id: 'overdue', label: 'Overdue' },
    { id: 'failed', label: 'Failed' },
    { id: 'reversed', label: 'Reversed' },
  ];

  readonly snapshot = computed(() => {
    const state = this.snapshotState();
    return state.status === 'success' ? state.data : null;
  });

  readonly snapshotLoading = computed(() => this.snapshotState().status === 'loading');

  readonly snapshotError = computed(() => {
    const state = this.snapshotState();
    return state.status === 'error' ? state.message : null;
  });

  readonly metrics = computed(() => {
    const snap = this.snapshot();
    if (!snap) return null;
    return computeDashboardMetrics(
      snap,
      {
        preset: this.selectedPreset(),
        villageId: this.selectedVillageId(),
        customFrom: this.customFrom(),
        customTo: this.customTo(),
      },
      this.outboxService.pending(),
    );
  });

  readonly activeVillageName = computed(() => {
    const vid = this.selectedVillageId();
    if (!vid || vid === 'all') return null;
    return this.snapshot()?.villages.find((v) => v.id === vid)?.name ?? null;
  });

  readonly villageQueryParams = computed(() => {
    const vid = this.selectedVillageId();
    return vid && vid !== 'all' ? { villageId: vid } : null;
  });

  readonly villageNewCustomerParams = computed(() => this.villageQueryParams());

  readonly lastUpdatedFormatted = computed(() => {
    const fetchedAt = this.snapshot()?.fetchedAt;
    if (!fetchedAt) return null;
    return new Date(fetchedAt).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });
  });

  readonly lastUpdatedTitle = computed(() => {
    const fetchedAt = this.snapshot()?.fetchedAt;
    return fetchedAt ? `Last successful ledger sync: ${new Date(fetchedAt).toLocaleString()}` : '';
  });

  readonly topNotifications = computed(() => {
    const m = this.metrics();
    if (!m) return [];
    return [
      ...m.actionCenter.overdueItems.slice(0, 2),
      ...m.actionCenter.failedItems.slice(0, 2),
      ...m.actionCenter.offlineItems.slice(0, 2),
      ...m.actionCenter.auditAlerts.slice(0, 2),
    ].slice(0, 6);
  });

  readonly hasMonthlyData = computed(
    () => this.metrics()?.analytics.monthlyTrends.some((t) => t.amount > 0) ?? false,
  );

  readonly hasDailyData = computed(
    () => this.metrics()?.analytics.dailyPerformance.some((d) => d.amount > 0) ?? false,
  );

  readonly hasOutstandingTrend = computed(
    () => this.metrics()?.analytics.outstandingTrends.some((t) => t.outstanding > 0) ?? false,
  );

  readonly efficiencyDashOffset = computed(() => {
    const pct = this.metrics()?.analytics.collectionEfficiency.maturedEfficiencyPct ?? 0;
    const circumference = 314.16;
    return circumference - (Math.min(100, Math.max(0, pct)) / 100) * circumference;
  });

  readonly outstandingChartGeometry = computed(() => {
    const rows = this.metrics()?.analytics.outstandingTrends ?? [];
    if (!rows.length) {
      return {
        linePath: '',
        areaPath: '',
        points: [] as Array<{
          month: string;
          label: string;
          outstanding: number;
          x: number;
          y: number;
        }>,
      };
    }
    const maxVal = Math.max(1, ...rows.map((r) => r.outstanding));
    const width = 600;
    const height = 150;
    const padX = 24;
    const padY = 16;
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;

    const points = rows.map((r, idx) => {
      const x = rows.length === 1 ? width / 2 : padX + (idx / (rows.length - 1)) * usableW;
      const y = padY + (1 - r.outstanding / maxVal) * usableH;
      return { ...r, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    });

    const linePath = points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
    const areaPath = `${linePath} L ${points[points.length - 1].x} ${height} L ${points[0].x} ${height} Z`;
    return { linePath, areaPath, points };
  });

  readonly filteredActivity = computed(() => {
    const m = this.metrics();
    if (!m) return [];
    const status = this.activityFilter();
    const q = this.activitySearch().trim().toLowerCase();

    return m.recentActivity
      .filter((row) => status === 'all' || row.status === status)
      .filter(
        (row) =>
          !q ||
          row.customerName.toLowerCase().includes(q) ||
          row.villageName.toLowerCase().includes(q) ||
          (row.reference ?? '').toLowerCase().includes(q) ||
          row.methodOrSource.toLowerCase().includes(q),
      )
      .slice(0, 20);
  });

  readonly comparisonCards = computed(() => {
    const m = this.metrics();
    if (!m) return [];
    return [m.comparisons.weekly, m.comparisons.monthly];
  });

  readonly todayFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  readonly userName = computed(() => {
    const user = this.authService.user();
    return user?.user_metadata?.['full_name'] || user?.email?.split('@')[0] || 'Partner';
  });

  readonly greeting = computed(() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  });

  readonly statIcons = {
    customers:
      'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z',
    villages:
      'M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0zM15 11a3 3 0 11-6 0 3 3 0 016 0z',
    collections:
      'M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
    outstanding:
      'M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z',
  };

  setPreset(preset: PeriodPreset): void {
    this.selectedPreset.set(preset);
  }

  selectVillageDrill(villageId: string): void {
    this.selectedVillageId.set(this.selectedVillageId() === villageId ? 'all' : villageId);
  }

  resetFilters(): void {
    this.selectedPreset.set('this_month');
    this.selectedVillageId.set('all');
  }

  toggleNotificationsPanel(): void {
    this.notificationsOpen.update((v) => !v);
  }

  refreshDashboard(): void {
    this.snapshotReload.next();
  }

  activityStatusLabel(status: ActivityStatus): string {
    switch (status) {
      case 'collected':
        return 'Collected';
      case 'pending':
        return 'Pending';
      case 'overdue':
        return 'Overdue';
      case 'failed':
        return 'Failed';
      case 'reversed':
        return 'Reversed';
    }
  }

  formatCompactRupees(paise: number): string {
    const rs = paise / 100;
    if (rs >= 10000000) return `₹${(rs / 10000000).toFixed(1)}Cr`;
    if (rs >= 100000) return `₹${(rs / 100000).toFixed(1)}L`;
    if (rs >= 1000) return `₹${(rs / 1000).toFixed(1)}K`;
    return `₹${rs.toFixed(0)}`;
  }

  exportExcelCsv(): void {
    const m = this.metrics();
    if (!m) return;

    const rows: Array<Array<string | number>> = [
      ['Finance Audit Pro — Executive Operations Summary'],
      ['Period', m.dateWindow.label, 'Village', this.activeVillageName() ?? 'All Villages'],
      [],
      ['Section', 'Metric', 'Amount (INR)', 'Detail'],
      [
        'Summary',
        'Period Collections',
        (m.summary.periodCollected / 100).toFixed(2),
        `${m.summary.periodCount} entries`,
      ],
      [
        'Summary',
        "Today's Collections",
        (m.summary.todaysCollected / 100).toFixed(2),
        `${m.summary.todaysCount} entries`,
      ],
      [
        'Summary',
        'Last 7 Days Collections',
        (m.summary.weeklyCollected / 100).toFixed(2),
        `${m.summary.weeklyCount} entries`,
      ],
      [
        'Summary',
        'Total Outstanding',
        (m.summary.outstandingAmount / 100).toFixed(2),
        `${m.kpis.customersWithDues} borrowers`,
      ],
      [
        'Comparison',
        m.comparisons.weekly.label,
        (m.comparisons.weekly.currentAmount / 100).toFixed(2),
        `Prev: ${(m.comparisons.weekly.previousAmount / 100).toFixed(2)}`,
      ],
      [
        'Comparison',
        m.comparisons.monthly.label,
        (m.comparisons.monthly.currentAmount / 100).toFixed(2),
        `Prev: ${(m.comparisons.monthly.previousAmount / 100).toFixed(2)}`,
      ],
      [],
      [
        'Village',
        'Customers',
        'Period Collected (INR)',
        'Lifetime Paid (INR)',
        'Outstanding (INR)',
        'Efficiency %',
      ],
      ...m.analytics.villagePerformance.map((v) => [
        v.villageName,
        v.customerCount,
        (v.periodCollected / 100).toFixed(2),
        (v.totalCollected / 100).toFixed(2),
        (v.outstanding / 100).toFixed(2),
        `${v.efficiencyPct}%`,
      ]),
      [],
      [
        'Activity Date',
        'Customer',
        'Village',
        'Method / Source',
        'Reference',
        'Amount (INR)',
        'Status',
      ],
      ...this.filteredActivity().map((r) => [
        r.date,
        r.customerName,
        r.villageName,
        r.methodOrSource,
        r.reference ?? '',
        (r.amount / 100).toFixed(2),
        this.activityStatusLabel(r.status),
      ]),
    ];

    downloadCsv(`finance-operations-${getLocalTodayIso()}.csv`, rows);
  }

  exportPdfPrint(): void {
    window.print();
  }
}
