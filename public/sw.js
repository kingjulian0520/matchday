// Keeps one copy of the site on the phone: it opens without a connection, and a slow connection gets the saved page after 2.5 seconds. Scores are never saved here.
const V='3a161ed444',C='matchday-'+V,CORE=['/','/app.'+V+'.js','/geist.woff2','/board.woff2','/motion.8bd6b68578.js','/icon-192.png','/manifest.webmanifest'];
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.addAll(CORE)))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(L=>Promise.all(L.filter(k=>k!=C).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
const save=(k,r)=>{if(r.ok){const c=r.clone();return caches.open(C).then(x=>x.put(k,c)).then(()=>r)}return r},saved=k=>caches.match(k,{ignoreSearch:true});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!='GET'||u.origin!=location.origin||u.pathname.startsWith('/api/'))return;
 if(e.request.mode=='navigate'){const net=fetch(e.request).then(r=>save('/',r));e.waitUntil(net.catch(()=>{}));e.respondWith(Promise.race([net,new Promise((_,no)=>setTimeout(no,2500))]).catch(()=>saved('/').then(r=>r||net)));return}
 if(/^\/(app|motion|scroll|coin)\.|\.(woff2|png)$/.test(u.pathname)){e.respondWith(saved(e.request).then(r=>r||fetch(e.request).then(r=>save(e.request,r))));return}
 e.respondWith(fetch(e.request).then(r=>save(e.request,r)).catch(()=>saved(e.request).then(r=>r||Response.error())))});
self.addEventListener('push',e=>{let m={};try{m=e.data.json()}catch{}e.waitUntil(self.registration.showNotification(m.title||'Matchday',{body:m.body||'',tag:m.tag,icon:'/icon-192.png',badge:'/icon-192.png',data:{url:m.url||'/#scores/fav'}}))});
self.addEventListener('notificationclick',e=>{e.notification.close();const u=new URL(e.notification.data?.url||'/',location.origin).href;e.waitUntil(self.clients.matchAll({type:'window'}).then(L=>L[0]?L[0].navigate(u).then(c=>(c||L[0]).focus()):self.clients.openWindow(u)))});
