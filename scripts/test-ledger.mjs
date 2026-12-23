import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { readdirSync, readFileSync } from 'node:fs';
const db = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
const owner = '11111111-1111-4111-8111-111111111111';
const customer = '22222222-2222-4222-8222-222222222222';
try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$select current_setting('request.jwt.claim.sub',true)::uuid$$;
create function auth.role() returns text language sql stable as $$select current_user::text$$;
grant usage on schema auth to authenticated; set request.jwt.claim.sub='${owner}';`);
  for (const name of readdirSync('supabase/migrations')
    .filter((n) => n.endsWith('.sql'))
    .sort()) {
    try {
      await db.exec(readFileSync('supabase/migrations/' + name, 'utf8'));
    } catch (e) {
      console.error(name, e.query?.slice(e.position - 100, Number(e.position) + 120));
      throw e;
    }
  }
  await db.exec(`insert into auth.users(id,email) values ('${owner}','owner@example.test');
insert into app_owners(email,user_id) values ('owner@example.test','${owner}');
insert into customers(id,profile_id,name,enrollment_week_start,weekly_due_amount,total_weeks) values ('${customer}','${owner}','Example',current_date,50000,3);
set role authenticated;`);

  const one = async (sql) => (await db.query(sql)).rows[0];
  const pay = (n, key) =>
    one(
      `select * from record_weekly_payment('${customer}',${n},'cash',null,null,'${key}',current_date-2)`,
    );
  await assert.rejects(db.exec('delete from payments'), /permission denied/);
  await assert.rejects(
    db.exec("update online_payments set status='completed'"),
    /permission denied/,
  );
  const first = await pay(20000, 'one');
  assert.equal(first.success, true, first.error_message);
  assert.equal((await pay(20000, 'one')).payment_id, first.payment_id);
  assert.equal((await one('select payment_date=current_date-2 as ok from payments')).ok, true);
  assert.equal(
    (await one('select remaining from open_installments order by due_date')).remaining,
    30000,
  );
  assert.equal((await pay(30000, 'two')).success, true);
  assert.equal(
    (await one(`select * from reverse_payment('${first.payment_id}','test')`)).success,
    true,
  );
  assert.equal(
    (await one('select remaining from open_installments order by due_date')).remaining,
    20000,
  );
  assert.equal((await one('select total_paid from customers')).total_paid, 30000);
  const online = async (ref, amount) =>
    one(
      `insert into online_payments(customer_id,gateway,transaction_id,amount) values ('${customer}','other','${ref}',${amount}) returning id`,
    );
  const reconcile = (id, status) =>
    one(`select * from update_online_payment_status('${id}','${status}')`);
  const failed = await online('failed', 20000);
  await reconcile(failed.id, 'failed');
  assert.equal(
    (await one("select paid_at from online_payments where status='failed'")).paid_at,
    null,
  );
  await assert.rejects(pay(100, 'one'), /key reused/);
  assert.equal(
    (await one('select overdue from collection_totals(current_date+90)')).overdue,
    120000,
  );
  const tooLarge = await online('too-large', 120001);
  assert.equal((await reconcile(tooLarge.id, 'completed')).success, false);
  assert.equal(
    (await one("select status from online_payments where transaction_id='too-large'")).status,
    'pending',
  );
  const item = await online('ok', 120000);
  assert.equal((await reconcile(item.id, 'completed')).success, true);
  assert.equal((await reconcile(item.id, 'completed')).success, true);
  assert.equal((await one('select total_paid from customers')).total_paid, 150000);
  assert.equal((await pay(100, 'over')).success, false);
  assert.equal((await one('select count(*)::int as n from payments')).n, 3);
  const fresh = '44444444-4444-4444-8444-444444444444';
  await db.exec(`reset role;
    insert into customers(id,profile_id,name,phone,enrollment_week_start,weekly_due_amount,total_weeks) values ('${fresh}','${owner}','Test','9876543210',current_date,50000,3);
    insert into weekly_schedules(customer_id,week_start_date,week_end_date,due_date,due_amount)
    select '${fresh}',d,d+6,d,50000 from (select (now() at time zone 'Asia/Kolkata')::date+offset_days d from unnest(array[-7,0,7]) as offset_days) dates;
    set role authenticated;`);
  const daily = () =>
    one(`select due,overdue,covered,collected from daily_collections where customer_id='${fresh}'`);
  assert.deepEqual(await daily(), { due: 100000, overdue: 50000, covered: 0, collected: 0 });
  await assert.rejects(db.exec('select * from pending_messages()'), /permission denied/);
  const subscribe = (phone) =>
    db.exec(
      `insert into message_preferences(profile_id,customer_id,phone,language,kind) values ('${owner}','${fresh}','${phone}','te','receipt')`,
    );
  await assert.rejects(subscribe('9000000000'), /row-level security/);
  await subscribe('9876543210');
  const quick = (key) =>
    one(
      `select * from collect_due_cash('${fresh}',100000,(now() at time zone 'Asia/Kolkata')::date,'${key}')`,
    );
  const posted = await quick('cash-1');
  assert.equal(posted.success, true);
  assert.equal((await quick('cash-1')).payment_id, posted.payment_id);
  await assert.rejects(quick('stale'), /changed/);
  assert.deepEqual(await daily(), { due: 0, overdue: 0, covered: 100000, collected: 100000 });
  await db.exec('reset role; set role service_role');
  const job = await one('select * from pending_messages()');
  assert.equal(job.receipt_id, posted.payment_id);
  await db.exec(
    'insert into message_dispatches(event_key,profile_id,kind,recipient_suffix) select event_key,profile_id,kind,right(phone,4) from pending_messages()',
  );
  assert.equal(await one('select * from pending_messages()'), undefined);
  await db.exec('reset role; set role authenticated');
  await one(`select * from reverse_payment('${posted.payment_id}','correction')`);
  assert.deepEqual(await daily(), { due: 100000, overdue: 50000, covered: 0, collected: 0 });
  const loan='55555555-5555-4555-8555-555555555555';
  const issue=(kind='topup')=>one(`select open_related_loan('${fresh}','${loan}','${kind}',100000,10001,1500,3,current_date+7,'cash') as id`);
  await assert.rejects(issue('renewal'),/Settle/);
  assert.equal((await issue()).id,loan);
  assert.equal((await issue()).id,loan);
  assert.equal((await one(`select total_due from customers where id='${loan}'`)).total_due,110001);
  assert.equal((await one(`select count(distinct borrower_id)::int as n from customers where id in ('${fresh}','${loan}')`)).n,1);
  assert.equal((await one(`select sum(case when kind='fee' then amount else -amount end)::bigint as net from business_entries`)).net,-98500);
  await assert.rejects(db.exec(`update customers set amount_given=1 where id='${loan}'`),/terms are fixed|permission denied/);
 await assert.rejects(db.exec(`delete from customers where id='${loan}'`),/must be retained|permission denied/);
 await db.exec("insert into android_push_tokens(token) values(repeat('a',64))");
 await assert.rejects(db.exec('delete from business_entries'),/permission denied/);
  await db.exec("insert into business_entries(posted_on,kind,amount,channel,memo) values(current_date,'expense',500,'cash','Transport')");
  await db.exec('reset role; delete from app_owners; set role authenticated;');
  assert.equal((await one('select count(*)::int as n from customers')).n, 0);
  assert.equal((await one('select count(*)::int as n from android_push_tokens')).n, 0);
  await assert.rejects(pay(100, 'unprovisioned'), /Invalid owner/);
  await db.exec("set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333'");
  assert.equal((await one('select count(*)::int as n from customers')).n, 0);
  assert.equal((await pay(100, 'foreign')).success, false);
  await db.exec('reset role');
  // Restore to a separate engine so the check cannot accidentally read the source.
  const snapshot = await db.dumpDataDir('gzip');
  const restored = new PGlite({ extensions: { pgcrypto, uuid_ossp }, loadDataDir: snapshot });
  try {
    for (const table of [
      'customers',
      'payments',
      'payment_allocations',
      'payment_history',
      'weekly_schedules',
      'online_payments',
      'audit_logs','business_entries','borrower_details',
    ]) {
      const sql = 'select to_jsonb(t) as record from ' + table + ' t order by to_jsonb(t)::text';
      assert.deepEqual((await restored.query(sql)).rows, (await db.query(sql)).rows, table);
    }
  } finally {
    await restored.close();
  }
  console.log('Ledger and recovery checks passed');
} catch (e) {
  console.error(e.message, e.detail, e.where);
  process.exitCode = 1;
} finally {
  await db.close();
}

