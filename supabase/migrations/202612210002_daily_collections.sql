-- An advance for next week counts as cash received, never as progress on today's dues.
create view public.daily_collections with (security_invoker=true) as
with clock as (select (now() at time zone 'Asia/Kolkata')::date as today),
open_due as (
 select customer_id,sum(remaining)::bigint as due,
 sum(remaining) filter(where due_date<today)::bigint as overdue
 from open_installments cross join clock where due_date<=today group by customer_id
), applied as (
 select h.customer_id,sum(a.amount)::bigint as collected,
 sum(a.amount) filter(where s.due_date<=today)::bigint as covered
 from payment_history h join payment_allocations a on a.payment_id=h.original_payment_id
 join weekly_schedules s on s.id=a.schedule_id cross join clock
 where not h.reversed and h.payment_date=today group by h.customer_id
)
select c.id as customer_id,c.profile_id,c.name,c.village_id,today,coalesce(d.due,0) as due,
 coalesce(d.overdue,0) as overdue,coalesce(a.covered,0) as covered,coalesce(a.collected,0) as collected
from customers c cross join clock left join open_due d on d.customer_id=c.id
left join applied a on a.customer_id=c.id where c.status='active';
grant select on daily_collections to authenticated;

create function public.collect_due_cash(p_customer uuid,p_due bigint,p_day date,p_key text)
returns table(success boolean,payment_id uuid,error_message text,allocated_paise bigint)
language plpgsql security definer set search_path=public as $$
begin
 perform 1 from customers where id=p_customer and profile_id=auth.uid() and is_app_owner() for update;
 if not found then raise exception 'Owner access required'; end if;
 if not exists(select 1 from payments where profile_id=auth.uid() and idempotency_key=p_key) then
   if not exists(select 1 from daily_collections where customer_id=p_customer and today=p_day and due=p_due and due>0)
     or exists(select 1 from settings where key='payment_allocation_direction' and value='lifo')
   then raise exception 'Amount or allocation order changed. Refresh before collecting.'; end if;
 end if;
 return query select * from record_weekly_payment(p_customer,p_due,'cash',null,null,p_key,p_day);
end $$;
revoke execute on function collect_due_cash(uuid,bigint,date,text) from public,anon;
grant execute on function collect_due_cash(uuid,bigint,date,text) to authenticated;

-- Explicit consent is bound to both the customer and the phone number on file.
create table public.message_preferences(
 profile_id uuid not null references profiles(id) on delete cascade,
 customer_id uuid references customers(id) on delete cascade,
 phone text not null check(phone ~ '^\+?[0-9]{10,15}$'),
 language text not null check(language in ('en','te')),
 kind text not null check(kind in ('receipt','due','overdue','statement','summary')),
 enabled_at timestamptz not null default now(),
 check((customer_id is null)=(kind='summary')),
 unique nulls not distinct(profile_id,customer_id,kind)
);
alter table message_preferences enable row level security;
create policy manage_preferences on message_preferences for all to authenticated
 using(profile_id=auth.uid() and is_app_owner())
 with check(profile_id=auth.uid() and is_app_owner() and (customer_id is null or exists(
 select 1 from customers c where c.id=customer_id and c.profile_id=auth.uid() and c.phone=message_preferences.phone)));
revoke all on message_preferences from public,anon,authenticated;
grant select,delete on message_preferences to authenticated;
grant insert(profile_id,customer_id,phone,language,kind) on message_preferences to authenticated;

create table public.message_dispatches(
 event_key text primary key,profile_id uuid not null references profiles(id),
 kind text not null,recipient_suffix text not null,created_at timestamptz not null default now(),
 status text not null default 'sending' check(status in ('sending','accepted','failed','unknown','delivered')),
 message_id text, chat_id text, checked_at timestamptz, error text
);
alter table message_dispatches enable row level security;
create policy read_dispatches on message_dispatches for select to authenticated
 using(profile_id=auth.uid() and is_app_owner());
revoke all on message_dispatches from public,anon,authenticated;
grant select(event_key,profile_id,kind,recipient_suffix,created_at,status,message_id,error) on message_dispatches to authenticated;
grant select,update,insert on message_dispatches to service_role;
grant select on app_whatsapp_config to service_role;

-- Evaluated at dispatch time so revoked consent and reversed payments drop out.
create function public.pending_messages() returns table(
 event_key text,profile_id uuid,kind text,phone text,language text,day date,
 amount bigint,balance bigint,receipt_id uuid
) language sql stable security definer set search_path=public as $$
 with clock as (select now() at time zone 'Asia/Kolkata' as local_time),
 prefs as (
 select p.*,local_time::date as today,local_time::time as hour,c.outstanding_balance
 from message_preferences p join app_owners o on o.user_id=p.profile_id cross join clock
 left join customers c on c.id=p.customer_id and c.profile_id=p.profile_id
 where p.customer_id is null or (c.status='active' and c.phone=p.phone)
 ), events as (
 select 'receipt:'||h.original_payment_id as k,p.profile_id,p.kind,p.phone,p.language,
 h.payment_date as day,h.amount,p.outstanding_balance,h.original_payment_id
 from prefs p join payment_history h on h.customer_id=p.customer_id
 where p.kind='receipt' and not h.reversed and h.created_at>=p.enabled_at and h.created_at>now()-interval '24 hours'
 union all
 select p.kind||':'||p.customer_id||':'||p.today,p.profile_id,p.kind,p.phone,p.language,p.today,
 case p.kind when 'due' then d.due-d.overdue when 'overdue' then d.overdue else d.due end,
 p.outstanding_balance,null::uuid
 from prefs p join daily_collections d using(customer_id)
 where p.hour between time '09:00' and time '17:59' and (
 (p.kind='due' and d.due>d.overdue) or
 (p.kind='overdue' and d.overdue>0 and extract(isodow from p.today)=1) or
 (p.kind='statement' and extract(isodow from p.today)=7))
 union all
 select 'summary:'||p.profile_id||':'||p.today,p.profile_id,p.kind,p.phone,p.language,p.today,
 (select coalesce(sum(h.amount),0)::bigint from payment_history h where h.profile_id=p.profile_id and not h.reversed and h.payment_date=p.today),
 (select coalesce(sum(d.due),0)::bigint from daily_collections d where d.profile_id=p.profile_id),null::uuid
 from prefs p where p.kind='summary' and p.hour>=time '20:00'
 )
 select e.* from events e where not exists(select 1 from message_dispatches m where m.event_key=e.k)
 order by e.day,e.k limit 10
$$;
revoke execute on function pending_messages() from public,anon,authenticated;
grant execute on function pending_messages() to service_role;
