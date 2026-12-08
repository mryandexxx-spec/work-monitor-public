// Static app shell only. Never intercept or persist GitHub API calls.
const CACHE='work-monitor-shell-0.5.0';
const scope=new URL(self.registration.scope);
const assets=['./index.html','./style.css?v=0.5.0','./src/app.mjs?v=0.5.0','./src/pilot-model.mjs?v=0.5.0','./src/session-registry.mjs?v=0.5.0','./src/github-actions.mjs?v=0.5.0','./src/watchdog.mjs?v=0.5.0','./icon.svg','./icon-192.png','./icon-512.png','./apple-touch-icon.png','./manifest.webmanifest'].map(p=>new URL(p,scope).href);
const index=assets[0],allowed=new Set(assets);
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);await cache.addAll(assets.map(u=>new Request(u,{cache:'reload',credentials:'omit'})));})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('work-monitor-shell-')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('message',event=>{if(event.data?.type==='ACTIVATE_UPDATE')event.waitUntil(self.skipWaiting());});
self.addEventListener('fetch',event=>{const r=event.request,u=new URL(r.url);if(r.method!=='GET'||u.origin!==scope.origin)return;
 const navigation=r.mode==='navigate'&&(u.pathname===scope.pathname||u.pathname===new URL(index).pathname);
 if(!navigation&&!allowed.has(u.href))return;
 event.respondWith((async()=>{const cache=await caches.open(CACHE);return await cache.match(navigation?index:u.href)??fetch(r);})());
});
