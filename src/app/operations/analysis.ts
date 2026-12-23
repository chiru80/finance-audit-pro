import {formatPaiseToINR} from '../utils/currency.utils';
export interface Week {id:string;customer_id:string;due_date:string;due_amount:number;remaining:number}
export interface Payment {id:string;customer_id:string;payment_date:string;payment_method:string;amount:number;reference:string|null}
export interface Entry {id:string;posted_on:string;kind:string;amount:number;channel:string;memo:string;created_at:string}
export type Span='day'|'week'|'month';
export const shift=(day:string,n:number)=>new Date(Date.parse(day)+86400000*n).toISOString().slice(0,10);
export const sum=<T>(rows:T[],value:(r:T)=>number)=>rows.reduce((n,r)=>n+value(r),0);
export function paise(value:unknown){
 const s=String(value).trim();
 if(!/^\d+(\.\d{1,2})?$/.test(s))return NaN;
 const n=Math.round(Number(s)*100);
 return Number.isSafeInteger(n)?n:NaN;
}
export function start(day:string,span:Span){
 return span==='month'?day.slice(0,7)+'-01':span==='week'?shift(day,-((new Date(day).getUTCDay()+6)%7)):day;
}
export function series(weeks:Week[],payments:Payment[],day:string,span:Span){
 const base=start(day,span);
 const rows=Array.from({length:span==='day'?7:6},(_,i)=>{
 const n=i-(span==='day'?6:5);
 const d=new Date(base);d.setUTCMonth(d.getUTCMonth()+n);
 return {date:span==='month'?d.toISOString().slice(0,10):shift(base,n*(span==='day'?1:7)),actual:0,expected:0};
 });
 const map=new Map(rows.map(r=>[r.date,r]));
 for(const r of weeks){const point=map.get(start(r.due_date,span));if(point&&r.due_date<=day)point.expected+=r.due_amount;}
 for(const r of payments){const point=map.get(start(r.payment_date,span));if(point&&r.payment_date<=day)point.actual+=r.amount;}
 return rows;
}
export function aging(weeks:Week[],day:string){
 const result=[0,0,0,0];
 for(const r of weeks){const age=(Date.parse(day)-Date.parse(r.due_date))/86400000;if(age>0)result[age<=7?0:age<=30?1:age<=60?2:3]+=r.remaining;}
 return result;
}
export function statement(entries:Entry[],payments:Payment[],from:string,to:string){
 const rows=entries.filter(r=>r.posted_on>=from&&r.posted_on<=to&&r.kind!=='count');
 const by=(k:string)=>sum(rows.filter(r=>r.kind===k),r=>r.amount);
 const income=by('income')+by('interest')+by('fee');
 const receipts=payments.filter(p=>p.payment_date>=from&&p.payment_date<=to);
 const cash=sum(receipts.filter(r=>r.payment_method==='cash'),r=>r.amount);
 const flow=cash+sum(rows.filter(r=>r.channel==='cash'),r=>['expense','withdrawal','disbursement'].includes(r.kind)?-r.amount:r.amount);
 return {income,expense:by('expense'),fees:by('fee'),interest:by('interest'),profit:income-by('expense'),capital:by('capital')-by('withdrawal'),disbursed:by('disbursement'),received:sum(receipts,r=>r.amount),cash,flow,rows};
}
export function outlook(weeks:Week[],payments:Payment[],day:string){
 const open=weeks.filter(w=>w.remaining>0);
 const overdue=open.filter(w=>w.due_date<day);
 const due=sum(overdue,w=>w.remaining);
 const paid=sum(payments.filter(p=>p.payment_date===day),p=>p.amount);
 const counts=new Map<string,number>();
 for(const w of overdue)counts.set(w.customer_id,(counts.get(w.customer_id)??0)+1);
 const recent=payments.filter(p=>p.payment_date<day&&p.payment_date>=shift(day,-28));
 const forecast=Math.round(sum(recent,p=>p.amount)/4);
 const upcoming=sum(open.filter(w=>w.due_date>day&&w.due_date<=shift(day,7)),w=>w.remaining);
 const last=new Map<string,Week>();
 for(const w of open)if((last.get(w.customer_id)?.due_date??'')<w.due_date)last.set(w.customer_id,w);
 const finishing=Array.from(last.values()).filter(w=>w.due_date>=day&&w.due_date<=shift(day,14));
 const seen=new Set<string>();
 const anomalies=payments.filter(p=>{
 const key=p.customer_id+'|'+p.payment_date+'|'+p.amount+'|'+p.payment_method;
 const repeated=seen.has(key);seen.add(key);return repeated;
 });
 return {due,paid,counts,forecast,upcoming,finishing,anomalies};
}
export function ask(query:string,day:string,payments:Payment[],weeks:Week[],names:Map<string,string>,te:boolean){
 const q=query.toLowerCase().trim();
 const o=outlook(weeks,payments,day);
 const money=formatPaiseToINR;
 if(/miss|late|వారాలు|చెల్లించని/.test(q)){
 const n=Number(q.match(/\d+/)?.[0]??(/three|మూడు/.test(q)?3:1));
 return [...o.counts].filter(([,c])=>c>=n).map(([id,c])=>(names.get(id)??id)+' · '+c).join('\n')||(te?'ఎవరూ లేరు':'No accounts match');
 }
 if(/forecast|predict|next week|అంచనా/.test(q))return (te?'ఏడు రోజుల అంచనా ':'Next seven days · four-week average ')+money(o.forecast);
 if(/overdue|బకాయి/.test(q))return (te?'గడువు దాటిన బకాయి ':'Past due ')+money(o.due);
 if(/total|collect|today|month|week|వసూలు|నేడు|ఈరోజు|వారం|నెల/.test(q)){
 const from=start(day,/month|నెల/.test(q)?'month':/week|వారం/.test(q)?'week':'day');
 return from+' — '+day+' · '+money(sum(payments.filter(p=>p.payment_date>=from&&p.payment_date<=day),p=>p.amount));
 }
 return te?'క్రింద ఉన్న ప్రశ్నలను ప్రయత్నించండి':'Try one of the questions below.';
}
export function voiceDraft(text:string){
 const q=text.replace(/[౦-౯]/g,d=>String(d.charCodeAt(0)-0xc66)).trim();
 const m=q.match(/^(?:collect|record|వసూలు)\s+(.+?)\s+(?:₹|rs\.?\s*)?([0-9,]+(?:\.\d{1,2})?)(?:\s*(?:rupees|రూపాయలు))?$/i);
 if(!m)return null;
 const amount=paise(m[2].replaceAll(',',''));
 return amount>0?{name:m[1].trim(),amount}:null;
}
