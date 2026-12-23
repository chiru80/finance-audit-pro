import {android} from '../operations/devices';
import { I18nService } from '../shared/i18n.service';
import type { OnInit } from '@angular/core';
import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { I18nPipe } from '../shared/i18n.pipe';
import { ActivatedRoute } from '@angular/router';
import { SupabaseService } from '../supabase.service';
import { AuthService } from '../auth/auth.service';
import type { Customer } from '../customers/customer.types';
import { CollectionService } from '../collection.service';
import { formatPaiseToINR } from '../utils/currency.utils';
import { extractErrorMessage } from '../utils/error.utils';
import { downloadCsv } from '../utils/csv.utils';
import { GlassCardComponent } from '../design-system/components/glass-card.component';
import { GlassButtonComponent } from '../design-system/components/glass-button.component';
import { GlassBadgeComponent } from '../design-system/components/glass-badge.component';
import { GlassInputDirective } from '../design-system/components/glass-input.directive';

export interface LedgerPayment {
  id: string;
  original_payment_id?: string;
  payment_date: string;
  payment_method: string;
  amount: number;
  customer_name?: string;
  customer_id?: string;
  reversed?: boolean;
  reference?: string;
  notes?: string;
  allocations?: Array<{ schedule_id: string; amount: number; week_start_date?: string }>;
}

@Component({
  selector: 'app-ledger',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    DatePipe,
    I18nPipe,
    GlassCardComponent,
    GlassButtonComponent,
    GlassBadgeComponent,
    GlassInputDirective,
  ],
  templateUrl: './ledger.component.html',
  styleUrl: './ledger.component.css',
})
export class LedgerComponent implements OnInit {
  private readonly _supabaseService = inject(SupabaseService);
  private readonly _authService = inject(AuthService);
  private readonly _collectionService = inject(CollectionService);
  private readonly _route = inject(ActivatedRoute);

  loading = signal(true);
  error = signal<string | null>(null);
  customers = signal<Customer[]>([]);
  selectedCustomer = signal<Customer | null>(null);
  payments = signal<LedgerPayment[]>([]);
  searchQuery = signal<string>('');
  customerSearch = signal<string>('');
  reversingPaymentId = signal<string | null>(null);
  reversingBusy = signal(false);
  reversalReason = '';

  filteredCustomers = computed(() => {
    const list = this.customers();
    const q = this.customerSearch().toLowerCase().trim();
    if (!q) return list;
    return list.filter(
      (c) => c.name.toLowerCase().includes(q) || (c.phone || '').toLowerCase().includes(q),
    );
  });

  filteredPayments = computed(() => {
    if (!this.searchQuery()) return this.payments();
    const q = this.searchQuery().toLowerCase().trim();
    return this.payments().filter(
      (p) =>
        (p.customer_name || '').toLowerCase().includes(q) ||
        (p.id || '').toString().toLowerCase().includes(q) ||
        (p.payment_method || '').toLowerCase().includes(q) ||
        (p.reference || '').toLowerCase().includes(q),
    );
  });

  totalCustomerPayments = computed(() => {
    return this.payments()
      .filter((p) => !p.reversed)
      .reduce((sum, p) => sum + (p.amount || 0), 0);
  });

  ngOnInit() {
    this.loadCustomers();
  }

  async loadCustomers() {
    this.loading.set(true);
    try {
      const { data, error } = await this._supabaseService.client
        .from('customers')
        .select('*')
        .eq('status', 'active')
        .order('name', { ascending: true });

      if (error) throw error;
      const list = data as Customer[];
      this.customers.set(list);

      // Check query param for customerId
      const qCid = this._route.snapshot.queryParamMap.get('customerId');
      if (qCid) {
        const found = list.find((c) => c.id === qCid);
        if (found) {
          this.selectCustomer(found);
        }
      }
    } catch (err) {
      this.error.set(extractErrorMessage(err, 'Failed to load customers'));
    } finally {
      this.loading.set(false);
    }
  }

  async selectCustomer(customer: Customer) {
    this.reversingPaymentId.set(null);
    this.reversalReason = '';
    this.payments.set([]);
    this.selectedCustomer.set(customer);
    await this.loadPayments(customer.id);
  }

  private async loadPayments(customerId: string) {
    try {
      const history = await this._collectionService.getPaymentHistory(customerId);
      if (this.selectedCustomer()?.id !== customerId) return;
      this.payments.set(
        history.map(({ payment_allocations, ...payment }) => ({
          ...payment,
          customer_name: this.selectedCustomer()?.name,
          allocations: payment_allocations.map((a) => ({
            schedule_id: a.schedule_id,
            amount: a.amount,
            week_start_date: a.weekly_schedules?.week_start_date,
          })),
        })),
      );
    } catch (err) {
      this.error.set(extractErrorMessage(err, 'Failed to load payments'));
    }
  }

  exportCustomerLedgerCSV() {
    const cust = this.selectedCustomer();
    const payments = this.filteredPayments();
    if (!cust || !payments.length) return;

    const headers = [
      'Transaction ID',
      'Date',
      'Method',
      'Amount (INR)',
      'Weeks Covered',
      'Reference / Note',
    ];
    const rows = payments.map((p) => [
      p.id,
      p.payment_date,
      p.payment_method,
      (p.amount / 100).toFixed(2),
      this.getAllocationCount(p),
      p.reference || p.notes || '',
    ]);

    downloadCsv(`${cust.name.replace(/\s+/g, '_')}_ledger.csv`, [headers, ...rows]);
  }

  printLedger() {
    window.print();
  }

  formatCurrency(amount: number | bigint): string {
    return formatPaiseToINR(amount || 0);
  }

  readonly lang = inject(I18nService);
  downloading = signal(false);
  android=android;async receipt(payment: LedgerPayment,print=false) {
    const customer = this.selectedCustomer();
    if (!customer || payment.reversed || this.downloading()) return;
    this.downloading.set(true);
    this.error.set(null);
    try {
      const { data, error } = await this._supabaseService.client
        .from('payment_history')
        .select('original_payment_id,amount,payment_method,payment_date,reference')
        .eq('id', payment.id)
        .eq('customer_id', customer.id)
        .eq('reversed', false)
        .single();
      if (error || !data)
        throw new Error('Cannot verify this payment. Refresh the ledger and try again.');
      const { downloadReceipt } = await import('./receipt');
      await downloadReceipt(data,customer.name,this.lang.language()==='te',print);
    } catch (e) {
      this.error.set(extractErrorMessage(e, 'Receipt unavailable'));
    } finally {
      this.downloading.set(false);
    }
  }
  startReverse(payment: LedgerPayment) {
    this.error.set(null);
    this.reversingPaymentId.set(payment.original_payment_id || payment.id);
    this.reversalReason = '';
  }

  cancelReverse() {
    this.reversingPaymentId.set(null);
    this.reversalReason = '';
  }

  async confirmReverse(payment: LedgerPayment) {
    const reason = this.reversalReason.trim();
    if (!reason || this.reversingBusy()) return;
    await this.reversePayment(payment.original_payment_id || payment.id, reason);
  }

  async reversePayment(paymentId: string, providedReason?: string) {
    const reason = (
      providedReason ??
      window.prompt('Reason for reversing this payment:') ??
      ''
    ).trim();
    if (!reason) return;
    this.reversingBusy.set(true);
    this.error.set(null);
    try {
      const res = await this._collectionService.reversePayment(paymentId, reason);
      if (!res.success) throw new Error(res.error || 'Reversal failed');
      this.cancelReverse();
      const current = this.selectedCustomer();
      await this.loadCustomers();
      if (current) {
        const refreshed = this.customers().find((c) => c.id === current.id) || current;
        this.selectedCustomer.set(refreshed);
        await this.loadPayments(current.id);
      }
    } catch (err) {
      this.error.set(extractErrorMessage(err, 'Failed to reverse payment'));
    } finally {
      this.reversingBusy.set(false);
    }
  }

  getAllocationCount(payment: LedgerPayment): number {
    return (payment.allocations || []).length;
  }

  clearSelection() {
    this.selectedCustomer.set(null);
    this.payments.set([]);
  }
}
