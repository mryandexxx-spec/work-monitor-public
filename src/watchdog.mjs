// Conservative checkpoint watchdog. No inference of live Work state.
export const FOLLOWUP_MS=10*60*1000;
export const FRESH_MS=5*60*1000;
const sha=/^[a-f0-9]{40}$/;
const time=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v?Date.parse(v):NaN;
const integer=v=>Number.isSafeInteger(v)&&v>0;
const terminal=new Set(['success','failure','timed_out','startup_failure','cancelled','action_required']);
const ongoing=new Set(['queued','in_progress','waiting','requested','pending']);
function identity(record,observation,now) {
 const b=record?.binding,c=observation?.ci;
 if(!b||b.visibility!=='public'||!c||c.availability!=='verified'||typeof b.repository!=='string'||!integer(b.runId)||!sha.test(b.expectedHead??''))return null;
 if(c.repository!==b.repository||c.runId!==b.runId||c.expectedHead!==b.expectedHead||c.actualHead!==b.expectedHead||c.evidenceUrl!=='https://github.com/'+b.repository+'/actions/runs/'+b.runId)return null;
 const checked=time(c.checkedAt);
 if(!Number.isFinite(now)||!Number.isFinite(checked)||checked>now||now-checked>FRESH_MS||!integer(observation.runAttempt))return null;
 return {repository:b.repository,runId:b.runId,expectedHead:b.expectedHead,attempt:observation.runAttempt,checkedAt:c.checkedAt};
}
function matching(a,b){return !!a&&!!b&&a.repository===b.repository&&a.runId===b.runId&&a.expectedHead===b.expectedHead&&a.attempt===b.attempt;}
function validPrior(prior,id){return matching(prior,id)&&Number.isFinite(time(prior.checkedAt))&&(prior.firstSeenAt===null||Number.isFinite(time(prior.firstSeenAt))&&time(prior.firstSeenAt)<=time(prior.checkedAt))&&(prior.conclusion===null||terminal.has(prior.conclusion));}
// Persist only timing metadata, not the full HTTP observation. A rerun,
// nonterminal state or changed conclusion starts a new timing window.
export function advanceWatch(record,observation,prior=null,now=Date.now()){
 const id=identity(record,observation,now);
 if(!id)return prior;
 const c=observation.ci;
 const isTerminal=c.status==='completed'&&terminal.has(c.conclusion);
 if(!isTerminal&&!ongoing.has(c.status)&&c.status!=='completed')return prior;
 if(prior&&prior.repository===id.repository&&prior.runId===id.runId&&prior.expectedHead===id.expectedHead){
   // Older run attempts / out-of-order observations must not rewind the clock.
   if(integer(prior.attempt)&&prior.attempt>id.attempt)return prior;
   if(validPrior(prior,id)&&time(prior.checkedAt)>=time(id.checkedAt))return prior;
 }
 const continuing=isTerminal&&validPrior(prior,id)&&prior.conclusion===c.conclusion&&prior.firstSeenAt!==null;
 return {...id,conclusion:isTerminal?c.conclusion:null,firstSeenAt:isTerminal?(continuing?prior.firstSeenAt:id.checkedAt):null};
}
// A warning means only that an explicitly expected follow-up has not
// been recorded since a verified CI result. Never report a proven hang.
export function followupSignal(record,observation,watch,now=Date.now(),threshold=FOLLOWUP_MS){
 if(record?.checkpoint?.expectation!=='waiting_ci')return null;
 if(!Number.isSafeInteger(threshold)||threshold<60000)return null;
 const id=identity(record,observation,now),c=observation?.ci;
 if(!id||c.status!=='completed'||!terminal.has(c.conclusion)||!validPrior(watch,id)||watch.conclusion!==c.conclusion||watch.checkedAt!==id.checkedAt||watch.firstSeenAt===null)return null;
 const checkpoint=time(record.checkpoint.recordedAt),first=time(watch.firstSeenAt);
 if(!Number.isFinite(checkpoint)||checkpoint>now||first>now)return null;
 const elapsed=now-Math.max(checkpoint,first);
 if(elapsed<threshold)return null;
 return {code:'FOLLOWUP_OVERDUE',elapsedMinutes:Math.floor(elapsed/60000),firstSeenAt:watch.firstSeenAt,conclusion:c.conclusion};
}
// Use an adaptive foreground-only cadence to stay below the per-instance
// 48/hour API budget, leaving some room for manual requests.
export function foregroundInterval(publicBindings){
 if(!Number.isSafeInteger(publicBindings)||publicBindings<1)return Infinity;
 return Math.max(FRESH_MS,Math.ceil(publicBindings*3600000/40/1000)*1000);
}
