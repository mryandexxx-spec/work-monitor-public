// Read-only public GitHub Actions source. No credentials or live Work claims.
const STATUSES = new Set(['queued','in_progress','completed','waiting','requested','pending']);
const SHA = /^[a-f0-9]{40}$/i;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const HOUR = 3600000;
const iso = ms => new Date(ms).toISOString();
const copy = value => structuredClone(value);
function identity({repository, runId, expectedHead} = {}) {
  if (typeof repository !== 'string' || !REPO.test(repository) || repository.split('/').some(s => s === '.' || s === '..') || !Number.isSafeInteger(runId) || runId < 1 || typeof expectedHead !== 'string' || !SHA.test(expectedHead)) throw new TypeError('exact repository, run ID and full head SHA required');
  return {repository:repository.toLowerCase(),runId,expectedHead:expectedHead.toLowerCase()};
}
const link = t => `https://github.com/${t.repository}/actions/runs/${t.runId}`;
const result = (t, availability, reason, extra = {}) => ({ci:{availability,...t},reason,...extra});
function retryTime(headers, now, fallback) {
  const raw = headers.get('retry-after');
  const delay = raw && /^\d+$/.test(raw) ? now + Number(raw)*1000 : Date.parse(raw ?? '');
  const reset = headers.get('x-ratelimit-remaining') === '0' ? Number(headers.get('x-ratelimit-reset'))*1000 : 0;
  return Math.max(now+fallback,Number.isFinite(delay)?delay:0,Number.isFinite(reset)?reset:0);
}
export function classifyCI(ci, now = Date.now(), maxAgeMs = 300000) {
  if (!ci || ci.availability === 'unknown' || ci.availability === 'unavailable') return 'UNKNOWN';
  if (ci.availability === 'no_run') return 'NO_RUN';
  if (ci.availability === 'mismatch') return 'MISMATCH';
  if (ci.availability === 'stale') return 'STALE';
  if (ci.availability !== 'verified' || ci.expectedHead !== ci.actualHead || ci.evidenceUrl !== link(ci)) return 'UNKNOWN';
  try { identity(ci); } catch { return 'UNKNOWN'; }
  const age = now-Date.parse(ci.checkedAt);
  if (!Number.isFinite(age) || age < 0 || age > maxAgeMs) return 'STALE';
  if (ci.status === 'in_progress') return 'RUNNING';
  if (['queued','waiting','requested','pending'].includes(ci.status)) return 'QUEUED';
  if (ci.status !== 'completed') return 'UNKNOWN';
  const labels={success:'PASS',failure:'FAIL',timed_out:'FAIL',cancelled:'CANCELLED',skipped:'SKIPPED',neutral:'NEUTRAL',action_required:'ACTION_REQUIRED',stale:'STALE',startup_failure:'FAIL'};
  return Object.hasOwn(labels,ci.conclusion)?labels[ci.conclusion]:'UNKNOWN';
}
export function createGitHubActionsSource({fetchImpl=globalThis.fetch,now=Date.now,minIntervalMs=120000,maxAgeMs=300000,timeoutMs=10000,requestsPerHour=48}={}) {
  if (typeof fetchImpl !== 'function' || typeof now !== 'function' || ![minIntervalMs,maxAgeMs,timeoutMs].every(n=>Number.isSafeInteger(n)&&n>0) || minIntervalMs>maxAgeMs || !Number.isSafeInteger(requestsPerHour) || requestsPerHour<1 || requestsPerHour>60) throw new TypeError('invalid source options');
  const cache=new Map(), pending=new Map(), calls=[];
  let blockedUntil=0, rateFailures=0, tail=Promise.resolve();
  const cachedResult=(entry,t,reason,retryAt)=>entry?.value?.ci.availability==='verified' ? {...copy(entry.value),ci:{...entry.value.ci,availability:'stale'},reason,retryAt} : result(t,'unavailable',reason,{retryAt});
  async function request(t,key,previous) {
    calls.push(now());
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),timeoutMs);
    let value;
    try {
      const res=await fetchImpl(`https://api.github.com/repos/${t.repository}/actions/runs/${t.runId}`,{method:'GET',headers:{Accept:'application/vnd.github+json'},credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal});
      const stamp=now();
      if (res.status===403 || res.status===429) {
        rateFailures++;
        blockedUntil=Math.max(blockedUntil,retryTime(res.headers,stamp,Math.min(HOUR,60000*2**Math.min(6,rateFailures-1))));
        value=cachedResult(previous,t,'rate_or_access_limit',iso(blockedUntil));
      } else {
        if (res.headers.get('x-ratelimit-remaining')==='0') blockedUntil=Math.max(blockedUntil,retryTime(res.headers,stamp,60000));
        if (!res.ok) value=cachedResult(previous,t,res.status===404?'not_found_or_private':`http_${res.status}`);
        else {
          rateFailures=0;
          const run=await res.json();
          if (run?.id!==t.runId || typeof run?.repository?.full_name!=='string' || run.repository.full_name.toLowerCase()!==t.repository || typeof run.head_sha!=='string' || !SHA.test(run.head_sha)) value=result(t,'mismatch','invalid_or_wrong_identity');
          else if (run.head_sha.toLowerCase()!==t.expectedHead) value={ci:{availability:'mismatch',...t,actualHead:run.head_sha.toLowerCase(),checkedAt:iso(now()),evidenceUrl:link(t)},reason:'head_mismatch'};
          else if (!STATUSES.has(run.status) || !(run.conclusion===null || typeof run.conclusion==='string') || (run.status==='completed' && !run.conclusion)) value=result(t,'unavailable','invalid_run_state');
          else value={ci:{availability:'verified',...t,actualHead:t.expectedHead,status:run.status,conclusion:run.conclusion,checkedAt:iso(now()),evidenceUrl:link(t)},reason:null,runAttempt:Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0?run.run_attempt:null,eventUpdatedAt:Number.isFinite(Date.parse(run.updated_at))?new Date(run.updated_at).toISOString():null};
        }
      }
    } catch { value=cachedResult(previous,t,controller.signal.aborted?'timeout':'network_or_payload_error'); }
    finally { clearTimeout(timer); }
    cache.set(key,{at:now(),value:copy(value)});
    return value;
  }
  async function poll(t,key) {
    const stamp=now(), entry=cache.get(key);
    if(entry && stamp>=entry.at && stamp-entry.at<minIntervalMs) return copy(entry.value);
    while(calls.length && calls[0]<=stamp-HOUR) calls.shift();
    if(stamp<blockedUntil) return cachedResult(entry,t,'rate_or_access_limit',iso(blockedUntil));
    if(calls.length>=requestsPerHour) return cachedResult(entry,t,'local_budget',iso(calls[0]+HOUR));
    return request(t,key,entry);
  }
  async function observe(input) {
    const t=identity(input), key=JSON.stringify(t);
    if(pending.has(key)) return copy(await pending.get(key));
    const task=tail.then(()=>poll(t,key));
    tail=task.catch(()=>{}); pending.set(key,task);
    try { return copy(await task); } finally { pending.delete(key); }
  }
  return Object.freeze({observe,classify:ci=>classifyCI(ci,now(),maxAgeMs)});
}
