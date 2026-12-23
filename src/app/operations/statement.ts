import type {statement} from './analysis';
type Book=ReturnType<typeof statement>;
export async function exportStatement(b:Book,year:number,pdf:boolean){
 const rows=Object.entries(b).filter(([,v])=>typeof v==='number').map(([k,v])=>[k,Number(v)/100] as [string,number]);
 const name='financial-year-'+year+'-'+(year+1);
 const title='Finance Audit Pro / April '+year+' - March '+(year+1);
 if(!pdf){
 const {default:write}=await import('write-excel-file/browser');
 await write([[title,'INR'],...rows,[],['Date','Category','Channel','INR','Memo'],...b.rows.map(r=>[r.posted_on,r.kind,r.channel,r.amount/100,r.memo])],{columns:[{width:42},{width:20},{width:16},{width:16},{width:52}]}).toFile(name+'.xlsx');return;
 }
 const {PDFDocument,StandardFonts,rgb}=await import('pdf-lib');
 const doc=await PDFDocument.create();const page=doc.addPage([595,842]);const font=await doc.embedFont(StandardFonts.Helvetica);
 page.drawText(title,{x:44,y:774,size:20,color:rgb(.08,.32,.26),font});
 page.drawText('Annual summary   /   INR',{x:44,y:730,size:14,font});
 rows.forEach(([label,amount],i)=>{
 const y=680-i*43;
 const value=amount.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
 page.drawText(label.toUpperCase(),{x:44,y,size:12,font});
 page.drawText(value,{x:543-font.widthOfTextAtSize(value,14),y,size:14,font});
 page.drawLine({start:{x:44,y:y-12},end:{x:545,y:y-12},color:rgb(.83,.86,.85)});
 });
 page.drawText('Income includes fees and interest. Collections include principal. Cash flow excludes bank entries.',{x:44,y:100,size:10,font});
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'}));a.download=name+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
