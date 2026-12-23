import { reportPages } from '../_shared/report-pages.ts';
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { OpenWAClient } from 'npm:@rmyndharis/openwa@0.12.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type ReportType = 'payments' | 'balances' | 'summary';

interface SendReportPayload {
  reportType: ReportType;
  recipientPhone: string;
  recipientName?: string;
  startDate?: string;
  endDate?: string;
  messageIdempotencyKey?: string;
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function formatDisplayDate(isoDate?: string, withYear = true): string {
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

function formatInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function buildMessage(
  supabase: ReturnType<typeof createClient>,
  profileId: string,
  reportType: ReportType,
  startDate?: string,
  endDate?: string,
): Promise<string> {
  const customers = await reportPages(supabase
    .from('customers')
    .select('id, name, phone, outstanding_balance, total_due, total_paid, status',{count:'exact'}).eq('profile_id',profileId)
    .order('outstanding_balance', { ascending: false })
    .order('id'));

  let paymentsQuery = supabase
    .from('payment_history')
    .select('*, customers(name)',{count:'exact'})
    .eq('reversed', false)
    .order('payment_date', { ascending: false });

  if (startDate) {
    paymentsQuery = paymentsQuery.gte('payment_date', startDate);
  }
  if (endDate) {
    paymentsQuery = paymentsQuery.lte('payment_date', endDate);
  }

  const payments = await reportPages(paymentsQuery.order('id'));

  const statementTitle =
    reportType === 'payments'
      ? 'PAYMENTS AUDIT STATEMENT'
      : reportType === 'balances'
        ? 'BALANCES & RISK STATEMENT'
        : 'EXECUTIVE PORTFOLIO STATEMENT';

  const periodLabel =
    startDate || endDate
      ? `${startDate ? formatDisplayDate(startDate) : 'Inception'} to ${endDate ? formatDisplayDate(endDate) : 'Today'}`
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

  const totalOutstanding = customers?.reduce((s: number, c: any) => s + (c.outstanding_balance || 0), 0) || 0;
  const totalDue = customers?.reduce((s: number, c: any) => s + (c.total_due || 0), 0) || 0;
  const totalPaid = customers?.reduce((s: number, c: any) => s + (c.total_paid || 0), 0) || 0;
  const totalCustomers = customers?.length || 0;

  const periodTotal = payments?.reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0) || 0;
  const methodTotals = new Map<string, number>();
  const borrowerTotals = new Map<string, { amount: number; count: number }>();

  for (const p of payments || []) {
    const amt = Number(p.amount) || 0;
    const methodRaw = String(p.payment_method || 'other');
    const method = methodRaw.charAt(0).toUpperCase() + methodRaw.slice(1).toLowerCase();
    methodTotals.set(method, (methodTotals.get(method) ?? 0) + amt);
    const name = p.customers?.name || 'Borrower';
    const prev = borrowerTotals.get(name) ?? { amount: 0, count: 0 };
    prev.amount += amt;
    prev.count += 1;
    borrowerTotals.set(name, prev);
  }

  const channelMix = [...methodTotals.entries()]
    .map(([m, amt]) => `${m} ${formatInr(amt)}`)
    .join(' · ');

  lines.push('', '*EXECUTIVE SUMMARY*');
  if (reportType === 'payments') {
    lines.push(
      `• Total Collected: *${formatInr(periodTotal)}*`,
      `• Verified Entries: ${payments?.length || 0} transaction(s)`,
    );
    if (channelMix) lines.push(`• Channel Mix: ${channelMix}`);
    lines.push(`• Portfolio Outstanding: ${formatInr(totalOutstanding)}`);
  } else {
    const efficiencyPct = totalDue > 0 ? Math.min(100, Math.round((totalPaid / totalDue) * 100)) : 0;
    lines.push(
      `• Active Borrowers: ${totalCustomers}`,
      `• Total Recovered: *${formatInr(totalPaid)}*`,
      `• Outstanding Balance: *${formatInr(totalOutstanding)}*`,
      `• Collection Efficiency: ${efficiencyPct}%`,
    );
    if (reportType === 'summary' && (payments?.length || 0) > 0) {
      lines.push(`• Period Collections: ${formatInr(periodTotal)} (${payments?.length || 0} entries)`);
    }
  }

  if ((reportType === 'payments' || reportType === 'summary') && borrowerTotals.size > 0) {
    lines.push('', '*BORROWER SUMMARY*');
    for (const [name, info] of [...borrowerTotals.entries()].slice(0, 8)) {
      lines.push(
        `• *${name}* — *${formatInr(info.amount)}* _(${info.count} ${info.count === 1 ? 'entry' : 'entries'})_`,
      );
    }
  }

  if (reportType === 'balances' || reportType === 'summary') {
    lines.push('', '*BORROWER STANDING*');
    for (const c of (customers || []).slice(0, 8)) {
      const due = Number(c.outstanding_balance) || 0;
      const paid = Number(c.total_paid) || 0;
      const statusTag = due === 0 && paid > 0 ? 'Completed' : `${formatInr(due)} due`;
      lines.push(`• *${c.name}* — ${statusTag} _(Paid: ${formatInr(paid)})_`);
    }
  }

  if (reportType === 'payments' || reportType === 'summary') {
    const count = payments?.length || 0;
    lines.push('', `*RECENT LEDGER ENTRIES (${count})*`);
    if (count === 0) {
      lines.push('• No verified transactions in selected period');
    } else {
      const visible = (payments || []).slice(0, 6);
      for (const p of visible) {
        const dt = p.payment_date ? formatDisplayDate(p.payment_date, false) : '—';
        const name = p.customers?.name || 'Borrower';
        const mRaw = String(p.payment_method || 'other');
        const method = mRaw.charAt(0).toUpperCase() + mRaw.slice(1).toLowerCase();
        const ref = p.reference ? ` · Ref ${p.reference}` : '';
        lines.push(`• ${dt} · *${name}* — ${formatInr(Number(p.amount) || 0)} _(${method}${ref})_`);
      }
      if (count > visible.length) {
        lines.push(`• _… +${count - visible.length} earlier verified entries_`);
      }
    }
  }

  lines.push('', '┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄', '_Ledger Reconciled · Finance Audit Pro_', 'https://weeklyfinance.online');
  return lines.join('\n');
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  let parsedBody: Partial<SendReportPayload> = {};
  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ error: 'Missing Authorization header' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: userErr } = await supabase.auth.getUser();
    if (userErr || !user) {
      return jsonResponse({ error: 'Invalid or expired session' }, 401);
    }

    const profileId = user.id;

    const { data: cfg, error: cfgErr } = await supabase
      .from('app_whatsapp_config')
      .select('base_url, api_key, session_name')
      .eq('id', true)
      .single();

    if (cfgErr || !cfg) {
      return jsonResponse({ error: 'WhatsApp not configured. Set base URL and API key in Settings.' }, 400);
    }

    if (!cfg.base_url || !cfg.api_key) {
      return jsonResponse({ error: 'WhatsApp gateway URL and API key are required.' }, 400);
    }

    let gatewayUrl: URL;
    try {
      gatewayUrl = new URL(cfg.base_url);
    } catch {
      return jsonResponse({ error: 'Invalid WhatsApp gateway URL.' }, 400);
    }
    const hostname = gatewayUrl.hostname.toLowerCase();
    if (
      (gatewayUrl.protocol !== 'https:' && gatewayUrl.protocol !== 'http:') ||
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      hostname === '0.0.0.0' ||
      hostname.startsWith('169.254.') ||
      hostname.startsWith('10.') ||
      hostname.startsWith('192.168.') ||
      hostname === 'metadata.google.internal'
    ) {
      return jsonResponse({ error: 'WhatsApp gateway URL points to a disallowed internal address.' }, 400);
    }

    parsedBody = (await req.json()) as SendReportPayload;
    const { reportType, recipientPhone, recipientName, startDate, endDate, messageIdempotencyKey } = parsedBody as SendReportPayload;

    if (!reportType || !['payments', 'balances', 'summary'].includes(reportType)) {
      return jsonResponse({ error: 'Invalid reportType. Must be: payments, balances, or summary.' }, 400);
    }
    if (!recipientPhone || !/^\+\d{8,15}$/.test(recipientPhone)) {
      return jsonResponse({ error: 'Invalid recipientPhone. Must be E.164 format (e.g., +919876543210).' }, 400);
    }

    const message = await buildMessage(supabase, profileId, reportType, startDate, endDate);

    const openwa = new OpenWAClient({
      baseUrl: cfg.base_url.replace(/\/$/, ''),
      apiKey: cfg.api_key,
      timeoutMs: 30000,
    });

    const result = await openwa.messages.sendText(cfg.session_name, {
      chatId: recipientPhone.replace('+', '').replace(/\D/g, '') + '@c.us',
      text: message,
    }, messageIdempotencyKey);

    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const auditClient = serviceKey ? createClient(supabaseUrl, serviceKey) : supabase;

    await auditClient.from('whatsapp_report_sends').insert({
      profile_id: profileId,
      recipient_phone: recipientPhone,
      recipient_name: recipientName || null,
      report_type: reportType,
      message_id: result?.messageId || null,
      delivered: !!result?.messageId,
      error: null,
    });

    return jsonResponse({
      success: true,
      messageId: result?.messageId,
      timestamp: result?.timestamp,
    });
  } catch (err) {
    console.error('whatsapp-send-report error:', err);
    const msg = err instanceof Error ? err.message : 'Unknown error';

    try {
      const authHeader = req.headers.get('Authorization');
      if (authHeader) {
        const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
        const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
        if (serviceKey) {
          const auditClient = createClient(supabaseUrl, serviceKey);
          const { data: { user } } = await auditClient.auth.getUser(authHeader.replace('Bearer ', ''));
          if (user) {
            await auditClient.from('whatsapp_report_sends').insert({
              profile_id: user.id,
              recipient_phone: parsedBody.recipientPhone || 'unknown',
              recipient_name: parsedBody.recipientName || null,
              report_type: parsedBody.reportType || 'unknown',
              message_id: null,
              delivered: false,
              error: msg.slice(0, 500),
            });
          }
        }
      }
    } catch {
      // Ignore audit failures
    }

    if (msg.includes('401') || msg.includes('403') || msg.includes('Invalid API key')) {
      return jsonResponse({ error: 'Invalid OpenWA API key. Check Settings → WhatsApp.' }, 401);
    }
    if (msg.includes('409') || msg.includes('session not ready') || msg.includes('unlinked')) {
      return jsonResponse({ error: 'WhatsApp session not linked/ready. Scan QR or pair in OpenWA dashboard.' }, 409);
    }
    if (msg.includes('404') || msg.includes('session not found')) {
      return jsonResponse({ error: 'WhatsApp session not found. Check session name in Settings.' }, 404);
    }
    if (msg.includes('429') || msg.includes('rate limit')) {
      return jsonResponse({ error: 'Rate limited by OpenWA gateway. Try again shortly.' }, 429);
    }

    return jsonResponse({ error: msg }, 500);
  }
});
