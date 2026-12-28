const APP_VERSION = '20261221.8';
const CACHE_NAME = `sss-pwa-v${APP_VERSION}` + "-notice5-ui42cb3ae09cc8";
const STYLE_URL = `./css/style.css?v=${APP_VERSION}`;

const APP_SHELL = [
  './',
  './app.html',
  './index.html',
  './picks.html',
  './top-picks.html',
  './js/top-picks.js',
  './js/notice-policy.js',
  './js/study-tools.js',
  './js/mobile-actions.js',
  './js/notice-copy.js',
  './mobile-actions.css',
  './trade.html',
  './members.html',
  './settle.html',
  './admin.html',
  './corporate-actions.html',
  './fees.html',
  './more.html',
  './mypage.html',
  './presentations.html',
  './schedule-calendar.html',
  './schedule-order.html',
  './offline.html',
  './manifest.webmanifest',
  './assets/sss-loading.svg?v=20261221.6',
  './assets/sss-b3-180.png',
  './assets/sss-b3-512.png',
  './assets/sss-b3-192.png',
  STYLE_URL,
  './js/config.js',
  './js/db.js',
  './js/corporate-actions-service.js',
  './js/corporate-actions-page.js',
  './js/utils/corporate-actions.js',
  './js/fees-auto.js',
  './js/modal-pick.js',
  './js/modal-pres.js',
  './js/schedule-shared.js',
  './js/pwa.js',
  './js/services/price-service.js',
  './js/utils/presentation.js',
  './js/utils/portfolio.js',
  './js/utils/returns.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(["./offline.html","./assets/sss-b3-180.png","./assets/sss-b3-512.png"]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith("sss-pwa-v") && key !== CACHE_NAME).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (!url.href.startsWith(self.registration.scope)) return;
  if (request.mode === 'navigate') {
    event.respondWith(
      // Revalidate HTML so a new shell never reuses an outdated tab document.
      fetch(request,{cache:'no-cache'}).catch(() => caches.match('./offline.html'))
    );
    return;
  }

  if (!['style','script','image','font','manifest'].includes(request.destination)) return;
  if (url.search && !/^\?v=[a-z0-9.-]+$/i.test(url.search)) return;
  if(request.destination==='script' && url.search && request.cache!=='reload' && request.cache!=='no-store'){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE_NAME);
      const hit=await cache.match(request);
      if(hit)return hit;
      const response=await fetch(request);
      if(response.ok && /javascript/i.test(response.headers.get('content-type')||'')){
        await cache.put(request,response.clone()).catch(()=>{});
      }
      return response;
    })());
    return;
  }
  if (request.destination==='manifest'||request.destination==='script') {
    event.respondWith(fetch(request).then(response=>{
      if(response.ok){const copy=response.clone();caches.open(CACHE_NAME).then(cache=>cache.put(request,copy)).catch(()=>{});}
      return response;
    }).catch(()=>caches.match(request)));
    return;
  }
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || network;
    })
  );
});

// Store only the count. A foreground refresh replaces the estimate with the server value.
let badgeQueue=Promise.resolve();
function syncBadge(value) {
  const work=async()=>{
    const nav=self.navigator;
    if (!nav?.setAppBadge) return;
    const key=new URL('unread-count',self.registration.scope).href;
    let count=value, store;
    try {
      store=await caches.open('sss-notice-count');
      if (count===undefined) {
        const last=await store.match(key);
        count=(last?Number(await last.text())||0:0)+1;
      }
      await store.put(key,new Response(String(count)));
    } catch {}
    if (count===0) await nav.clearAppBadge();
    else await nav.setAppBadge(count||1);
  };
  badgeQueue=badgeQueue.then(work).catch(()=>{});
  return badgeQueue;
}
self.addEventListener('message',event=>{
  const msg=event.data;
  if (msg?.type==='sss-unread' && Number.isSafeInteger(msg.count) && msg.count>=0)
    event.waitUntil(syncBadge(msg.count));
});

// Web Push requires visible notifications. Quiet hours mute sound and vibration only.
function isQuietTime(pref,kind,now=new Date()){
  if(!pref?.enabled)return false;
  if(pref.except&&['rejected','sync_alert','price_alert'].includes(kind))return false;
  const {from,until}=pref;
  const valid=value=>/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  if(!valid(from)||!valid(until)||from===until)return false;
  const time=[now.getHours(),now.getMinutes()].map(v=>String(v).padStart(2,'0')).join(':');
  return from<until?time>=from&&time<until:time>=from||time<until;
}
async function quietOptions(kind){
  try{
    const store=await caches.open('sss-notice-preferences');
    const saved=await store.match(new URL('quiet-hours',self.registration.scope).href);
    if(saved&&isQuietTime(await saved.json(),kind))return {silent:true};
  }catch{}
  return {};
}
// Only opted-in devices receive a server-formatted detail.
async function recordTestPush(){
  const at=Date.now();
  try{
    const cache=await caches.open('sss-notice-preferences');
    await cache.put(new URL('last-test-push',self.registration.scope).href,new Response(String(at)));
  }catch{}
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  for(const client of windows)client.postMessage({type:'sss-test-push',at});
}
self.addEventListener('push',event=>{
  let data={};
  try{data=event.data.json()}catch{}
  const study=String(data.kind).startsWith('study_');
  const messages={study_day:'내일 스터디 일정이 있습니다. 시간과 장소를 확인하세요.',study_soon:'스터디 일정이 2시간 후에 시작됩니다.',study_test:'[테스트] 일정 알림 수신 확인입니다. 실제 일정 알림이 아닙니다.'};
  const body=study?messages[data.kind]:({pending:'새 매매 주문이 있습니다.',approved:'주문 처리가 시작되었습니다. 접수·체결 여부를 확인하세요.',rejected:'신청이 반려되었습니다.',filled:'체결 내역이 확인되었습니다.',closed:'신청이 종료되었습니다.'})[data.kind]||'매매 주문 내역을 확인하세요.';
  const id=/^[a-f0-9-]{36}$/.test(data.request)?data.request:'';
  event.waitUntil(Promise.all([
    ...(data.kind==='study_test'?[recordTestPush()]:[syncBadge()]),
    quietOptions(data.kind).then(options=>self.registration.showNotification(data.detail?.title||(study?'SSS · 일정 알림':'SSS · 매매 알림'),{...options,body:data.detail?.body||body,icon:'./assets/sss-b3-180.png',tag:'sss-'+(study?data.kind+'-':'')+id,data:{id,study,kind:data.kind}})),
    self.clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>list.forEach(c=>c.postMessage('sss-notices')))
  ]));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const id=event.notification.data?.id;
  const url=new URL('app.html',self.registration.scope);
  const kind=event.notification.data?.kind;
  if (/^[a-f0-9-]{36}$/.test(id) && /^[a-z_]{1,24}$/.test(kind)) url.searchParams.set('openedNotice',kind+'.'+id);
  url.hash=kind==='broadcast'?'home':['study_assigned','study_week','study_three'].includes(kind)?'presentations?view=prepare&schedule='+encodeURIComponent(id):kind==='sync_alert'?'members?reconcile=1':kind==='signup'?'admin':['sync_alert','price_alert'].includes(kind)?'admin?view=history':kind==='study_cancel'?'schedule-calendar':event.notification.data?.study?'schedule-calendar'+(/^[a-f0-9-]{36}$/.test(id)?'?schedule='+id:''):['filled','partial'].includes(kind)?'members?view=trades':'members?desk=1'+(/^[a-f0-9-]{36}$/.test(id)?'&notice='+id:'');
  event.waitUntil(self.clients.openWindow(url.href));
});
