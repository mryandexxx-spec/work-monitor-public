import {normalizeSession,observationTarget} from './session-registry.mjs?v=0.4.0';
const runPattern=/^https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})\/actions\/runs\/([1-9]\d*)$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const validDate=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
export function parseRunUrl(url){
 const m=typeof url==='string'?runPattern.exec(url):null;
 if(!m||m[0]!==url||m.slice(1,3).some(x=>x==='.'||x==='..')||!Number.isSafeInteger(Number(m[3])))throw new TypeError('Нужна точная HTTPS-ссылка на запуск GitHub Actions без параметров.');
 return {repository:(m[1]+'/'+m[2]).toLowerCase(),runId:Number(m[3])};
}
export function publicInput({url,expectedHead,prNumber,expectation,confirmed},stamp){
 if(confirmed!==true)throw new TypeError('Подтверди, что данные публичные.');
 const {repository,runId}=parseRunUrl(url);
 if(typeof expectedHead!=='string'||!/^[a-f0-9]{40}$/i.test(expectedHead)||expectedHead.length!==40)throw new TypeError('Введи полный SHA из 40 символов.');
 const pr=prNumber===''||prNumber==null?null:Number(prNumber);
 if(pr!==null&&(!Number.isSafeInteger(pr)||pr<1||!/^[1-9]\d*$/.test(String(prNumber))))throw new TypeError('Некорректный номер PR.');
 if(!validDate(stamp))throw new TypeError('Некорректная дата отметки.');
 return normalizeSession({project:repository.slice(0,80),task:'CI #'+runId,binding:{repository,visibility:'public',runId,expectedHead,prNumber:pr},checkpoint:{expectation,recordedAt:expectation==='unknown'?null:stamp,nextAction:null}});
}
export function readPublicRecord(record){
 try{
 if(!record||typeof record!=='object'||typeof record.id!=='string'||!uuid.test(record.id)||!Number.isSafeInteger(record.revision)||record.revision<1||!validDate(record.createdAt)||!validDate(record.updatedAt))return null;
 const n=normalizeSession({project:record.project,task:record.task,chatUrl:record.chatUrl,binding:record.binding,checkpoint:record.checkpoint});
 if(n.chatUrl||n.checkpoint.nextAction)return null;
 if(n.binding){
 if(n.binding.visibility!=='public'||!n.binding.runId||!n.binding.expectedHead||n.project!==n.binding.repository.slice(0,80)||n.task!=='CI #'+n.binding.runId)return null;
 }else if(!/^Imported project [1-9]\d*$/.test(n.project)||!/^Task [1-9]\d*$/.test(n.task)||n.checkpoint.expectation!=='unknown'||n.checkpoint.recordedAt)return null;
 return {...n,id:record.id,revision:record.revision,createdAt:record.createdAt,updatedAt:record.updatedAt};
 }catch{return null;}
}
const checkpoints={unknown:'Не указана',working:'Работа отмечена',waiting_ci:'Ожидался CI',waiting_user:'Ожидалось согласование',completed:'Завершение отмечено'};
export const checkpointLabel=v=>Object.hasOwn(checkpoints,v)?checkpoints[v]:checkpoints.unknown;
export const attention=v=>!['PASS','RUNNING','QUEUED'].includes(v);

// In-memory evidence must never survive a changed binding, including another tab's edit.
export function observationMatches(record,ci){
 if(!record||!ci)return false;
 try{const t=observationTarget(record);return !!t&&t.repository===ci.repository&&t.runId===ci.runId&&t.expectedHead===ci.expectedHead;}catch{return false;}
}
