import { Component, computed, inject, signal, type OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SupabaseService } from '../supabase.service';
import { AuthService } from '../auth/auth.service';
import { I18nService } from '../shared/i18n.service';
import { extractErrorMessage } from '../utils/error.utils';
import { reportPages } from '../../../supabase/functions/_shared/report-pages';

interface Recipient {
  id: string;
  name: string;
  phone: string | null;
}
interface Preference {
  customer_id: string | null;
  phone: string;
  kind: string;
  language: string;
}
interface Attempt {
  event_key: string;
  kind: string;
  recipient_suffix: string;
  created_at: string;
  status: string;
}

@Component({
  selector: 'app-message-preferences',
  standalone: true,
  imports: [FormsModule],
  template: ` <section class="p-5 rounded-xl border border-[var(--glass-border-subtle)] space-y-4">
    <h2 class="text-lg font-bold">{{ te() ? 'WhatsApp ఆటోమేషన్' : 'WhatsApp automation' }}</h2>
    <p class="text-sm">
      {{
        te()
          ? 'అనుమతి ఇచ్చిన నంబర్లను మాత్రమే చేర్చండి. సర్వర్ షెడ్యూల్ అవసరం.'
          : 'Only add numbers with consent. Messages require the scheduled server worker.'
      }}
    </p>
    <div class="grid gap-3 sm:grid-cols-2">
      <label
        >{{ te() ? 'ఖాతా' : 'Account' }}
        <select
          class="block w-full p-2 min-h-11 bg-[var(--glass-surface-base)]"
          [ngModel]="account()"
          (ngModelChange)="change($event)"
        >
          <option value="">{{ te() ? 'యజమాని' : 'Owner' }}</option>
          @for (c of customers(); track c.id) {
            <option [value]="c.id">{{ c.name }} · {{ c.phone || '—' }}</option>
          }
        </select></label
      >
      <label
        >WhatsApp
        <input
          type="tel"
          class="block w-full p-2 min-h-11 bg-[var(--glass-surface-base)]"
          [(ngModel)]="phone"
          placeholder="+91…"
          [readOnly]="!!account()"
          (ngModelChange)="consent = false"
      /></label>
      <label
        >{{ te() ? 'సందేశం' : 'Message' }}
        <select
          class="block w-full p-2 min-h-11 bg-[var(--glass-surface-base)]"
          [(ngModel)]="kind"
          (ngModelChange)="consent = false"
        >
          @for (k of options(); track k) {
            <option [value]="k">{{ label(k) }}</option>
          }
        </select></label
      >
      <label
        >{{ te() ? 'భాష' : 'Language' }}
        <select
          class="block w-full p-2 min-h-11 bg-[var(--glass-surface-base)]"
          [(ngModel)]="language"
        >
          <option value="en">English</option>
          <option value="te">తెలుగు</option>
        </select></label
      >
    </div>
    <label class="flex items-center gap-2"
      ><input type="checkbox" [(ngModel)]="consent" />{{
        te()
          ? 'ఈ నంబర్‌కు ఈ సందేశాలు పంపడానికి అనుమతి ఉంది'
          : 'I have permission to send these messages to this number.'
      }}</label
    >
    <button
      type="button"
      class="min-h-11 px-4 rounded-lg border disabled:opacity-50"
      [disabled]="busy() || !consent || !validPhone()"
      (click)="enable()"
    >
      {{ te() ? 'చేర్చండి' : 'Add subscription' }}
    </button>
    @if (error()) {
      <p role="alert" class="text-[var(--color-danger-text)]">{{ error() }}</p>
    }
    @for (p of subscriptions(); track p.kind + ':' + p.customer_id) {
      <div
        class="flex justify-between gap-2 items-center text-sm border-t border-[var(--glass-border-subtle)]"
      >
        <span>{{ label(p.kind) }} · {{ p.phone }} · {{ p.language }}</span>
        <button type="button" class="min-h-11 underline" [disabled]="busy()" (click)="remove(p)">
          {{ te() ? 'ఆపండి' : 'Disable' }}
        </button>
      </div>
    }
    <details>
      <summary class="cursor-pointer py-2">
        {{ te() ? 'ఇటీవలి సందేశాలు' : 'Recent send attempts' }}
      </summary>
      <button type="button" class="underline min-h-11" [disabled]="busy()" (click)="load()">
        {{ te() ? 'తాజా వివరాలు' : 'Refresh' }}
      </button>
      @for (a of attempts(); track a.event_key) {
        <p class="text-sm py-1">
          {{ date(a.created_at) }} · {{ label(a.kind) }} · …{{ a.recipient_suffix }} ·
          {{ a.status }}
        </p>
      } @empty {
        <p>{{ te() ? 'సందేశాలు లేవు' : 'No attempts yet' }}</p>
      }
    </details>
  </section>`,
})
export class MessagePreferencesComponent implements OnInit {
  private db = inject(SupabaseService).client;
  private auth = inject(AuthService);
  private lang = inject(I18nService);
  te = computed(() => this.lang.language() === 'te');
  customers = signal<Recipient[]>([]);
  subscriptions = signal<Preference[]>([]);
  attempts = signal<Attempt[]>([]);
  account = signal('');
  options = computed(() =>
    this.account() ? ['receipt', 'due', 'overdue', 'statement'] : ['summary'],
  );
  kind = 'summary';
  language = 'en';
  phone = '';
  consent = false;
  busy = signal(false);
  error = signal('');
  labels: Record<string, string[]> = {
    receipt: ['Payment confirmation', 'చెల్లింపు నిర్ధారణ'],
    due: ['Installment on due date', 'వాయిదా తేదీన గుర్తుచేయండి'],
    overdue: ['Monday overdue reminder', 'సోమవారం బకాయి గుర్తుచేయండి'],
    statement: ['Sunday balance statement', 'ఆదివారం ఖాతా వివరాలు'],
    summary: ['Daily summary at 8 pm IST', 'రోజూ రాత్రి 8 గంటలకు సారాంశం'],
  };
  label(k: string) {
    return this.labels[k]?.[this.te() ? 1 : 0] ?? k;
  }
  date(value: string) {
    return new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  }
  validPhone() {
    return /^\+?[1-9]\d{9,14}$/.test(this.phone);
  }
  change(id: string) {
    this.account.set(id);
    this.phone = this.customers().find((c) => c.id === id)?.phone ?? '';
    this.kind = this.options()[0];
    this.consent = false;
  }
  ngOnInit() {
    void this.load();
  }
  async load() {
    this.busy.set(true);
    this.error.set('');
    try {
      const [customers, prefs, list] = await Promise.all([
        reportPages(
          this.db
            .from('customers')
            .select('id,name,phone', { count: 'exact' })
            .eq('status', 'active')
            .order('name')
            .order('id'),
        ),
        reportPages(
          this.db
            .from('message_preferences')
            .select('customer_id,phone,kind,language', { count: 'exact' })
            .order('customer_id')
            .order('kind'),
        ),
        this.db
          .from('message_dispatches')
          .select('event_key,kind,recipient_suffix,status,created_at')
          .order('created_at', { ascending: false })
          .limit(20),
      ]);
      if (list.error) throw list.error;
      this.customers.set(customers);
      this.subscriptions.set(prefs);
      this.attempts.set(list.data);
    } catch (e) {
      this.error.set(extractErrorMessage(e, 'Unable to load automation settings'));
    } finally {
      this.busy.set(false);
    }
  }
  async enable() {
    if (this.busy() || !this.validPhone() || !this.consent) return;
    this.busy.set(true);
    const { error } = await this.db.from('message_preferences').insert({
      profile_id: this.auth.user()?.id,
      customer_id: this.account() || null,
      phone: this.phone,
      kind: this.kind,
      language: this.language,
    });
    this.busy.set(false);
    if (error) {
      this.error.set(
        error.code === '23505'
          ? 'Disable the existing subscription before replacing it.'
          : error.message,
      );
      return;
    }
    this.consent = false;
    await this.load();
  }
  async remove(p: Preference) {
    if (this.busy()) return;
    this.busy.set(true);
    const q = this.db.from('message_preferences').delete().eq('kind', p.kind);
    const { error } = await (p.customer_id
      ? q.eq('customer_id', p.customer_id)
      : q.is('customer_id', null));
    this.busy.set(false);
    if (error) {
      this.error.set(error.message);
      return;
    }
    await this.load();
  }
}
