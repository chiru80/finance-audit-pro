import {Component, computed, inject, input, signal, type OnInit} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {RouterLink} from '@angular/router';
import {SupabaseService} from '../supabase.service';
import {R2StorageService,type R2ObjectInfo} from '../core/r2-storage.service';
import {I18nService} from '../shared/i18n.service';
import {formatPaiseToINR} from '../utils/currency.utils';
import {extractErrorMessage} from '../utils/error.utils';
import {localDate} from '../utils/payment-request';
import {paise,shift} from '../operations/analysis';
import type {Customer} from './customer.types';

@Component({selector:'app-borrower',standalone:true,imports:[FormsModule,RouterLink],templateUrl:'./borrower.component.html',styleUrl:'../operations/operations.css'})
export class BorrowerComponent implements OnInit {
 private db=inject(SupabaseService).client;
 private storage=inject(R2StorageService);
 private lang=inject(I18nService);
 te=computed(()=>this.lang.language()==='te');
 customer=input.required<Customer>();
 accounts=signal<Customer[]>([]);
 documents=signal<R2ObjectInfo[]|null>(null);
 photo=signal('');busy=signal(false);ready=signal(false);message=signal('');error=signal('');
 guarantor=''; phone=''; kind='additional'; principal:number|null=null;interest=0;fee=0;weeks=12;today=localDate();first=shift(this.today,7);channel='cash';confirmed=false;
 money=formatPaiseToINR;
 private retry?:{signature:string;id:string};
 private get folder(){return 'borrowers/'+this.customer().borrower_id+'/';}
 ngOnInit(){
 void this.run(async()=>{
 await this.loadAccounts();
 const {data,error}=await this.db.from('borrower_details').select('*').eq('borrower_id',this.customer().borrower_id!).maybeSingle();
 if(error)throw error;
 this.guarantor=data?.guarantor??'';this.phone=data?.guarantor_phone??'';this.ready.set(true);
 if(data?.photo_key)this.photo.set((await this.storage.getDownloadUrl(data.photo_key)).downloadUrl);
 });
 }
 private async run(action:()=>Promise<void>){
 if(this.busy())return;
 this.busy.set(true);this.message.set('');this.error.set('');
 try{await action();}catch(e){this.error.set(extractErrorMessage(e,'Unable to complete request'));}finally{this.busy.set(false);}
 }
 private async loadAccounts(){
 const {data,error}=await this.db.from('customers').select('*').eq('borrower_id',this.customer().borrower_id!).order('created_at',{ascending:false});
 if(error)throw error;this.accounts.set(data??[]);
 }
 private async update(fields:Record<string,unknown>){
 const {borrower_id,profile_id}=this.customer();
 const {error}=await this.db.from('borrower_details').upsert({borrower_id,profile_id,...fields});
 if(error)throw error;
 this.message.set(this.te()?'వివరాలు భద్రపరిచాం':'Saved borrower details');
 }
 save(){return this.run(()=>this.update({guarantor:this.guarantor.trim(),guarantor_phone:this.phone.trim()}));}
 list(){return this.run(async()=>this.documents.set(await this.storage.listObjects(this.folder+'docs/')));}
 open(key:string){return this.run(async()=>{
 const link=document.createElement('a');link.href=(await this.storage.getDownloadUrl(key)).downloadUrl;link.target='_blank';link.rel='noopener noreferrer';link.click();
 });}
 upload(event:Event,photo=false){
 const input=event.target as HTMLInputElement;const file=input.files?.[0];input.value='';
 if(!file)return;
 return this.run(async()=>{
 if(!file.size||file.size>10*1024*1024||(!['image/jpeg','image/png','image/webp'].includes(file.type)&&(photo||file.type!=='application/pdf')))throw Error('Choose a JPG, PNG, WebP or document PDF up to 10 MB.');
 const {key}=await this.storage.uploadFile(file,this.folder+(photo?'profile':'docs'));
 if(photo){await this.update({photo_key:key});this.photo.set((await this.storage.getDownloadUrl(key)).downloadUrl);}
 else{this.message.set('Document uploaded');this.documents.set(await this.storage.listObjects(this.folder+'docs/'));}
 });
 }
 get preview(){
 const principal=paise(this.principal),interest=paise(this.interest),fee=paise(this.fee);
 if(!(principal>fee&&Number.isSafeInteger(principal+interest)&&principal+interest>=this.weeks&&Number.isInteger(this.weeks)&&this.weeks>=1&&this.weeks<=52&&this.first>=this.today))return null;
 return {principal,interest,fee};
 }
 create(){
 const terms=this.preview;if(!terms||!this.confirmed)return;
 return this.run(async()=>{
 const payload={p_source:this.customer().id,p_kind:this.kind,p_principal:terms.principal,p_interest:terms.interest,p_fee:terms.fee,p_weeks:this.weeks,p_first:this.first,p_channel:this.channel};
 const signature=JSON.stringify(payload);
 if(signature!==this.retry?.signature)this.retry={signature,id:crypto.randomUUID()};
 const {error}=await this.db.rpc('open_related_loan',{...payload,p_id:this.retry.id});
 if(error)throw error;
 this.retry=undefined;this.confirmed=false;this.principal=null;
 this.message.set(this.te()?'కొత్త రుణం నమోదు అయింది':'Loan opened and payout recorded');
 await this.loadAccounts();
 });
 }
}
