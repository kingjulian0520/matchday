// Always load the newest site; use the saved copy only when offline. Scores are never saved here.
const C='matchday-22';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{if(e.request.method!='GET'||new URL(e.request.url).origin!=location.origin||new URL(e.request.url).pathname.startsWith('/api/'))return;
 e.respondWith(fetch(e.request).then(r=>{if(r.ok){const c=r.clone();e.waitUntil(caches.open(C).then(x=>x.put(e.request,c)))}return r}).catch(()=>caches.match(e.request).then(r=>r||Response.error())))});
self.addEventListener('push',e=>{let m={};try{m=e.data.json()}catch{}e.waitUntil(self.registration.showNotification(m.title||'Matchday',{body:m.body||'',tag:m.tag,icon:'/icon-192.png',data:{url:m.url||'/#scores/fav'}}))});
self.addEventListener('notificationclick',e=>{e.notification.close();const u=new URL(e.notification.data?.url||'/',location.origin).href;e.waitUntil(self.clients.matchAll({type:'window'}).then(L=>L[0]?L[0].navigate(u).then(c=>(c||L[0]).focus()):self.clients.openWindow(u)))});
