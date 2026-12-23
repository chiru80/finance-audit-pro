import { reportPages } from '../../../supabase/functions/_shared/report-pages';
import { localDate } from '../utils/payment-request';
import type { OnInit } from '@angular/core';
import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { I18nPipe } from '../shared/i18n.pipe';
import { SupabaseService } from '../supabase.service';
import { AuthService } from '../auth/auth.service';
import { GlassCardComponent } from '../design-system/components/glass-card.component';
import { GlassButtonComponent } from '../design-system/components/glass-button.component';
import { GlassBadgeComponent } from '../design-system/components/glass-badge.component';
import { GlassInputDirective } from '../design-system/components/glass-input.directive';
import type { GlassDropdownItem } from '../design-system/components/glass-dropdown.component';
import { GlassDropdownComponent } from '../design-system/components/glass-dropdown.component';
import { formatPaiseToINR } from '../utils/currency.utils';
import { extractEdgeFunctionError, extractErrorMessage } from '../utils/error.utils';
import { downloadCsv } from '../utils/csv.utils';

@Component({
  selector: 'app-reports',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    I18nPipe,
    GlassCardComponent,
    GlassButtonComponent,
    GlassBadgeComponent,
    GlassInputDirective,
    GlassDropdownComponent,
  ],
  templateUrl: './reports.component.html',
  styleUrl: './reports.component.css',
})
export class ReportsComponent implements OnInit {
  private readonly _supabaseService = inject(SupabaseService);
  private readonly _authService = inject(AuthService);

  loading = signal(true);
  error = signal<string | null>(null);

  startDate = signal<string>('');
  endDate = signal<string>('');
  activePreset = signal<'7d' | '30d' | 'this_month' | 'all'>('30d');

  summary = signal<{
    totalCustomers: number;
    totalOutstanding: number;
    totalDue: number;
    totalPaid: number;
    thisWeekCollectible: number;
    overdue: number;
    overdueCustomers: number;
  } | null>(null);

  recentPayments = signal<
    {
      id: string;
      payment_date: string;
      amount: number;
      customers?: { name: string };
      payment_method: string;
      reference?: string;
      notes?: string;
      reversed?: boolean;
    }[]
  >([]);
  customerBalances = signal<
    {
      id: string;
      name: string;
      phone?: string;
      outstanding_balance: number;
      total_paid: number;
      status: string;
    }[]
  >([]);

  // WhatsApp send state
  whatsappLoading = signal<Record<string, boolean>>({});
  whatsappError = signal<string | null>(null);
  whatsappNotice = signal<string | null>(null);
  whatsappSuccess = signal<string | null>(null);
  recipientPhone = signal<string>('');
  selectedReportType = signal<'payments' | 'balances' | 'summary' | null>(null);
  whatsappDraftText = signal<string | null>(null);
  whatsappDirectUrl = signal<string | null>(null);
  whatsappCopied = signal<boolean>(false);

  // Dropdown items for report type
  reportTypeItems: GlassDropdownItem[] = [
    { label: 'Payments Report', value: 'payments' },
    { label: 'Balances Report', value: 'balances' },
    { label: 'Summary Report', value: 'summary' },
  ];

  ngOnInit() {
    this.setDatePreset('30d');
  }

  setDatePreset(preset: '7d' | '30d' | 'this_month' | 'all') {
    this.activePreset.set(preset);
    const end = new Date();
    const start = new Date();

    if (preset === '7d') {
      start.setDate(end.getDate() - 7);
      this.startDate.set(start.toISOString().split('T')[0]);
      this.endDate.set(end.toISOString().split('T')[0]);
    } else if (preset === '30d') {
      start.setDate(end.getDate() - 30);
      this.startDate.set(start.toISOString().split('T')[0]);
      this.endDate.set(end.toISOString().split('T')[0]);
    } else if (preset === 'this_month') {
      start.setDate(1);
      this.startDate.set(start.toISOString().split('T')[0]);
      this.endDate.set(end.toISOString().split('T')[0]);
    } else if (preset === 'all') {
      this.startDate.set('');
      this.endDate.set('');
    }

    this.loadReports();
  }

  async loadReports() {
    this.loading.set(true);
    this.error.set(null);

    try {
      const customers = await reportPages(
        this._supabaseService.client
          .from('customers')
          .select('id,name,phone,outstanding_balance,total_due,total_paid,status', {
            count: 'exact',
          })
          .order('outstanding_balance', { ascending: false })
          .order('id'),
      );
      const summaryData = {
        totalCustomers: customers.length,
        totalOutstanding: customers.reduce((sum, c) => sum + (c.outstanding_balance || 0), 0),
        totalDue: customers.reduce((sum, c) => sum + (c.total_due || 0), 0),
        totalPaid: customers.reduce((sum, c) => sum + (c.total_paid || 0), 0),
      };
      const { data: totals, error: totalsError } = await this._supabaseService.client.rpc(
        'collection_totals',
        { p_today: localDate() },
      );
      if (totalsError || !totals?.[0])
        throw new Error(totalsError?.message || 'Unable to load overdue installments');
      this.summary.set({
        ...summaryData,
        thisWeekCollectible: Number(totals[0].week_remaining),
        overdue: Number(totals[0].overdue),
        overdueCustomers: Number(totals[0].overdue_customers),
      });

      let paymentsQuery = this._supabaseService.client
        .from('payment_history')
        .select('*, customers(name)', { count: 'exact' })
        .eq('reversed', false)
        .order('payment_date', { ascending: false })
        .order('id');

      if (this.startDate()) {
        paymentsQuery = paymentsQuery.gte('payment_date', this.startDate());
      }
      if (this.endDate()) {
        paymentsQuery = paymentsQuery.lte('payment_date', this.endDate());
      }

      const payments = await reportPages(paymentsQuery);
      this.recentPayments.set(payments);
      this.customerBalances.set(customers);
    } catch (err) {
      this.error.set(extractErrorMessage(err, 'Failed to load reports'));
    } finally {
      this.loading.set(false);
    }
  }

  exportBalancesCSV() {
    const balances = this.customerBalances();
    if (!balances.length) return;

    const headers = [
      'Customer Name',
      'Phone',
      'Outstanding Balance (INR)',
      'Total Paid (INR)',
      'Status',
    ];
    const rows = balances.map((c) => [
      c.name,
      c.phone || '',
      (c.outstanding_balance || 0) / 100,
      (c.total_paid || 0) / 100,
      c.status,
    ]);

    downloadCsv('customer_balances_report.csv', [headers, ...rows]);
  }

  exportPaymentsCSV() {
    const payments = this.recentPayments();
    if (!payments.length) return;

    const headers = ['Payment ID', 'Date', 'Customer', 'Amount (INR)', 'Method', 'Reference'];
    const rows = payments.map((p) => [
      p.id,
      p.payment_date,
      p.customers?.name || 'N/A',
      ((p.amount || 0) / 100).toFixed(2),
      p.payment_method,
      p.reference || '',
    ]);

    downloadCsv('payments_report.csv', [headers, ...rows]);
  }

  formatCurrency(amount: number | bigint) {
    return formatPaiseToINR(amount || 0);
  }

  formatDate(date: string) {
    if (!date) return '';
    return new Date(date).toLocaleDateString('en-IN', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }

  private formatDisplayDate(isoDate?: string, withYear = true): string {
    if (!isoDate) return '—';
    const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return isoDate;
    return d.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      ...(withYear ? { year: 'numeric' } : {}),
      timeZone: 'UTC',
    });
  }

  private capitalizeWord(val?: string): string {
    if (!val) return 'Other';
    return val.charAt(0).toUpperCase() + val.slice(1).toLowerCase();
  }

  buildWhatsAppReportText(reportType: 'payments' | 'balances' | 'summary'): string {
    const s = this.summary();
    const payments = this.recentPayments();
    const balances = this.customerBalances();

    const statementTitle =
      reportType === 'payments'
        ? 'PAYMENTS AUDIT STATEMENT'
        : reportType === 'balances'
          ? 'BALANCES & RISK STATEMENT'
          : 'EXECUTIVE PORTFOLIO STATEMENT';

    const periodLabel =
      this.startDate() || this.endDate()
        ? `${this.startDate() ? this.formatDisplayDate(this.startDate()) : 'Inception'} to ${this.endDate() ? this.formatDisplayDate(this.endDate()) : 'Today'}`
        : 'All Time';

    const issuedLabel = new Date().toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    const lines: string[] = [
      '*FINANCE AUDIT PRO*',
      '_Financial Operations · Verified Statement_',
      '━━━━━━━━━━━━━━━━━━━',
      '',
      `*${statementTitle}*`,
      `Period: ${periodLabel}`,
      `Issued: ${issuedLabel}`,
    ];

    const periodTotalPaise = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const methodTotals = new Map<string, number>();
    const borrowerTotals = new Map<string, { amount: number; count: number }>();

    for (const p of payments) {
      const amt = Number(p.amount) || 0;
      const method = this.capitalizeWord(p.payment_method);
      methodTotals.set(method, (methodTotals.get(method) ?? 0) + amt);

      const name = p.customers?.name || 'Borrower';
      const prev = borrowerTotals.get(name) ?? { amount: 0, count: 0 };
      prev.amount += amt;
      prev.count += 1;
      borrowerTotals.set(name, prev);
    }

    const channelMix = [...methodTotals.entries()]
      .map(([m, amt]) => `${m} ${this.formatCurrency(amt)}`)
      .join(' · ');

    lines.push('', '*EXECUTIVE SUMMARY*');
    if (reportType === 'payments') {
      lines.push(
        `• Total Collected: *${this.formatCurrency(periodTotalPaise)}*`,
        `• Verified Entries: ${payments.length} transaction(s)`,
      );
      if (channelMix) {
        lines.push(`• Channel Mix: ${channelMix}`);
      }
      if (s) {
        lines.push(`• Portfolio Outstanding: ${this.formatCurrency(s.totalOutstanding)}`);
      }
    } else if (s) {
      const efficiencyPct =
        s.totalDue > 0 ? Math.min(100, Math.round((s.totalPaid / s.totalDue) * 100)) : 0;
      lines.push(
        `• Active Borrowers: ${s.totalCustomers}`,
        `• Overdue: ${this.formatCurrency(s.overdue)} (${s.overdueCustomers} customers)`,
        `• Total Recovered: *${this.formatCurrency(s.totalPaid)}*`,
        `• Outstanding Balance: *${this.formatCurrency(s.totalOutstanding)}*`,
        `• Collection Efficiency: ${efficiencyPct}%`,
      );
      if (reportType === 'summary' && payments.length > 0) {
        lines.push(
          `• Period Collections: ${this.formatCurrency(periodTotalPaise)} (${payments.length} entries)`,
        );
      }
    }

    if ((reportType === 'payments' || reportType === 'summary') && borrowerTotals.size > 0) {
      lines.push('', '*BORROWER SUMMARY*');
      for (const [name, info] of [...borrowerTotals.entries()].slice(0, 8)) {
        lines.push(
          `• *${name}* — *${this.formatCurrency(info.amount)}* _(${info.count} ${info.count === 1 ? 'entry' : 'entries'})_`,
        );
      }
    }

    if (reportType === 'balances' || reportType === 'summary') {
      lines.push('', '*BORROWER STANDING*');
      if (balances.length === 0) {
        lines.push('• No borrower balance records available');
      } else {
        for (const c of balances.slice(0, 8)) {
          const due = Number(c.outstanding_balance) || 0;
          const paid = Number(c.total_paid) || 0;
          const statusTag = due === 0 && paid > 0 ? 'Completed' : `${this.formatCurrency(due)} due`;
          lines.push(`• *${c.name}* — ${statusTag} _(Paid: ${this.formatCurrency(paid)})_`);
        }
      }
    }

    if (reportType === 'payments' || reportType === 'summary') {
      lines.push('', `*RECENT LEDGER ENTRIES (${payments.length})*`);
      if (payments.length === 0) {
        lines.push('• No verified transactions in selected period');
      } else {
        const visible = payments.slice(0, 6);
        for (const p of visible) {
          const dt = this.formatDisplayDate(p.payment_date, false);
          const name = p.customers?.name || 'Borrower';
          const method = this.capitalizeWord(p.payment_method);
          const ref = p.reference ? ` · Ref ${p.reference}` : '';
          lines.push(
            `• ${dt} · *${name}* — ${this.formatCurrency(p.amount || 0)} _(${method}${ref})_`,
          );
        }
        if (payments.length > visible.length) {
          lines.push(`• _… +${payments.length - visible.length} earlier verified entries_`);
        }
      }
    }

    lines.push(
      '',
      '┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄',
      '_Ledger Reconciled · Finance Audit Pro_',
      'https://weeklyfinance.online',
    );
    return lines.join('\n');
  }

  isAnyWhatsappLoading(): boolean {
    return Object.values(this.whatsappLoading()).some(Boolean);
  }

  async copyWhatsAppDraft() {
    const text = this.whatsappDraftText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      this.whatsappCopied.set(true);
      setTimeout(() => this.whatsappCopied.set(false), 2500);
    } catch {
      this.whatsappCopied.set(false);
    }
  }

  async sendToWhatsApp(reportType: 'payments' | 'balances' | 'summary') {
    this.selectedReportType.set(reportType);
    this.whatsappDraftText.set(null);
    this.whatsappDirectUrl.set(null);
    this.whatsappCopied.set(false);

    const phone = this.recipientPhone().trim();
    if (!phone || !/^\+\d{8,15}$/.test(phone)) {
      this.whatsappError.set(
        'Please enter a valid phone number in E.164 format (e.g., +919876543210)',
      );
      this.whatsappNotice.set(null);
      this.whatsappSuccess.set(null);
      return;
    }

    this.whatsappLoading.update((prev) => ({ ...prev, [reportType]: true }));
    this.whatsappError.set(null);
    this.whatsappNotice.set(null);
    this.whatsappSuccess.set(null);

    try {
      const { data, error } = await this._supabaseService.functions.invoke('whatsapp-send-report', {
        body: {
          reportType,
          recipientPhone: phone,
          startDate: this.startDate() || undefined,
          endDate: this.endDate() || undefined,
        },
      });

      if (error) throw error;

      this.whatsappSuccess.set(
        `${reportType.charAt(0).toUpperCase() + reportType.slice(1)} report sent successfully! Message ID: ${data?.messageId || 'unknown'}`,
      );
    } catch (err) {
      const msg = await extractEdgeFunctionError(err, 'Failed to send report');
      const draft = this.buildWhatsAppReportText(reportType);
      const digits = phone.replace(/\D/g, '');
      this.whatsappDraftText.set(draft);
      this.whatsappDirectUrl.set(`https://wa.me/${digits}?text=${encodeURIComponent(draft)}`);

      if (
        msg.includes('401') ||
        msg.includes('Invalid API key') ||
        msg.includes('Invalid OpenWA')
      ) {
        this.whatsappError.set('Invalid WhatsApp API key. Check Settings → WhatsApp Gateway.');
      } else if (
        msg.includes('409') ||
        msg.includes('session not ready') ||
        msg.includes('not linked') ||
        msg.includes('unlinked')
      ) {
        this.whatsappError.set('WhatsApp session not linked. Scan QR in OpenWA dashboard.');
      } else if (msg.includes('404') || msg.includes('session not found')) {
        this.whatsappError.set('Session not found. Check session name in Settings.');
      } else if (msg.includes('429') || msg.includes('rate limit')) {
        this.whatsappError.set('Rate limited. Try again shortly.');
      } else if (msg.includes('not configured') || msg.includes('URL and API key are required')) {
        this.whatsappNotice.set(
          'Executive statement formatted for WhatsApp. Send directly via WhatsApp Web / App below, or connect OpenWA in Settings for automated delivery.',
        );
      } else {
        this.whatsappError.set(msg);
      }
    } finally {
      this.whatsappLoading.update((prev) => ({ ...prev, [reportType]: false }));
    }
  }
}
