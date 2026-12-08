// Real browser smoke with a synthetic HTTP response; no real user data.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn,spawnSync} from 'node:child_process';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
const files={'index.html':'text/html','style.css':'text/css','src/app.mjs':'text/javascript','src/pilot-model.mjs':'text/javascript','src/session-registry.mjs':'text/javascript','src/github-actions.mjs':'text/javascript','src/watchdog.mjs':'text/javascript','sw.js':'text/javascript','manifest.webmanifest':'application/manifest+json','icon.svg':'image/svg+xml','icon-192.png':'image/png','icon-512.png':'image/png','apple-touch-icon.png':'image/png'};
let update=false;
const server=createServer(async(req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname, prefix='/work-monitor/';
 if(!pathname.startsWith(prefix)){res.writeHead(404).end();return;}
 const file=pathname.slice(prefix.length)||'index.html';
 if(!Object.hasOwn(files,file)){res.writeHead(404).end();return;}
 try{
 let body=await readFile(new URL('../'+file,import.meta.url));
 if(file==='sw.js'&&update)body=body.toString().replace('work-monitor-shell-0.5.0','work-monitor-shell-smoke-update');
 res.writeHead(200,{'Content-Type':files[file],'Cache-Control':'no-store'});res.end(body);
 }catch{res.writeHead(404).end();}
});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,description,ms=20000){const end=Date.now()+ms;while(Date.now()<end){try{const v=await fn();if(v)return v;}catch{}await sleep(100);}throw new Error('timeout: '+description);}
const chrome=process.env.CHROME_BIN??['google-chrome','chromium','chromium-browser'].find(x=>spawnSync('which',[x]).status===0);
assert.ok(chrome,'installed Chrome required');
const dir=await mkdtemp(join(tmpdir(),'wm-pwa-'));let child,ws,browserStderr='';
try{
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port+'/work-monitor/';
 child=spawn(chrome,['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-background-networking','--no-first-run','--remote-debugging-port=0','--user-data-dir='+dir,'about:blank'],{stdio:['ignore','ignore','pipe']});child.on('error',e=>{browserStderr+=String(e);});child.stderr?.on('data',d=>{browserStderr=(browserStderr+String(d)).slice(-6000);});
 const port=await until(async()=>Number((await readFile(join(dir,'DevToolsActivePort'),'utf8')).split('\n')[0]),'CDP port',20000);
 const page=await until(async()=>(await(await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(1000)})).json()).find(x=>x.type==='page'),'CDP page');
 ws=new WebSocket(page.webSocketDebuggerUrl);await Promise.race([once(ws,'open'),sleep(3000).then(()=>{throw new Error('CDP connection timeout');})]);
 let seq=0;const pending=new Map(),errors=[];
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);clearTimeout(p.timer);if(m.error)p.reject(new Error(m.error.message));else p.resolve(m.result);}});
 function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout '+method));},10000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});}
 async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text);return r.result?.value;}
 const ready=()=>until(()=>evaluate("document.querySelector('#add')?.disabled===false&&document.querySelectorAll('.card').length>=1"),'app ready');
 const click=id=>evaluate("document.getElementById("+JSON.stringify(id)+").click()");
 const check=async(expression,msg)=>assert.equal(await evaluate(expression),true,msg);
 const wait=(expression,msg)=>until(()=>evaluate(expression),msg);
 await send('Page.enable');await send('Runtime.enable');await send('Network.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:393,height:852,deviceScaleFactor:2,mobile:true});
 await send('Page.addScriptToEvaluateOnNewDocument',{source:"window.__wmClockOffset=0;const actualNow=Date.now.bind(Date);Date.now=()=>actualNow()+window.__wmClockOffset;const nativeFetch=window.fetch.bind(window);window.fetch=(url,init)=>{if(String(url).startsWith('https://api.github.com/')){if(!navigator.onLine)return Promise.reject(new Error('offline'));if(String(url)!=='https://api.github.com/repos/example-owner/example-repository/actions/runs/123456'||init.method!=='GET'||init.credentials!=='omit'||init.headers.Authorization)throw new Error('unexpected API request');return Promise.resolve(new Response(JSON.stringify({id:123456,repository:{full_name:'example-owner/example-repository'},head_sha:'a'.repeat(40),status:'completed',conclusion:'success',run_attempt:1,updated_at:'2026-01-01T10:00:00Z'})));}return nativeFetch(url,init);};window.confirm=()=>true;"});
 await send('Page.navigate',{url});await ready();
 await check("document.querySelectorAll('.card').length===3&&document.querySelector('#data-label').textContent.includes('Демо')&&[...document.querySelectorAll('.status')].every(x=>x.textContent.startsWith('ДЕМО'))",'demo is distinctly labelled');
 await check("document.documentElement.scrollWidth<=document.documentElement.clientWidth&&document.body.scrollHeight<=window.innerHeight+2&&document.querySelector('main').scrollHeight>document.querySelector('main').clientHeight",'mobile internal scroll only');
 await click('show-registry');await check("!document.querySelector('#empty').hidden&&document.querySelector('#metric-pass').textContent==='0'",'empty real registry not demo pass');
 await click('add');
 const fill=sha=>evaluate("document.querySelector('#run-url').value='https://github.com/example-owner/example-repository/actions/runs/123456';document.querySelector('#head-sha').value="+JSON.stringify(sha)+";document.querySelector('#pr-number').value='17';document.querySelector('#expectation').value='waiting_ci';document.querySelector('#public-confirm').checked=true;document.querySelector('#session-form').requestSubmit()");
 await fill('b'.repeat(40));await wait("document.querySelector('#form-error').textContent.includes('Коммит не совпадает')&&!document.querySelector('#save-session').disabled",'mismatch rejected');
 await check("document.querySelector('#registry-count').textContent==='0'&&document.querySelector('#editor').open",'wrong SHA not stored');
 await fill('a'.repeat(40));await wait("document.querySelector('#registry-count').textContent==='1'&&!document.querySelector('#editor').open&&document.querySelector('.status').textContent==='CI · PASS'&&!document.querySelector('#add').disabled",'exact CI saved');
 await check("document.querySelector('.card').textContent.includes('Неизвестно · нет телеметрии')&&document.querySelector('.card a[href$=\"/pull/17\"]')!==null",'Work unknown, exact links');
 await check("!document.querySelector('.followup')",'no instant overdue warning');
 await evaluate('window.__wmClockOffset=11*60000');await click('refresh');
 await wait("!!document.querySelector('.followup')&&document.querySelector('#metric-attention').textContent==='1'&&!document.querySelector('#refresh').disabled",'verified terminal CI follow-up overdue');
 await check("document.querySelector('.status').textContent==='CI · PASS'&&document.querySelector('.card').textContent.includes('Неизвестно · нет телеметрии')",'green CI and unknown Work remain separate');
 await evaluate("document.querySelector('.mark-progress').click()");await wait("!document.querySelector('.followup')&&document.querySelector('.card').textContent.includes('Работа отмечена')&&!document.querySelector('#refresh').disabled",'manual checkpoint clears warning');
 await evaluate("document.querySelector('.card-foot button').click();document.querySelector('#expectation').value='waiting_user';document.querySelector('#session-form').requestSubmit()");
 await wait("!document.querySelector('#editor').open&&document.querySelector('.card').textContent.includes('Ожидалось согласование')&&!document.querySelector('#add').disabled",'edit manual checkpoint');
 await wait("!!navigator.serviceWorker.controller",'service worker controls app');
 await check("navigator.serviceWorker.controller.scriptURL.endsWith('/work-monitor/sw.js')",'scoped worker');
 await send('Page.reload',{ignoreCache:false});await wait("document.querySelector('#registry-count')?.textContent==='1'&&document.querySelector('.status')?.textContent==='CI · PASS'&&!document.querySelector('#add')?.disabled",'reopen persistence and refresh');
 await check("document.querySelector('.card').textContent.includes('Ожидалось согласование')",'checkpoint persisted');
 await send('Emulation.setDeviceMetricsOverride',{width:852,height:393,deviceScaleFactor:2,mobile:true});
 await check("document.documentElement.scrollWidth<=document.documentElement.clientWidth&&document.body.scrollHeight<=window.innerHeight+2",'landscape fits shell');
 await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
 await send('Page.reload',{ignoreCache:false});await wait("document.querySelector('#registry-count')?.textContent==='1'&&document.querySelector('.status')?.textContent==='CI · UNKNOWN'&&!document.querySelector('#add')?.disabled",'offline shell and no stale green');
 await send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
 await click('refresh');await wait("document.querySelector('.status')?.textContent==='CI · PASS'&&!document.querySelector('#refresh')?.disabled",'online recovery');
 await evaluate("caches.open('unrelated-project-smoke')");
 update=true;
 await evaluate("navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)");
 await wait("!document.querySelector('#update-bar')?.hidden",'new worker offered');
 await click('apply-update');await wait("document.querySelector('#registry-count')?.textContent==='1'&&!document.querySelector('#add')?.disabled&&document.querySelector('.status')?.textContent==='CI · PASS'&&document.querySelector('#update-bar')?.hidden",'update reload preserves registry');
 await check("caches.keys().then(keys=>keys.includes('unrelated-project-smoke')&&keys.includes('work-monitor-shell-smoke-update')&&!keys.includes('work-monitor-shell-0.5.0'))",'only own old cache deleted');
 await evaluate("document.querySelector('.card-foot button').click();document.querySelector('#delete-session').click()");
 await wait("document.querySelector('#registry-count')?.textContent==='0'&&!document.querySelector('#editor').open",'delete local record');
 assert.deepEqual(errors,[],'no unhandled browser exceptions');
 console.log('PWA browser smoke PASS: mobile/landscape, separate demo, exact CI, CRUD, persistence, offline, update and cache isolation');
}catch(error){console.error('Chrome startup/diagnostic:',browserStderr||'(no stderr)');throw error;}finally{ws?.close();if(child&&child.exitCode===null){child.kill('SIGTERM');await Promise.race([once(child,'exit'),sleep(2000)]);if(child.exitCode===null)child.kill('SIGKILL');}server.close();await rm(dir,{recursive:true,force:true,maxRetries:3}).catch(()=>{});}
