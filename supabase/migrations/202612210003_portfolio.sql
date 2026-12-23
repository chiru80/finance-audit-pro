-- Each customers row remains a loan account, so the existing payment and reversal
-- functions keep their original scope. Never merge people based on name or phone.
alter table customers add column borrower_id uuid not null default gen_random_uuid(),
 add column loan_kind text not null default 'original' check(loan_kind in ('original','additional','renewal','topup')),
 add column source_account uuid references customers(id) on delete restrict,
 add column interest_paise bigint not null default 0 check(interest_paise>=0),
 add column fee_paise bigint not null default 0 check(fee_paise>=0);
create index borrower_accounts on customers(profile_id,borrower_id);
create unique index one_renewal on customers(source_account) where loan_kind='renewal';

create table borrower_details(
 borrower_id uuid primary key,profile_id uuid not null references profiles(id),
 guarantor text,guarantor_phone text,photo_key text
);
alter table borrower_details enable row level security;
create policy borrower_owner on borrower_details for all to authenticated
 using(profile_id=auth.uid() and is_app_owner())
 with check(profile_id=auth.uid() and is_app_owner() and exists(
 select 1 from customers c where c.borrower_id=borrower_details.borrower_id and c.profile_id=auth.uid()));
revoke all on borrower_details from public,anon,authenticated;
grant select,insert,update on borrower_details to authenticated;

create table business_entries(
 id uuid primary key default gen_random_uuid(),profile_id uuid not null default auth.uid() references profiles(id),
 posted_on date not null, kind text not null check(kind in
 ('income','expense','capital','withdrawal','interest','fee','disbursement','count')),
 amount bigint not null check(amount between 0 and 9007199254740991 and (amount>0 or kind='count')),
 channel text not null check(channel in ('cash','bank','included')),
 memo text not null check(length(trim(memo)) between 1 and 300),
 created_at timestamptz not null default now(),
 check(channel!='included' or kind in ('interest','fee')),
 check(kind!='count' or channel='cash')
);
create index business_by_date on business_entries(profile_id,posted_on);
alter table business_entries enable row level security;
create policy business_owner on business_entries for all to authenticated
 using(profile_id=auth.uid() and is_app_owner())
 with check(profile_id=auth.uid() and is_app_owner() and posted_on<=(now() at time zone 'Asia/Kolkata')::date);
revoke all on business_entries from public,anon,authenticated;
grant select,insert(id,posted_on,kind,amount,channel,memo) on business_entries to authenticated;

create function open_related_loan(p_source uuid,p_id uuid,p_kind text,p_principal bigint,
 p_interest bigint,p_fee bigint,p_weeks integer,p_first date,p_channel text)
returns uuid language plpgsql security definer set search_path=public as $$
declare c customers%rowtype; total bigint:=p_principal+p_interest;
 today date:=(now() at time zone 'Asia/Kolkata')::date;
begin
 select * into c from customers where id=p_source and profile_id=auth.uid() and is_app_owner() for update;
 if not found then raise exception 'Owner access required';end if;
 if exists(select 1 from customers where id=p_id and source_account=p_source and profile_id=auth.uid()
 and loan_kind=p_kind and loan_amount=p_principal and fee_paise=p_fee and interest_paise=p_interest and total_weeks=p_weeks
 and exists(select 1 from weekly_schedules where customer_id=p_id and due_date=p_first and due_date=(select min(due_date) from weekly_schedules where customer_id=p_id))
 and exists(select 1 from business_entries where id=p_id and channel=p_channel)) then return p_id;end if;
 if p_kind is null or p_channel is null or p_first is null or p_weeks is null or p_kind not in ('additional','renewal','topup') or p_principal<=0 or p_fee<0 or p_fee>=p_principal
 or p_interest<0 or p_weeks not between 1 and 52 or p_first<today or total<p_weeks or total>9007199254740991
 or p_channel not in ('cash','bank') then raise exception 'Invalid loan terms';end if;
 if p_kind='renewal' and (c.total_due<=0 or c.outstanding_balance>0 or exists(
 select 1 from open_installments where customer_id=c.id and remaining>0)) then raise exception 'Settle the source account before renewal';end if;
 if p_kind='topup' and c.outstanding_balance<=0 then raise exception 'Top-ups require an open balance';end if;
 insert into customers(id,profile_id,borrower_id,source_account,loan_kind,name,phone,email,address,village_id,
 enrollment_date,enrollment_week_start,weekly_due_amount,total_weeks,loan_amount,amount_given,interest_paise,fee_paise)
 values(p_id,c.profile_id,c.borrower_id,c.id,p_kind,c.name,c.phone,c.email,c.address,c.village_id,today,
 date_trunc('week',today)::date,(total+p_weeks-1)/p_weeks,p_weeks,p_principal,p_principal-p_fee,p_interest,p_fee);
 insert into weekly_schedules(customer_id,week_start_date,week_end_date,due_date,due_amount)
 select p_id,date_trunc('week',p_first)::date+i*7,date_trunc('week',p_first)::date+i*7+6,
 p_first+i*7,total/p_weeks+case when i<total%p_weeks then 1 else 0 end from generate_series(0,p_weeks-1) i;
 insert into business_entries(id,profile_id,posted_on,kind,amount,channel,memo)
 values(p_id,c.profile_id,today,'disbursement',p_principal,p_channel,'Loan '||p_id);
 if p_fee>0 then
 insert into business_entries(profile_id,posted_on,kind,amount,channel,memo)
 values(c.profile_id,today,'fee',p_fee,p_channel,'Fee withheld '||p_id);
 end if;
 perform log_audit_entry(c.profile_id,'loan_opened','customers',p_id,null,jsonb_build_object('source',c.id,'kind',p_kind,'total',total));
 return p_id;
end $$;
revoke execute on function open_related_loan(uuid,uuid,text,bigint,bigint,bigint,integer,date,text) from public,anon;
grant execute on function open_related_loan(uuid,uuid,text,bigint,bigint,bigint,integer,date,text) to authenticated;

create view portfolio_weeks with(security_invoker=true) as
select s.id,s.customer_id,s.due_date,s.due_amount,
 greatest(0,s.due_amount-coalesce(sum(a.amount) filter(where h.reversed=false),0))::bigint as remaining
from weekly_schedules s left join payment_allocations a on a.schedule_id=s.id
left join payment_history h on h.original_payment_id=a.payment_id group by s.id;
grant select on portfolio_weeks to authenticated;

create function protect_account_terms() returns trigger language plpgsql set search_path=public as $$
begin
 if tg_op='DELETE' then
  if old.source_account is not null then raise exception 'Issued accounts must be retained'; end if;
  return old;
 end if;
 if (new.borrower_id,new.source_account,new.loan_kind,new.interest_paise,new.fee_paise)
  is distinct from (old.borrower_id,old.source_account,old.loan_kind,old.interest_paise,old.fee_paise)
  or (old.source_account is not null and (new.loan_amount,new.amount_given,new.weekly_due_amount,new.total_weeks,new.enrollment_date)
   is distinct from (old.loan_amount,old.amount_given,old.weekly_due_amount,old.total_weeks,old.enrollment_date)) then
  raise exception 'Issued account terms are fixed';
 end if;
 return new;
end $$;
create trigger protect_terms before update or delete on customers for each row execute function protect_account_terms();

create table android_push_tokens(
 token text primary key check(length(token) between 32 and 4096),
 profile_id uuid not null default auth.uid() references profiles(id) on delete cascade
);
alter table android_push_tokens enable row level security;
create policy android_owner on android_push_tokens for all to authenticated
 using(profile_id=auth.uid() and is_app_owner()) with check(profile_id=auth.uid() and is_app_owner());
revoke all on android_push_tokens from public,anon,authenticated;
grant select,insert,delete on android_push_tokens to authenticated;
