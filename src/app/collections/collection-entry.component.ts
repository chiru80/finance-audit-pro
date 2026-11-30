import type { OnInit } from '@angular/core';
import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { SupabaseService } from '../supabase.service';
import { AuthService } from '../auth/auth.service';
import { CollectionService } from '../collection.service';
import { OfflineStatusService } from '../core/offline-status.service';
import { OutboxService } from '../core/outbox.service';
import { IndexedDbService } from '../core/indexed-db.service';
import type { Customer } from '../customers/customer.types';
import { WeeklyTrackerComponent } from './weekly-tracker.component';
import { GlassCardComponent } from '../design-system/components/glass-card.component';
import { GlassButtonComponent } from '../design-system/components/glass-button.component';
import type { GlassTabItem } from '../design-system/components/glass-tabs.component';
import { GlassTabsComponent } from '../design-system/components/glass-tabs.component';
import { GlassInputDirective } from '../design-system/components/glass-input.directive';
import {
  previewWeekByWeekPayment,
  type CustomerScheduleSummary,
} from '../utils/allocation.utils';
import { formatPaiseToINR } from '../utils/currency.utils';
import { extractErrorMessage } from '../utils/error.utils';
import { I18nPipe } from '../shared/i18n.pipe';

@Component({
  selector: 'app-collection-entry',
  standalone: true,
  imports: [
    CommonModule,
    DatePipe,
    FormsModule,
    RouterLink,
    WeeklyTrackerComponent,
    GlassCardComponent,
    GlassButtonComponent,
    GlassTabsComponent,
    GlassInputDirective,
    I18nPipe,
  ],
  templateUrl: './collection-entry.component.html',
  styleUrls: ['./collection-entry.component.css'],
})
export class CollectionEntryComponent implements OnInit {
  private readonly _supabaseService = inject(SupabaseService);
  private readonly _authService = inject(AuthService);
  private readonly _collectionService = inject(CollectionService);
  private readonly _route = inject(ActivatedRoute);
  protected readonly offlineStatus = inject(OfflineStatusService);
  private readonly outbox = inject(OutboxService);
  private readonly idb = inject(IndexedDbService);

  activeTab = signal<'record' | 'tracker'>('record');
  loading = signal(true);
  loadingSchedules = signal(false);
  error = signal<string | null>(null);
  customers = signal<Customer[]>([]);
  selectedVillage = signal<string>('all');
  selectedCustomer = signal<string>('');
  selectedMethod = signal<'cash' | 'online' | 'cheque' | 'other'>('cash');
  amountInRupees = signal<number>(0);
  reference = signal<string>('');
  notes = signal<string>('');
  customersLoaded = signal(false);
  success = signal<string | null>(null);
  scheduleSummary = signal<CustomerScheduleSummary | null>(null);
  allowPartialPayments = signal<boolean>(true);
  allocationDirection = signal<'fifo' | 'lifo'>('fifo');

  availableVillages = computed(() => {
    const map = new Map<string, string>();
    for (const c of this.customers()) {
      if (c.village_id) {
        map.set(c.village_id, c.villages?.name || 'Unnamed Village');
      }
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  hasUnassignedVillage = computed(() => this.customers().some((c) => !c.village_id));

  filteredCustomers = computed(() => {
    const village = this.selectedVillage();
    if (village === 'all') return this.customers();
    if (village === 'unassigned') return this.customers().filter((c) => !c.village_id);
    return this.customers().filter((c) => c.village_id === village);
  });

  selectedCustomerObj = computed(() => {
    const id = this.selectedCustomer();
    if (!id) return null;
    return this.customers().find((c) => c.id === id) || null;
  });

  hasActiveSchedules = computed(() => (this.scheduleSummary()?.totalWeeks ?? 0) > 0);

  isLoanCompleted = computed(() => {
    const cust = this.selectedCustomerObj();
    if (!cust) return false;
    const summary = this.scheduleSummary();
    if (summary && summary.totalWeeks > 0) {
      return summary.isCompleted;
    }
    return (cust.total_due || 0) > 0 && (cust.outstanding_balance || 0) <= 0;
  });

  remainingBalancePaise = computed(() => {
    const cust = this.selectedCustomerObj();
    if (!cust) return 0;
    const summary = this.scheduleSummary();
    if (summary && summary.totalWeeks > 0) {
      return summary.totalRemainingPaise;
    }
    return Math.max(0, cust.outstanding_balance || 0);
  });

  nextWeekRemainingPaise = computed(() => {
    const cust = this.selectedCustomerObj();
    if (!cust) return 0;
    const summary = this.scheduleSummary();
    if (summary && summary.totalWeeks > 0) {
      return summary.nextUnpaidWeek?.remainingPaise ?? 0;
    }
    return cust.weekly_due_amount || 0;
  });

  unpaidWeeksCount = computed(() => {
    const summary = this.scheduleSummary();
    if (summary && summary.totalWeeks > 0) {
      return summary.unpaidWeeksCount;
    }
    return this.selectedCustomerObj()?.total_weeks ?? 0;
  });

  twoWeeksTotalPaise = computed(() => {
    const summary = this.scheduleSummary();
    if (summary && summary.totalWeeks > 0) {
      const unpaid = summary.weeks.filter((w) => !w.paid && w.remainingPaise > 0);
      const ordered = this.allocationDirection() === 'lifo' ? [...unpaid].reverse() : unpaid;
      return ordered.slice(0, 2).reduce((sum, w) => sum + w.remainingPaise, 0);
    }
    return (this.selectedCustomerObj()?.weekly_due_amount ?? 0) * 2;
  });

  allocationPreview = computed(() => {
    const summary = this.scheduleSummary();
    if (!summary || summary.totalWeeks === 0) return null;
    const paise = Math.round((Number(this.amountInRupees()) || 0) * 100);
    if (paise <= 0) return null;
    return previewWeekByWeekPayment(summary, paise, this.allocationDirection());
  });

  amountValidationError = computed(() => {
    const cust = this.selectedCustomerObj();
    if (!cust) return null;
    if (this.isLoanCompleted()) {
      return 'Loan completed — all weekly installments are settled. Further collections are closed.';
    }

    const paise = Math.round((Number(this.amountInRupees()) || 0) * 100);
    if (paise <= 0) return null;

    const summary = this.scheduleSummary();
    if (summary && summary.totalWeeks > 0) {
      if (paise > summary.totalRemainingPaise) {
        return `Entered ${formatPaiseToINR(paise)} exceeds remaining unpaid balance (${formatPaiseToINR(summary.totalRemainingPaise)}) across remaining week(s).`;
      }
      if (!this.allowPartialPayments() && summary.nextUnpaidWeek) {
        const minRequired = Math.min(
          summary.nextUnpaidWeek.remainingPaise,
          summary.totalRemainingPaise,
        );
        if (paise < minRequired) {
          return `Partial payments are disabled. Amount must be at least ${formatPaiseToINR(minRequired)} to settle Week ${summary.nextUnpaidWeek.weekNumber}.`;
        }
      }
    } else if ((cust.total_due || 0) > 0 && paise > (cust.outstanding_balance || 0)) {
      return `Entered ${formatPaiseToINR(paise)} exceeds remaining outstanding balance (${formatPaiseToINR(cust.outstanding_balance || 0)}).`;
    }

    return null;
  });

  canSubmit = computed(() => {
    if (this.loading() || !this.selectedCustomer() || this.isLoanCompleted()) return false;
    const paise = Math.round((Number(this.amountInRupees()) || 0) * 100);
    if (paise <= 0) return false;
    return !this.amountValidationError();
  });

  paymentMethods: ('cash' | 'online' | 'cheque' | 'other')[] = [
    'cash',
    'online',
    'cheque',
    'other',
  ];

  tabs: GlassTabItem[] = [
    { id: 'record', label: 'Record Collection' },
    { id: 'tracker', label: 'Weekly Tracker & Absences' },
  ];

  ngOnInit() {
    this.loadCustomers();
  }

  async loadCustomers() {
    try {
      const [custRes, settingsRes] = await Promise.all([
        this._supabaseService.client
          .from('customers')
          .select('*, villages(name)')
          .eq('status', 'active')
          .order('name', { ascending: true }),
        this._supabaseService.client
          .from('settings')
          .select('key, value')
          .in('key', ['allow_partial_payments', 'payment_allocation_direction']),
      ]);

      if (custRes.error) throw custRes.error;
      if (!settingsRes.error && Array.isArray(settingsRes.data)) {
        for (const s of settingsRes.data as Array<{ key: string; value: string }>) {
          if (s.key === 'allow_partial_payments') {
            this.allowPartialPayments.set(s.value !== 'false');
          } else if (s.key === 'payment_allocation_direction') {
            this.allocationDirection.set(s.value === 'lifo' ? 'lifo' : 'fifo');
          }
        }
      }

      const list = custRes.data as Customer[];
      this.customers.set(list);
      this.customersLoaded.set(true);
      await this.idb.put('cache', { key: 'customers:active', value: list, ts: Date.now() });

      const qVid = this._route.snapshot.queryParamMap.get('villageId');
      if (qVid) {
        this.selectedVillage.set(qVid);
      }

      const qCid = this._route.snapshot.queryParamMap.get('customerId') || this.selectedCustomer();
      if (qCid) {
        const match = list.find((c) => c.id === qCid);
        if (match) {
          this.selectedCustomer.set(match.id);
          await this.refreshSelectedScheduleState(match);
        }
      }
    } catch (err) {
      const cached = await this.idb.get<{ key: string; value: Customer[] }>(
        'cache',
        'customers:active',
      );
      if (cached?.value?.length) {
        this.customers.set(cached.value);
        this.customersLoaded.set(true);
        this.error.set('Showing cached customers (offline).');
      } else {
        this.error.set(extractErrorMessage(err, 'Failed to load customers'));
      }
    } finally {
      this.loading.set(false);
    }
  }

  private async refreshSelectedScheduleState(customer: Customer) {
    this.loadingSchedules.set(true);
    try {
      const summary = await this._collectionService.getCustomerScheduleStatuses(
        customer.id,
        this.allocationDirection(),
      );
      this.scheduleSummary.set(summary);

      if (summary && summary.totalWeeks > 0) {
        if (summary.isCompleted) {
          this.amountInRupees.set(0);
        } else {
          this.amountInRupees.set(Math.round((summary.nextUnpaidWeek?.remainingPaise ?? 0) / 100));
        }
      } else if ((customer.total_due || 0) > 0 && (customer.outstanding_balance || 0) <= 0) {
        this.amountInRupees.set(0);
      } else {
        this.amountInRupees.set(Math.round(customer.weekly_due_amount / 100));
      }
    } catch {
      this.scheduleSummary.set(null);
      if ((customer.total_due || 0) > 0 && (customer.outstanding_balance || 0) <= 0) {
        this.amountInRupees.set(0);
      } else {
        this.amountInRupees.set(Math.round(customer.weekly_due_amount / 100));
      }
    } finally {
      this.loadingSchedules.set(false);
    }
  }

  onVillageChange(event: Event) {
    const target = event.target as HTMLSelectElement;
    const villageId = target.value;
    this.selectedVillage.set(villageId);
    this.error.set(null);
    this.success.set(null);

    const currentCid = this.selectedCustomer();
    if (currentCid && !this.filteredCustomers().some((c) => c.id === currentCid)) {
      this.selectedCustomer.set('');
      this.scheduleSummary.set(null);
      this.amountInRupees.set(0);
      this.reference.set('');
      this.notes.set('');
    }
  }

  async onCustomerSelect(event: Event) {
    const target = event.target as HTMLSelectElement;
    const cid = target.value;
    this.selectedCustomer.set(cid);
    this.reference.set('');
    this.notes.set('');
    this.error.set(null);
    this.success.set(null);

    const match = this.customers().find((c) => c.id === cid);
    if (match) {
      await this.refreshSelectedScheduleState(match);
    } else {
      this.scheduleSummary.set(null);
      this.amountInRupees.set(0);
    }
  }

  setAmount(amt: number) {
    if (this.isLoanCompleted()) return;
    this.amountInRupees.set(amt);
  }

  async collectPayment() {
    if (this.isLoanCompleted()) {
      this.error.set(
        'Loan completed — all weekly installments are already settled. Further collections are blocked.',
      );
      return;
    }

    const validationErr = this.amountValidationError();
    if (validationErr) {
      this.error.set(validationErr);
      return;
    }

    if (!this.selectedCustomer() || this.amountInRupees() <= 0) {
      this.error.set('Please select a customer and enter a valid collection amount.');
      return;
    }

    this.error.set(null);
    this.loading.set(true);

    try {
      const customerId = this.selectedCustomer();
      const amountPaise = Math.round(this.amountInRupees() * 100);
      const customer = this.selectedCustomerObj();

      if (!this.offlineStatus.isOnline()) {
        await this.outbox.enqueue({
          customerId,
          customerName: customer?.name,
          amountPaise,
          method: this.selectedMethod(),
          reference: this.reference() || null,
          notes: this.notes() || null,
        });
        const collectedRupees = this.amountInRupees();
        this.amountInRupees.set(0);
        this.reference.set('');
        this.notes.set('');
        this.success.set(
          `Saved offline: ₹${collectedRupees.toFixed(2)} queued for sync when connection returns.`,
        );
        setTimeout(() => this.success.set(null), 5000);
        return;
      }

      if (customer && (customer.total_due || 0) === 0 && !this.hasActiveSchedules()) {
        await this._collectionService.generateSchedulesForCustomer(
          customerId,
          customer.total_weeks || 12,
        );
      }

      const res = await this._collectionService.recordWeeklyPayment(
        customerId,
        amountPaise,
        this.selectedMethod(),
        this.reference() || '',
        this.notes() || '',
      );

      if (!res.success) {
        throw new Error(res.error || 'Failed to record payment');
      }

      const collectedRupees = this.amountInRupees();
      this.reference.set('');
      this.notes.set('');

      this.success.set(`Successfully recorded collection of ₹${collectedRupees.toFixed(2)}.`);
      await this.loadCustomers();

      setTimeout(() => this.success.set(null), 4000);
    } catch (err) {
      this.error.set(extractErrorMessage(err, 'Failed to record payment'));
    } finally {
      this.loading.set(false);
    }
  }

  formatCurrency(paise: number | bigint): string {
    return formatPaiseToINR(paise || 0);
  }

  getInitials(name?: string): string {
    if (!name) return 'C';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
}
