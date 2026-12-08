// Optional explicit, read-only smoke using an unrelated public repository.
import assert from 'node:assert/strict';
import {createGitHubActionsSource} from '../src/github-actions.mjs';
const repository='actions/checkout', origin='https://example.github.io';
const list=await fetch(`https://api.github.com/repos/${repository}/actions/runs?per_page=1`,{headers:{Accept:'application/vnd.github+json',Origin:origin},redirect:'error',signal:AbortSignal.timeout(10000)});
assert.equal(list.status,200,'public API unavailable');
const candidate=(await list.json()).workflow_runs?.[0];
assert.ok(candidate?.id&&candidate?.head_sha,'no public example run');
let cors=false, rateHeaders=false;
const source=createGitHubActionsSource({fetchImpl:async(url,init)=>{
  const res=await fetch(url,{...init,headers:{...init.headers,Origin:origin}});
  cors=['*',origin].includes(res.headers.get('access-control-allow-origin'));
  const exposed=(res.headers.get('access-control-expose-headers')??'').toLowerCase().split(/\s*,\s*/);
  rateHeaders=['x-ratelimit-remaining','x-ratelimit-reset'].every(h=>exposed.includes(h)||exposed.includes('*'));
  return res;
}});
const target={repository,runId:candidate.id,expectedHead:candidate.head_sha};
const r=await source.observe(target);
assert.equal(r.ci.availability,'verified',r.reason??'exact run verification');
assert.ok(cors,'cross-origin response header missing');
assert.ok(rateHeaders,'rate headers not exposed');
const wrongHead=(candidate.head_sha==='a'.repeat(40)?'b':'a').repeat(40);
assert.equal((await source.observe({...target,expectedHead:wrongHead})).ci.availability,'mismatch');
console.log('Public live exact-run and mismatch smoke PASS; CORS and exposed rate headers present. Actual Safari execution remains a separate gate.');
