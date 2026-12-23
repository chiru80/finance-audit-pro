import {Component,computed,inject,signal,type OnInit} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {RouterLink} from '@angular/router';
import {SupabaseService} from '../supabase.service';
import {AuthService} from '../auth/auth.service';
import {I18nService} from '../shared/i18n.service';
import {IndexedDbService} from '../core/indexed-db.service';
import {reportPages} from '../../../supabase/functions/_shared/report-pages';
import {localDate} from '../utils/payment-request';
import {formatPaiseToINR} from '../utils/currency.utils';
import {extractErrorMessage} from '../utils/error.utils';
import {aging,ask,outlook,paise,series,statement,sum,voiceDraft,type Payment,type Week,type Entry,type Span} from './analysis';
import {devices,android,listen} from './devices';
import type {Customer} from '../customers/customer.types';

@Component({standalone:true,imports:[FormsModule,RouterLink],templateUrl:'./operations.html',styleUrl:'./operations.css'})
export class OperationsComponent implements OnInit{
 private db=inject(SupabaseService).client;
 private auth=inject(AuthService);
 private cache=inject(IndexedDbService);
 private lang=inject(I18nService);
 te=computed(()=>this.lang.language()==='te');
 money=formatPaiseToINR;
 day=signal(localDate());
 tab=signal(0);
 busy=signal(false);error=signal('');notice=signal('');offline=signal(false);
 accounts=signal<Customer[]>([]);weeks=signal<Week[]>([]);payments=signal<Payment[]>([]);entries=signal<Entry[]>([]);
 names=computed(()=>new Map(this.accounts().map(c=>[c.id,c.name+' · '+c.id.slice(0,8)])));
 span=signal<Span>('week');spans:Span[]=['day','week','month'];
 bars=computed(()=>series(this.weeks(),this.payments(),this.day(),this.span()));
 max=computed(()=>Math.max(1,...this.bars().flatMap(r=>[r.actual,r.expected])));
 aged=computed(()=>aging(this.weeks(),this.day()));
 overview=computed(()=>outlook(this.weeks(),this.payments(),this.day()));
 range=computed(()=>{
 const rows=this.bars();const expected=sum(rows,r=>r.expected),actual=sum(rows,r=>r.actual);
 const receipts=this.payments().filter(p=>p.payment_date>=rows[0].date&&p.payment_date<=this.day());
 const scheduled=this.weeks().filter(w=>w.due_date>=rows[0].date&&w.due_date<=this.day());
 return {expected,actual,recovery:expected?Math.round(100*(expected-sum(scheduled,r=>r.remaining))/expected):null,
 channels:['cash','online','cheque','other'].map(method=>({method,amount:sum(receipts.filter(r=>r.payment_method===method),r=>r.amount)}))};
 });
 routes=computed(()=>{
 const dues=new Map<string,number>();for(const w of this.weeks())if(w.due_date<=this.day()&&w.remaining>0)dues.set(w.customer_id,(dues.get(w.customer_id)??0)+w.remaining);
 return this.accounts().filter(c=>c.status==='active'&&dues.has(c.id)).map(c=>({id:c.id,name:this.names().get(c.id),village:c.villages?.name||'—',due:dues.get(c.id)!,address:c.address||''})).sort((a,b)=>a.village.localeCompare(b.village)||b.due-a.due);
 });
 stops=signal<string[]>([]);android=android;
 planned=computed(()=>this.stops().map(id=>this.routes().find(r=>r.id===id)).filter(r=>!!r));
 private get key(){return 'stops:'+this.auth.user()?.id+':'+this.day();}
 move(id:string,dir:number){
 const list=this.planned().map(r=>r.id);const i=list.indexOf(id);
 if(i<0)list.push(id);else if(!dir)list.splice(i,1);else if(i+dir>=0&&i+dir<list.length)[list[i],list[i+dir]]=[list[i+dir],list[i]];
 this.stops.set(list);localStorage.setItem(this.key,JSON.stringify(list));
 }
 maps(address:string,village:string){return 'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent([address,village].join(' '));}
 year=signal(Number(this.day().slice(0,4))-(this.day().slice(5,7)<'04'?1:0));
 from=computed(()=>this.year()+'-04-01');to=computed(()=>(this.year()+1)+'-03-31');
 book=computed(()=>statement(this.entries(),this.payments(),this.from(),this.to()));
 date=signal(this.day());opening=signal(0);amount:number|null=null;kind='expense';channel='cash';memo='';
 kinds=['income','expense','interest','fee','capital','withdrawal','disbursement','count'];
 rec=computed(()=>{
 const day=this.date();
 const counted=this.entries().find(r=>r.kind==='count'&&r.posted_on===day);
 const previous=this.entries().find(r=>r.kind==='count'&&r.posted_on<day);
 const from=previous?new Date(Date.parse(previous.posted_on)+86400000).toISOString().slice(0,10):day;
 const balance=previous?.amount??paise(this.opening());
 const expected=balance+statement(this.entries(),this.payments(),from,day).flow;
 return {previous,expected,counted,variance:counted?counted.amount-expected:0};
 });
 query='';answer=signal('');listening=signal(false);draft=signal<{id:string;amount:number}|null>(null);
 ask(text:string){
 this.query=text;this.draft.set(null);
 const request=voiceDraft(text);
 if(request){
 const matches=this.accounts().filter(c=>c.status==='active'&&[c.name,c.id,c.id.slice(0,8)].some(n=>n.toLowerCase()===request.name.toLowerCase()));
 if(matches.length!==1){this.answer.set(this.te()?'ఖాతా ఐడీతో మళ్లీ ప్రయత్నించండి':'No unique active account. Use the account ID.');return;}
 this.draft.set({id:matches[0].id,amount:request.amount});
 this.answer.set(this.names().get(matches[0].id)+' · '+this.money(request.amount));return;
 }
 this.answer.set(ask(text,this.day(),this.payments(),this.weeks(),this.names(),this.te()));
 }
 async voice(){
 if(this.listening())return;this.listening.set(true);
 try{this.ask(await listen(this.te()?'te-IN':'en-IN'));}catch(e){this.answer.set(extractErrorMessage(e,'Speech unavailable'));}finally{this.listening.set(false);}
 }
 speak(){if(!window.speechSynthesis){this.error.set('Speech output unavailable');return;}const u=new SpeechSynthesisUtterance(this.answer());u.lang=this.te()?'te-IN':'en-IN';window.speechSynthesis.speak(u);}
 ngOnInit(){void this.load();}
 async load(){
 this.day.set(localDate());this.busy.set(true);this.error.set('');this.offline.set(!navigator.onLine);
 try{
 this.stops.set(JSON.parse(localStorage.getItem(this.key)||'[]'));
 const cacheKey='portfolio:'+this.auth.user()?.id;
 if(!navigator.onLine){
 const data=await this.cache.get<{accounts:Customer[];weeks:Week[];at:string}>('cache',cacheKey);
 if(!data)throw Error('Open Operations online once to save the route list.');
 this.accounts.set(data.accounts);this.weeks.set(data.weeks);this.tab.set(2);this.notice.set('Offline · '+data.at);return;
 }
 const [customers,weeks,payments,entries]=await Promise.all([
 reportPages(this.db.from('customers').select('id,name,status,address,villages(name)',{count:'exact'}).order('id')),
 reportPages(this.db.from('portfolio_weeks').select('*',{count:'exact'}).order('id')),
 reportPages(this.db.from('payment_history').select('id,customer_id,payment_date,payment_method,amount,reference',{count:'exact'}).eq('reversed',false).order('id')),
 reportPages(this.db.from('business_entries').select('*',{count:'exact'}).order('posted_on',{ascending:false}).order('created_at',{ascending:false}).order('id'))]);
 this.accounts.set(customers as unknown as Customer[]);this.weeks.set(weeks);this.payments.set(payments);this.entries.set(entries);
 this.answer.set('');this.draft.set(null);
 await this.cache.put('cache',{key:cacheKey,accounts:customers,weeks,at:new Date().toLocaleString()});
 }catch(e){this.error.set(extractErrorMessage(e,'Unable to load portfolio'));}finally{this.busy.set(false);}
 }
 private retry?:{sig:string;id:string};
 async save(){
 if(this.busy()||!navigator.onLine)return;
 const amount=paise(this.amount);
 if(!Number.isSafeInteger(amount)||(!amount&&this.kind!=='count')||!this.memo.trim()||!this.date()||this.date()>localDate()){this.error.set('Check amount, date and description.');return;}
 const payload={kind:this.kind,channel:this.kind==='count'?'cash':this.channel,amount,posted_on:this.date(),memo:this.memo.trim()};
 const sig=JSON.stringify(payload);if(this.retry?.sig!==sig)this.retry={sig,id:crypto.randomUUID()};
 this.busy.set(true);this.notice.set('');this.error.set('');
 try{
 const {error}=await this.db.from('business_entries').insert({...payload,id:this.retry.id});
 if(error&&error.code!=='23505')throw error;
 this.retry=undefined;this.amount=null;this.memo='';this.notice.set(this.te()?'నమోదైంది':'Entry saved');await this.load();
 }catch(e){this.error.set(extractErrorMessage(e,'Save failed'));}finally{this.busy.set(false);}
 }
 async download(pdf:boolean){
 this.busy.set(true);
 try{const {exportStatement}=await import('./statement');await exportStatement(this.book(),this.year(),pdf);}
 catch(e){this.error.set(extractErrorMessage(e,'Export failed'));}finally{this.busy.set(false);}
 }
 async push(enable:boolean){
 if(this.busy())return;
 this.busy.set(true);this.error.set('');this.notice.set('');
 try{
 const key='push:'+this.auth.user()?.id;
 const previous=localStorage.getItem(key);
 const table=this.db.from('android_push_tokens');
 if(enable){
 const {token}=await devices.push();
 const {error}=await table.upsert({token},{onConflict:'token',ignoreDuplicates:true});
 if(error)throw error;
 if(previous&&previous!==token){const {error}=await table.delete().eq('token',previous);if(error)throw error;}
 localStorage.setItem(key,token);
 }else{
 if(!previous)throw Error('No registration on this device');
 const {error}=await table.delete().eq('token',previous);if(error)throw error;
 localStorage.removeItem(key);
 }
 this.notice.set(enable?'Registered for notifications':'Unregistered from notifications');
 }catch(e){this.error.set(extractErrorMessage(e,'Push unavailable'));}finally{this.busy.set(false);}
 }
 async lock(enable:boolean){try{await devices.lock({enable});this.notice.set(enable?'Biometric unlock enabled':'Biometric unlock disabled');}catch(e){this.error.set(extractErrorMessage(e,'Unavailable'));}}
}
