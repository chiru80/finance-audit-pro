import { Component, computed, inject, input, output, signal } from '@angular/core';
import type { OnInit } from '@angular/core';
import { SupabaseService } from '../supabase.service';
import { I18nService } from '../shared/i18n.service';
import { formatPaiseToINR } from '../utils/currency.utils';
import { extractErrorMessage } from '../utils/error.utils';
import { localDate } from '../utils/payment-request';
import { reportPages } from '../../../supabase/functions/_shared/report-pages';

interface DailyRow {
  customer_id: string;
  village_id: string | null;
  name: string;
  today: string;
  due: number;
  overdue: number;
  covered: number;
  collected: number;
}
export function totals(rows: DailyRow[]) {
  const due = rows.reduce((sum, r) => sum + r.due, 0);
  const covered = rows.reduce((sum, r) => sum + r.covered, 0);
  const collected = rows.reduce((sum, r) => sum + r.collected, 0);
  return {
    due,
    covered,
    collected,
    target: due + covered,
    percent: due + covered ? Math.floor((covered * 100) / (due + covered)) : 0,
  };
}

@Component({
  selector: 'app-daily-collections',
  standalone: true,
  template: ` <section class="rounded-xl border border-[var(--glass-border-subtle)] p-4 space-y-3">
    <div class="flex justify-between items-center gap-2">
      <strong>{{ te() ? 'నేటి లక్ష్యం' : 'Today’s target' }}</strong>
      <button
        type="button"
        class="text-sm underline min-h-11"
        [disabled]="busy()"
        (click)="reload()"
      >
        {{ te() ? 'తాజా వివరాలు' : 'Refresh' }}
      </button>
    </div>
    @if (error()) {
      <p role="alert" class="text-sm text-[var(--color-danger-text)]">{{ error() }}</p>
    }
    @if (rows() !== null) {
      <div class="flex flex-wrap gap-2 justify-between text-sm">
        <span>{{ money(summary().covered) }} / {{ money(summary().target) }}</span>
        <span>{{ summary().percent }}%</span>
      </div>
      <progress
        class="w-full h-2 accent-emerald-600"
        [attr.aria-label]="te() ? 'పురోగతి' : 'Target progress'"
        [value]="summary().percent"
        max="100"
      ></progress>
      <p class="text-xs text-[var(--text-secondary)]">
        {{ te() ? 'బకాయి' : 'Due through today' }} {{ money(summary().due) }} ·
        {{ te() ? 'అడ్వాన్స్‌తో సహా వసూళ్లు' : 'Received including advances' }}
        {{ money(summary().collected) }}
      </p>
      <details>
        <summary class="py-3 cursor-pointer font-semibold text-sm">
          {{ te() ? 'వసూలు చేయాల్సిన ఖాతాలు' : 'Accounts due' }} ({{ accounts().length }})
        </summary>
        <div class="max-h-80 overflow-auto">
          @for (r of accounts(); track r.customer_id) {
            <div
              class="flex items-center justify-between gap-2 border-t border-[var(--glass-border-subtle)] py-2"
            >
              <button
                type="button"
                class="text-left min-h-11 break-words min-w-0"
                [disabled]="busy() || disabled()"
                (click)="choose.emit(r.customer_id)"
              >
                {{ r.name }} · {{r.customer_id.slice(0,8)}}
                <span class="block text-xs"
                  >{{ money(r.due) }}
                  @if (r.overdue) {
                    · {{ te() ? 'గడువు దాటింది' : 'Overdue' }} {{ money(r.overdue) }}
                  }
                </span>
              </button>
              @if (fifo()) {
                <button
                  type="button"
                  class="min-h-11 px-3 text-sm font-semibold rounded-lg bg-[var(--color-success-tint)] text-[var(--color-success-text)] shrink-0"
                  [disabled]="busy() || disabled() || !online()"
                  (click)="post(r)"
                >
                  {{ te() ? 'నగదు నమోదు' : 'Record cash' }} {{ money(r.due) }}
                </button>
              }
            </div>
          }
        </div>
      </details>
    }
  </section>`,
})
export class DailyCollectionsComponent implements OnInit {
  private db = inject(SupabaseService).client;
  private lang = inject(I18nService);
  te = computed(() => this.lang.language() === 'te');
  village = input.required<string>();
  fifo = input.required<boolean>();
  disabled = input.required<boolean>();
  online = input.required<boolean>();
  choose = output<string>();
  posted = output<string>();
  pending = output<boolean>();
  rows = signal<DailyRow[] | null>(null);
  busy = signal(false);
  error = signal('');
  money = formatPaiseToINR;
  filtered = computed(() =>
    (this.rows() || []).filter(
      (r) => this.village() === 'all' || (r.village_id ?? 'unassigned') === this.village(),
    ),
  );
  accounts = computed(() =>
    this.filtered()
      .filter((r) => r.due > 0)
      .sort((a, b) => b.overdue - a.overdue || a.name.localeCompare(b.name)),
  );
  summary = computed(() => totals(this.filtered()));
  private keys = new Map<string, string>();
  ngOnInit() {
    void this.reload();
  }
  async reload() {
    if (this.busy()) return;
    this.error.set('');
    this.busy.set(true);
    try {
      this.rows.set(
        await reportPages(
          this.db.from('daily_collections').select('*', { count: 'exact' }).order('customer_id'),
        ),
      );
    } catch {
      this.rows.set(null);
      this.error.set(
        this.te() ? 'నేటి వివరాలు అందుబాటులో లేవు' : 'Daily figures unavailable. Refresh when online.',
      );
    } finally {
      this.busy.set(false);
    }
  }
  async post(row: DailyRow) {
    if (this.busy() || this.disabled() || !this.online() || !this.fifo()) return;
    if (row.today !== localDate()) {
      await this.reload();
      return;
    }
    this.busy.set(true);
    this.pending.emit(true);
    this.error.set('');
    const sig = [row.customer_id, row.today, row.due].join('/');
    const key = this.keys.get(sig) ?? crypto.randomUUID();
    this.keys.set(sig, key);
    try {
      const { data, error } = await this.db.rpc('collect_due_cash', {
        p_customer: row.customer_id,
        p_due: row.due,
        p_day: row.today,
        p_key: key,
      });
      if (error) throw error;
      const res = data?.[0];
      if (!res?.success || !res.payment_id)
        throw new Error(res?.error_message || 'No payment confirmation');
      this.keys.delete(sig);
      this.rows.set(null);
      this.busy.set(false);
      this.posted.emit(row.name + ' · ' + this.money(row.due));
    } catch (e) {
      this.error.set(extractErrorMessage(e, 'Unable to record cash'));
    } finally {
      this.busy.set(false);
      this.pending.emit(false);
    }
  }
}
