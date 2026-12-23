import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import { JWT } from 'npm:google-auth-library@9.15.1';
import webpush from 'npm:web-push@3.6.7';

const headers = {
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
};
const reply=(status:number,body:unknown)=>Response.json(body,{status,headers});

Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers});
  if(req.method!=='POST')return reply(405,{error:'POST required'});
  try{
    const Authorization=req.headers.get('Authorization');
    if(!Authorization)return reply(401,{error:'Login required'});
    const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization}}});
    const {data:{user}}=await db.auth.getUser();
    if(!user)return reply(401,{error:'Login required'});
    const owner=await db.rpc('is_app_owner');
    if(owner.error||owner.data!==true)return reply(403,{error:'Owner only'});
    const {title,body}=await req.json().catch(()=>({}));
    if(typeof title!=='string'||!title.trim()||title.length>80||typeof body!=='string'||body.length>240)
      return reply(400,{error:'Invalid notification'});
    const [android,browser]=await Promise.all([
      db.from('android_push_tokens').select('token').eq('profile_id',user.id),
      db.from('push_subscriptions').select('endpoint,p256dh,auth').eq('profile_id',user.id)
    ]);
    if(android.error||browser.error)throw Error('Registration lookup failed');
    const credentials=Deno.env.get('FCM_SERVICE_ACCOUNT_JSON');
    const publicKey=Deno.env.get('VAPID_PUBLIC_KEY'),privateKey=Deno.env.get('VAPID_PRIVATE_KEY'),subject=Deno.env.get('VAPID_SUBJECT');
    const notification={title,body};
    let skipped=0;
    const jobs:Promise<unknown>[]=[];
    if(credentials&&android.data.length){
      const account=JSON.parse(credentials);
      const jwt=new JWT({email:account.client_email,key:account.private_key,scopes:['https://www.googleapis.com/auth/firebase.messaging']});
      const bearer=jwt.getAccessToken();
      for(const {token} of android.data)jobs.push((async()=>{
        const response=await fetch('https://fcm.googleapis.com/v1/projects/'+encodeURIComponent(account.project_id)+'/messages:send',{
          method:'POST',headers:{Authorization:'Bearer '+(await bearer).token,'Content-Type':'application/json'},
          body:JSON.stringify({message:{token,notification}})
        });
        await response.body?.cancel();
        if(!response.ok)throw Error('FCM failed');
      })());
    }else skipped+=android.data.length;
    for(const {endpoint,p256dh,auth} of browser.data){
      const url=new URL(endpoint);
      if(!publicKey||!privateKey||!subject||!['https://fcm.googleapis.com','https://updates.push.services.mozilla.com','https://web.push.apple.com'].includes(url.origin)){
        skipped++;continue;
      }
      jobs.push(webpush.sendNotification({endpoint,keys:{p256dh,auth}},JSON.stringify({notification}),{vapidDetails:{publicKey,privateKey,subject},TTL:3600}));
    }
    const results=await Promise.allSettled(jobs);
    const sent=results.filter(r=>r.status==='fulfilled').length;
    return reply(200,{ok:sent>0&&sent===results.length&&!skipped,sent,failed:results.length-sent,skipped});
  }catch{return reply(500,{error:'Unable to process notifications'});}
});
