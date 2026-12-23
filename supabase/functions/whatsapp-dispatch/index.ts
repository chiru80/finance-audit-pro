import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import { OpenWAClient } from 'npm:@rmyndharis/openwa@0.12.1';
import { chatId, message, type Dispatch } from '../_shared/dispatch.ts';

Deno.serve(async (req) => {
  const secret = Deno.env.get('DISPATCH_SECRET');
  if (req.method !== 'POST' || !secret || req.headers.get('x-dispatch-secret') !== secret)
    return new Response('Forbidden', { status: 403 });
  const db = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );
  const { data, error } = await db.rpc('pending_messages');
  if (error) return new Response('Queue unavailable', { status: 503 });
  const jobs = (data || []) as Dispatch[];
  if (Deno.env.get('DISPATCH_ENABLED') !== 'true')
    return Response.json({ eligible: jobs.length, sent: 0 });
  const { data: cfg } = await db
    .from('app_whatsapp_config')
    .select('base_url,api_key,session_name')
    .eq('id', true)
    .single();
  if (
    !cfg?.api_key ||
    !cfg.base_url?.startsWith('https://') ||
    cfg.base_url !== Deno.env.get('DISPATCH_GATEWAY_URL')
  )
    return new Response('Gateway configuration mismatch', { status: 503 });
  const client = new OpenWAClient({
    baseUrl: cfg.base_url.replace(/\/$/, ''),
    apiKey: cfg.api_key,
    timeoutMs: 10000,
  });
  // Rotate pending receipts independently from sending. Gateway acceptance alone is not delivery.
  const { data: receipts, error: readError } = await db
    .from('message_dispatches')
    .select('event_key,chat_id,message_id')
    .eq('status', 'accepted')
    .gte('created_at', new Date(Date.now() - 72 * 3600000).toISOString())
    .order('checked_at', { ascending: true, nullsFirst: true })
    .limit(3);
  if (readError) return new Response('Receipt lookup failed', { status: 503 });
  for (const row of receipts ?? []) {
    let delivered = false;
    try {
      const ack = await client.messages.receipts(cfg.session_name, row.chat_id, row.message_id);
      delivered = !!(ack.delivery?.length || ack.read?.length);
    } catch {
      /* Transient lookup failures leave the send accepted. */
    }
    const { error } = await db
      .from('message_dispatches')
      .update({
        checked_at: new Date().toISOString(),
        ...(delivered ? { status: 'delivered' } : {}),
      })
      .eq('event_key', row.event_key);
    if (error) return new Response('Receipt audit failed', { status: 503 });
  }
  let accepted = 0;
  for (const job of jobs) {
    const { error: claim } = await db.from('message_dispatches').insert({
      event_key: job.event_key,
      profile_id: job.profile_id,
      kind: job.kind,
      recipient_suffix: job.phone.slice(-4),
    });
    if (claim?.code === '23505') continue;
    if (claim) return new Response('Could not reserve message', { status: 503 });
    let status = 'failed',
      message_id: string | null = null;
    try {
      const recipient = chatId(job.phone);
      status = 'unknown';
      const result = await client.messages.sendText(
        cfg.session_name,
        { chatId: recipient, text: message(job) },
        job.event_key,
      );
      if (result.messageId) {
        message_id = result.messageId;
        status = 'accepted';
        accepted++;
      }
    } catch (e) {
      const code = (e as { status?: number })?.status;
      if (code && code >= 400 && code < 500) status = 'failed';
    }
    const { error: save } = await db
      .from('message_dispatches')
      .update({
        status,
        message_id,
        chat_id: message_id ? chatId(job.phone) : null,
        error:
          status === 'accepted'
            ? null
            : status === 'failed'
              ? 'Rejected before acceptance'
              : 'Check gateway before retrying',
      })
      .eq('event_key', job.event_key);
    if (save) return new Response('Audit write failed. Check gateway.', { status: 503 });
  }
  return Response.json({ accepted });
});
