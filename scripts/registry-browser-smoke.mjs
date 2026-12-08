// Run only on a runner with an installed Chromium/Chrome; no browser downloads.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn,spawnSync} from 'node:child_process';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
const paths={'/scripts/registry-smoke.html':['text/html','./registry-smoke.html'],'/src/session-registry.mjs':['text/javascript','../src/session-registry.mjs'],'/src/watchdog.mjs':['text/javascript','../src/watchdog.mjs']};
const server=createServer(async(req,res)=>{const entry=paths[new URL(req.url,'http://localhost').pathname];if(!Array.isArray(entry)){res.writeHead(404).end();return;}try{res.writeHead(200,{'Content-Type':entry[0],'Cache-Control':'no-store'});res.end(await readFile(new URL(entry[1],import.meta.url)));}catch{res.end();}});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms=15000){const end=Date.now()+ms;while(Date.now()<end){try{const v=await fn();if(v)return v;}catch{}await sleep(100);}throw new Error('browser smoke timed out');}
const chrome=process.env.CHROME_BIN??['google-chrome','chromium','chromium-browser'].find(x=>spawnSync('which',[x]).status===0);
assert.ok(chrome,'installed Chrome required');
const dir=await mkdtemp(join(tmpdir(),'wm-registry-'));
let child,ws,browserStderr='';
try{
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port+'/scripts/registry-smoke.html';
 child=spawn(chrome,['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-background-networking','--no-first-run','--remote-debugging-port=0','--user-data-dir='+dir,url],{stdio:['ignore','ignore','pipe']});
 child.on('error',e=>{browserStderr+=String(e);});child.stderr?.on('data',d=>{browserStderr=(browserStderr+String(d)).slice(-6000);});
 const port=await until(async()=>Number((await readFile(join(dir,'DevToolsActivePort'),'utf8')).split('\n')[0]),20000);
 const page=await until(async()=>(await (await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(1000)})).json()).find(x=>x.type==='page'&&x.url===url));
 ws=new WebSocket(page.webSocketDebuggerUrl);await Promise.race([once(ws,'open'),sleep(3000).then(()=>{throw new Error('CDP connection timeout');})]);
 let seq=0;
 function evaluate(){return new Promise((resolve,reject)=>{const id=++seq;const timeout=setTimeout(()=>{ws.removeEventListener('message',onMessage);reject(new Error('CDP timeout'));},1000);function onMessage(e){const data=JSON.parse(e.data);if(data.id!==id)return;clearTimeout(timeout);ws.removeEventListener('message',onMessage);resolve(data.result?.result?.value);}ws.addEventListener('message',onMessage);ws.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression:"document.querySelector('#result')?.textContent",returnByValue:true}}));});}
 const verdict=await until(async()=>{const v=await evaluate();return v&&v!=='RUNNING'?v:null;});
 assert.equal(verdict,'PASS');console.log('IndexedDB browser smoke PASS (CRUD, reload, conflicts, atomic import, clear)');
}catch(error){console.error('Chrome startup/diagnostic:',browserStderr||'(no stderr)');throw error;}finally{ws?.close();if(child&&child.exitCode===null){child.kill('SIGTERM');await Promise.race([once(child,'exit'),sleep(2000)]);if(child.exitCode===null)child.kill('SIGKILL');}server.close();await rm(dir,{recursive:true,force:true,maxRetries:3}).catch(()=>{});}
