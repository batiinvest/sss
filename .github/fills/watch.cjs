'use strict';
const WebSocket = require('ws');
const {HttpsProxyAgent} = require('https-proxy-agent');
const {createHash} = require('node:crypto');
const https = require('node:https');
const {readFileSync} = require('node:fs');
const {setTimeout:wait} = require('node:timers/promises');
const env = process.env;
const api = 'https://xqqrxmxjvvzxcfxmqfks.supabase.co';
const apikey = readFileSync('js/config.js','utf8').match(/const SUPABASE_ANON\s*=\s*'([^']+)'/)[1];
const hash = s=>createHash('sha256').update(s).digest('hex');
const kst = ()=>new Date(Date.now()+9*3600000);
const open = ()=>kst().getUTCDay()%6!==0 && kst().getUTCHours()*60+kst().getUTCMinutes()>=538 &&
  kst().getUTCHours()*60+kst().getUTCMinutes()<940;
async function post(path,body,bearer){
  const res=await fetch(api+path,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{apikey,'Content-Type':'application/json',...(bearer?{Authorization:'Bearer '+bearer}:{})},
    body:JSON.stringify(body)});
  if(!res.ok)throw Error('database-'+res.status);
  return res.status===204?null:res.json();
}
function broker(agent,token){
  const params=new URLSearchParams({grant_type:'client_credentials',client_id:env.TOSS_CLIENT_ID,client_secret:env.TOSS_CLIENT_SECRET});
  return new Promise((resolve,reject)=>{
    const req=https.request('https://openapi.tossinvest.com'+(token?'/api/v1/accounts':'/oauth2/token'),{
      agent,method:token?'GET':'POST',signal:AbortSignal.timeout(12000),
      headers:token?{Authorization:'Bearer '+token}:{'Content-Type':'application/x-www-form-urlencoded'}
    },res=>{
      let data='';
      res.on('data',part=>{data+=part;if(data.length>65536)res.destroy(Error('size'))});
      res.on('error',reject);
      res.on('end',()=>{
        if(res.statusCode!==200)return reject(Error('broker-'+res.statusCode));
        try{resolve(JSON.parse(data))}catch{reject(Error('format'))}
      });
    });
    req.on('error',reject);
    req.end(token?undefined:params.toString());
  });
}
function listen(agent,token,seq,probe,signal,until){
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket('wss://openapi-ws.tossinvest.com/ws/v1',{agent,
      headers:{Authorization:'Bearer '+token},followRedirects:false,handshakeTimeout:12000,maxPayload:65536});
    const topic='personal:order:'+seq;
    let active=false,finished=false,checking=false,last=Date.now(),tail=Promise.resolve();
    function end(error){
      if(finished)return;
      finished=true;clearInterval(timer);ws.terminate();
      tail.then(()=>error?reject(error):resolve(),reject);
    }
    const timer=setInterval(async()=>{
      if(!active)return end(Error('ack-timeout'));
      if(!open()||Date.now()>until)return end();
      if(Date.now()-last>120000)return end(Error('stream-timeout'));
      if(checking)return;
      checking=true;
      try{
        ws.send('PING');
        await signal('pending'); // Keep an established account stream across idle periods.
      }catch{end(Error('read'))}finally{checking=false}
    },45000);
    ws.on('open',()=>ws.send(JSON.stringify([{type:'personal:order',codes:[seq]}])));
    const seen=new Set();
    ws.on('message',buf=>{
      last=Date.now();
      try{
        const m=JSON.parse(buf.toString());
        if(m.type==='error')return end(Error('stream-error'));
        if(m.type==='subscriptions'){
          if(!m.subscribed?.includes(topic))return end(Error('subscription-rejected'));
          active=true;
          console.log('Personal order subscription confirmed');
          if(probe)end();
        }
        const o=m.data?.order;
        if(active&&!probe&&m.topic===topic&&['PARTIAL_FILLED','FILLED','CANCELED','REJECTED','REPLACED'].includes(o?.status)&&o.currency==='KRW'&&typeof o.orderId==='string'){
          const id=hash('SSS:toss:v1:'+o.orderId).slice(0,32);
          const qty=o.execution?.filledQuantity, key=[id,o.status,qty].join(':');
          if(seen.has(key))return;
          seen.add(key);
          tail=tail.then(async()=>{
            for(const pause of [0,3400,5000,9000,15000]){
              if(pause)await wait(pause);
              if(await signal('fill',id,qty,o.status)!==false)break;
            }
          }).catch(()=>end(Error('notify')));
        }
      }catch{end(Error('format'))}
    });
    ws.on('error',()=>end(Error('stream-error')));
    ws.on('close',()=>end(Error('stream-closed')));
  });
}
async function main(){
  const probe=env.MODE==='probe', until=Date.now()+335*60000;
  if(!probe&&kst().getUTCHours()>=6&&kst().getUTCHours()<9&&kst().getUTCDay()%6!==0){
    const start=kst();
    start.setUTCHours(8,58,0,0);
    await wait(Math.max(0,start.getTime()-kst().getTime()));
  }
  if(!probe&&!open())return;
  const u=new URL(env.FIXIE_URL);
  if(!/^https?:$/.test(u.protocol)||u.username!=='fixie'||!/^[-a-z0-9]+\.usefixie\.com$/i.test(u.hostname))throw Error('proxy');
  u.protocol='https:';u.port='443';
  let session,expiry=0;
  async function signal(op,key,qty,status){
    if(Date.now()>expiry){
      session=await post('/auth/v1/token?grant_type='+(session?'refresh_token':'password'),session?
        {refresh_token:session.refresh_token}:{email:env.SSS_EMAIL.trim(),password:env.SSS_PASSWORD});
      expiry=Date.now()+(session.expires_in-180)*1000;
    }
    return post('/rest/v1/rpc/sss_fill_signal',{p:{op,key,qty,status}},session.access_token);
  }
  try{
    do{
      const account=await signal(probe?'probe':'connect');
      if(account){
        const agent=new HttpsProxyAgent(u.href);
        try{
          const token=(await broker(agent)).access_token;
          if(!token)throw Error('token');
          const {result}=await broker(agent,token);
          if(result?.length!==1||!Number.isInteger(result[0].accountSeq)||hash(String(result[0].accountNo))!==account)throw Error('account');
          try{await listen(agent,token,String(result[0].accountSeq),probe,signal,until)}
          catch(e){if(probe)throw e;console.warn('Stream interrupted; waiting for reserved reconnect')}
        }finally{agent.destroy()}
      }else if(probe)throw Error('quota');
      if(!probe)await wait(5000);
    }while(!probe&&open()&&Date.now()<until);
  }finally{
    if(session)await post('/auth/v1/logout?scope=local',{},session.access_token).catch(()=>{});
  }
}
module.exports={listen};
if(require.main===module)main().catch(e=>{
  console.error(/^(database-\d+|broker-\d+|subscription-rejected|stream-error|stream-closed|ack-timeout|quota|account|format)$/.test(e.message)?e.message:'listener-failed');
  process.exitCode=1;
});
