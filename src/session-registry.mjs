// Local registry only; no network, credentials or inferred Work telemetry.
import {advanceWatch} from './watchdog.mjs?v=0.5.0';
export const MAX_SESSIONS = 200;
const MAX_EXPORT = 16384;
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const SHA = /^[a-f0-9]{40}$/i;
const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const CHAT = /^https:\/\/chatgpt\.com\/(?:g\/[A-Za-z0-9_-]{1,160}\/)?c\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const EXPECT = ['unknown','working','waiting_ci','waiting_user','completed'];
const fail = message => { throw new TypeError(message); };
function strict(v, keys, label) {
  if (!v || typeof v !== 'object' || Object.getPrototypeOf(v)!==Object.prototype || Object.keys(v).some(k=>!keys.includes(k))) fail('invalid '+label);
  return v;
}
function label(v,max) {
  if(typeof v!=='string'||!v.trim()||v.trim().length>max||/[\u0000-\u001f\u007f]/.test(v)) fail('invalid label');
  return v.trim();
}
function positive(v) { if(!Number.isSafeInteger(v)||v<1) fail('invalid number');return v; }
function id(v) { if(typeof v!=='string'||!ID.test(v)) fail('invalid session id');return v.toLowerCase(); }
function date(v) { if(typeof v!=='string'||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v) fail('invalid UTC timestamp');return v; }
export function normalizeChatUrl(v) {
  if(v==null||v==='') return null;
  if(typeof v!=='string'||!CHAT.test(v)||!v.startsWith('https://chatgpt.com/')) fail('invalid conversation URL');
  return v;
}
function normalizeBinding(v) {
  if(v==null) return null;
  strict(v,['repository','visibility','prNumber','expectedHead','runId'],'binding');
  if(typeof v.repository!=='string'||!REPO.test(v.repository)||v.repository.split('/').some(s=>s==='.'||s==='..')) fail('invalid repository');
  if(!['public','private','unknown'].includes(v.visibility)) fail('repository visibility required');
  if(v.expectedHead!=null&&(typeof v.expectedHead!=='string'||!SHA.test(v.expectedHead))) fail('full head SHA required');
  return {repository:v.repository.toLowerCase(),visibility:v.visibility,prNumber:v.prNumber==null?null:positive(v.prNumber),expectedHead:v.expectedHead==null?null:v.expectedHead.toLowerCase(),runId:v.runId==null?null:positive(v.runId)};
}
function normalizeCheckpoint(v) {
  if(v==null) return {expectation:'unknown',recordedAt:null,nextAction:null};
  strict(v,['expectation','recordedAt','nextAction'],'checkpoint');
  if(!EXPECT.includes(v.expectation)) fail('invalid expectation');
  if(v.expectation!=='unknown'&&v.recordedAt==null) fail('checkpoint timestamp required');
  return {expectation:v.expectation,recordedAt:v.recordedAt==null?null:date(v.recordedAt),nextAction:v.nextAction==null||v.nextAction===''?null:label(v.nextAction,256)};
}
export function normalizeSession(input) {
  const v=strict(input,['project','task','chatUrl','binding','checkpoint'],'session');
  return {project:label(v.project,80),task:label(v.task,120),chatUrl:normalizeChatUrl(v.chatUrl),binding:normalizeBinding(v.binding),checkpoint:normalizeCheckpoint(v.checkpoint)};
}
export function observationTarget(input) {
  const b=normalizeBinding(input?.binding);
  return b?.visibility==='public'&&b.expectedHead&&b.runId?{repository:b.repository,runId:b.runId,expectedHead:b.expectedHead}:null;
}
export function sessionLinks(input) {
  const b=normalizeBinding(input?.binding),base=b?'https://github.com/'+b.repository:null;
  return {chat:normalizeChatUrl(input?.chatUrl),repository:base,pr:b?.prNumber?base+'/pull/'+b.prNumber:null,commit:b?.expectedHead?base+'/commit/'+b.expectedHead:null,ci:b?.runId?base+'/actions/runs/'+b.runId:null};
}
// Deliberately lossy: the portable file contains only counts, never labels, URLs,
// repo names, checkpoint text, IDs, SHA, timestamps or observations.
export function sanitizedExport(records) {
  if(!Array.isArray(records)||records.length>MAX_SESSIONS) fail('invalid registry size');
  const groups=new Map();
  for(const record of records){const p=label(record?.project,80);groups.set(p,(groups.get(p)??0)+1);}
  return JSON.stringify({format:'wm-sanitized-registry',version:1,groups:[...groups.values()]});
}
export function parseSanitizedImport(text) {
  if(typeof text!=='string'||text.length>MAX_EXPORT) fail('invalid import size');
  const v=strict(JSON.parse(text),['format','version','groups'],'import');
  if(v.format!=='wm-sanitized-registry'||v.version!==1||!Array.isArray(v.groups)||v.groups.length>MAX_SESSIONS) fail('unsupported import');
  let total=0;
  for(const n of v.groups){positive(n);total+=n;if(total>MAX_SESSIONS) fail('registry limit');}
  return v.groups.flatMap((n,i)=>Array.from({length:n},(_,j)=>normalizeSession({project:'Imported project '+(i+1),task:'Task '+(j+1)})));
}
function req(r) { return new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);}); }
function conflict(message) { const e=new Error(message);e.name='RegistryConflict';return e; }
export async function openRegistry({indexedDB=globalThis.indexedDB,dbName='work-monitor-registry-v1',now=()=>new Date().toISOString(),newId=()=>globalThis.crypto.randomUUID()}={}) {
  if(!indexedDB||typeof indexedDB.open!=='function') throw new Error('IndexedDB unavailable');
  const opening=indexedDB.open(dbName,2);
  opening.onupgradeneeded=()=>{const d=opening.result;if(!d.objectStoreNames.contains('sessions'))d.createObjectStore('sessions',{keyPath:'id'});if(!d.objectStoreNames.contains('watch'))d.createObjectStore('watch',{keyPath:'id'});};
  const db=await new Promise((resolve,reject)=>{opening.onsuccess=()=>resolve(opening.result);opening.onerror=()=>reject(opening.error);opening.onblocked=()=>{reject(new Error('registry upgrade blocked'));opening.onsuccess=()=>opening.result.close();};});
  db.onversionchange=()=>db.close();
  async function transaction(mode,action,withWatch=false) {
    const tx=db.transaction(withWatch?['sessions','watch']:['sessions'],mode),store=tx.objectStore('sessions'),watch=withWatch?tx.objectStore('watch'):null;
    const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error??new Error('registry transaction aborted'));});
    done.catch(()=>{});
    try{const value=await action(store,watch);await done;return value;}catch(error){try{tx.abort();}catch{}await done.catch(()=>{});throw error;}
  }
  function fresh(input) { const data=normalizeSession(input),stamp=date(now());return {...data,id:id(newId()),revision:1,createdAt:stamp,updatedAt:stamp}; }
  async function addMany(records) {
    return transaction('readwrite',async store=>{if(await req(store.count())+records.length>MAX_SESSIONS) throw conflict('registry limit');for(const r of records) await req(store.add(r));return records;});
  }
  async function current(store,key,revision) {
    const old=await req(store.get(id(key)));
    if(!old||old.revision!==positive(revision)) throw conflict('record missing or changed');
    return old;
  }
  const list=()=>transaction('readonly',store=>req(store.getAll()));
  return Object.freeze({
    list,
    get:key=>transaction('readonly',async store=>(await req(store.get(id(key))))??null),
    create:async input=>(await addMany([fresh(input)]))[0],
    update:async(key,revision,input)=>{const data=normalizeSession(input);return transaction('readwrite',async(store,watch)=>{const old=await current(store,key,revision);const next={...data,id:old.id,revision:positive(old.revision+1),createdAt:old.createdAt,updatedAt:date(now())};await req(store.put(next));const before=observationTarget(old),after=observationTarget(next);if(JSON.stringify(before)!==JSON.stringify(after))await req(watch.delete(old.id));return next;},true);},
    remove:(key,revision)=>transaction('readwrite',async(store,watch)=>{const old=await current(store,key,revision);await req(store.delete(old.id));await req(watch.delete(old.id));},true),
    clear:()=>transaction('readwrite',async(store,watch)=>{await req(store.clear());await req(watch.clear());},true),
    recordWatch:(key,revision,observation,clock=Date.now())=>transaction('readwrite',async(store,watch)=>{const row=await current(store,key,revision);const existing=await req(watch.get(row.id)),prior=existing?.value??null;const next=advanceWatch(row,observation,prior,clock);if(next&&next!==prior)await req(watch.put({id:row.id,value:next}));return next;},true),
    exportSanitized:async()=>sanitizedExport(await list()),
    importSanitized:async text=>addMany(parseSanitizedImport(text).map(fresh)),
    close:()=>db.close()
  });
}
