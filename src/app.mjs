import {openRegistry,observationTarget,sessionLinks} from './session-registry.mjs?v=0.5.0';
import {createGitHubActionsSource} from './github-actions.mjs?v=0.5.0';
import {publicInput,readPublicRecord,checkpointLabel,attention,observationMatches} from './pilot-model.mjs?v=0.5.0';
import {followupSignal,foregroundInterval} from './watchdog.mjs?v=0.5.0';
const $=id=>document.getElementById(id);
const source=createGitHubActionsSource();
let registry, records=[], observations=new Map(), mode='demo', view='overview', editing=null, busy=false, toastTimer, waitingWorker, updateRequested=false, lastRefreshAt=0;
const demo=[
 {project:'ПРОЕКТ А · ДЕМО',task:'Проверка сборки',status:'PASS',checkpoint:'Ожидался CI',detail:'Условный результат: успешно'},
 {project:'ПРОЕКТ Б · ДЕМО',task:'Обновление интерфейса',status:'RUNNING',checkpoint:'Ожидался CI',detail:'Условный результат: выполняется'},
 {project:'ПРОЕКТ В · ДЕМО',task:'Проверка интеграции',status:'FAIL',checkpoint:'Ожидался CI',detail:'Условный результат: ошибка'}
];
const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;};
const fmt=v=>v?new Date(v).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}):'—';
function toast(text){clearTimeout(toastTimer);$('toast').textContent=text;$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,3500);}
function link(label,url){const a=make('a','',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.referrerPolicy='no-referrer';return a;}
function setBusy(value){busy=value;for(const id of ['refresh','add','empty-add','save-session','delete-session','close-editor','clear','import','export','apply-update'])$(id).disabled=value||(!registry&&['add','empty-add','save-session','delete-session','clear','import','export'].includes(id));document.querySelectorAll('.card-foot button').forEach(b=>b.disabled=value);}
function selectMode(next){mode=next;render();}
function nav(next){view=next;$('dashboard').hidden=next!=='overview';$('settings').hidden=next!=='settings';for(const [id,v] of [['nav-overview','overview'],['nav-settings','settings']]){if(next===v)$(id).setAttribute('aria-current','page');else $(id).removeAttribute('aria-current');}$('main').scrollTop=0;}
function statusFor(r){const o=observations.get(r.id);if(!o||!observationMatches(r,o.ci))return 'UNKNOWN';return navigator.onLine===false&&o.ci.availability==='verified'?'STALE':source.classify(o.ci);}
function signalFor(r){const o=observations.get(r.id);return navigator.onLine===false||!o?null:followupSignal(r,o,o.watch);}
async function saveObservation(r,o){try{const watch=await registry.recordWatch(r.id,r.revision,o);observations.set(r.id,{...o,watch});}catch(error){if(error?.name==='RegistryConflict')observations.delete(r.id);else observations.set(r.id,{...o,watch:null});}}
async function markProgress(r){if(busy||!registry||!r.binding)return;setBusy(true);try{const {project,task,chatUrl,binding}=r;await registry.update(r.id,r.revision,{project,task,chatUrl,binding,checkpoint:{expectation:'working',recordedAt:new Date().toISOString(),nextAction:null}});await load();toast('Ручная отметка сохранена. Это не телеметрия Work.');}catch{toast('Не удалось сохранить отметку. Обнови список.');}finally{setBusy(false);}}
function row(dl,k,v){dl.append(make('dt','',k),make('dd','',v));}
function cardFor(r,simulated=false){
 const label=simulated?r.status:statusFor(r),c=make('article','card'),head=make('div','card-head'),text=make('div');
 text.append(make('div','project',r.project),make('h3','',r.task));head.append(text,make('span','status '+label.toLowerCase(),(simulated?'ДЕМО · ':'CI · ')+label));c.append(head);
 const dl=make('dl','evidence');row(dl,'Work','Неизвестно · нет телеметрии');row(dl,'Отметка',simulated?r.checkpoint:checkpointLabel(r.checkpoint.expectation)+(r.checkpoint.recordedAt?' · '+fmt(r.checkpoint.recordedAt):''));
 if(simulated)row(dl,'Источник',r.detail);
 else{
 const candidate=observations.get(r.id),o=observationMatches(r,candidate?.ci)?candidate:null;row(dl,'Проверено',o?.ci.checkedAt?fmt(o.ci.checkedAt):'Нет свежих данных');
 if(r.binding?.expectedHead)row(dl,'Коммит',r.binding.expectedHead.slice(0,12));
 if(o?.reason)row(dl,'Сигнал',reasonLabel(o.reason));
 if(r.checkpoint.expectation==='waiting_ci'&&o?.watch?.firstSeenAt&&['PASS','FAIL','CANCELLED','ACTION_REQUIRED'].includes(label))row(dl,'CI замечен',fmt(o.watch.firstSeenAt));
 }
 c.append(dl);
 if(!simulated){const signal=signalFor(r);if(signal){const notice=make('p','followup','CI завершён · нет новой отметки '+signal.elapsedMinutes+' мин.');notice.setAttribute('role','status');c.append(notice);}}
 if(!simulated){const foot=make('div','card-foot');const links=sessionLinks(r);for(const [k,name] of [['pr','PR'],['commit','SHA'],['ci','Открыть CI']])if(links[k])foot.append(link(name,links[k]));const edit=make('button','','Изменить');edit.type='button';edit.disabled=busy;edit.addEventListener('click',()=>openEditor(r));foot.append(edit);if(r.binding&&r.checkpoint.expectation==='waiting_ci'){const mark=make('button','mark-progress','Отметить прогресс');mark.type='button';mark.disabled=busy;mark.addEventListener('click',()=>markProgress(r));foot.append(mark);}c.append(foot);}
 return c;
}
function reasonLabel(reason){return ({head_mismatch:'Коммит не совпадает',invalid_or_wrong_identity:'Запуск не совпадает',rate_or_access_limit:'Лимит или ограничение доступа',local_budget:'Исчерпан локальный лимит запросов',not_found_or_private:'Не найден или закрыт',timeout:'Тайм-аут',network_or_payload_error:'Ошибка сети или ответа',invalid_run_state:'Неизвестное состояние CI'})[reason]??'Данные недоступны';}
function render(){
 const isDemo=mode==='demo',items=isDemo?demo:records,labels=items.map(r=>isDemo?r.status:statusFor(r));
 $('show-demo').setAttribute('aria-pressed',String(isDemo));$('show-registry').setAttribute('aria-pressed',String(!isDemo));
 $('registry-count').textContent=String(records.length);$('metric-total').textContent=String(items.length);$('metric-pass').textContent=String(labels.filter(x=>x==='PASS').length);$('metric-attention').textContent=String(items.filter((r,i)=>attention(labels[i])||(!isDemo&&signalFor(r))).length);
 $('list-title').textContent=isDemo?'Примеры сессий':'Мои публичные CI';$('data-label').textContent=isDemo?'Демо · условно':'GitHub · только CI';
 $('cards').replaceChildren(...items.map(r=>cardFor(r,isDemo)));
 $('empty').hidden=isDemo||items.length>0;
 $('mode-note').textContent=isDemo?'Демонстрационные статусы не получены из GitHub и не отражают реальные чаты.':'Статусы Work неизвестны. При открытом обзоре CI обновляется автоматически с учётом лимита; ↻ — вручную. После закрытия мониторинг не выполняется.';
}
async function load(){const raw=await registry.list();records=raw.map(readPublicRecord).filter(Boolean).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));if(raw.length!==records.length)toast('Некорректные записи скрыты. Очисти реестр в настройках.');const byId=new Map(records.map(r=>[r.id,r]));for(const [id,o] of observations)if(!observationMatches(byId.get(id),o.ci))observations.delete(id);render();}
async function refresh(){if(busy)return;if(mode==='demo'||view==='settings'){toast('Обновление CI доступно в разделе «Мои CI».');return;}setBusy(true);try{
 if(!registry)return;lastRefreshAt=Date.now();await load();if(navigator.onLine===false){toast('Нет сети. Новая проверка CI недоступна.');return;}
 for(const r of records){const target=observationTarget(r);if(!target){observations.delete(r.id);continue;}try{await saveObservation(r,await source.observe(target));}catch{observations.delete(r.id);}render();}
 await load();toast(records.length?'Проверка CI завершена':'Сначала добавь CI');
 }catch{toast('Не удалось прочитать реестр');}finally{setBusy(false);}}
function openEditor(r=null){if(busy||!registry)return;editing=r;$('session-form').reset();$('editor-title').textContent=r?'Изменить CI':'Добавить CI';$('form-error').textContent='';$('delete-session').hidden=!r;
 if(r){const b=r.binding;$('run-url').value=b?sessionLinks(r).ci??'':'';$('head-sha').value=b?.expectedHead??'';$('pr-number').value=b?.prNumber??'';$('expectation').value=r.checkpoint.expectation;$('public-confirm').checked=!!b;}
 $('editor').showModal();}
function closeEditor(){if(!busy){$('editor').close();editing=null;}}
$('session-form').addEventListener('submit',async e=>{e.preventDefault();if(busy||!registry)return;$('form-error').textContent='';setBusy(true);try{
 const input=publicInput({url:$('run-url').value.trim(),expectedHead:$('head-sha').value.trim(),prNumber:$('pr-number').value,expectation:$('expectation').value,confirmed:$('public-confirm').checked},new Date().toISOString());
 const target=observationTarget(input),existing=editing?.binding;
 if(records.some(r=>r.id!==editing?.id&&r.binding?.repository===target.repository&&r.binding?.runId===target.runId))throw new Error('Этот CI уже добавлен. Измени существующую запись.');
 const same=existing?.repository===target.repository&&existing?.runId===target.runId&&existing?.expectedHead===target.expectedHead;
 const o=await source.observe(target);
 if(o.ci.availability!=='verified'&&!same)throw new Error('Не удалось подтвердить публичный запуск: '+reasonLabel(o.reason)+'. Проверь ссылку и полный SHA.');
 if(same&&editing.checkpoint.expectation===input.checkpoint.expectation)input.checkpoint=editing.checkpoint;
 const r=editing?await registry.update(editing.id,editing.revision,input):await registry.create(input);await saveObservation(r,o);$('editor').close();editing=null;await load();nav('overview');selectMode('registry');toast('Запись сохранена');
 }catch(err){$('form-error').textContent=err?.name==='RegistryConflict'?'Запись изменилась в другой вкладке. Закрой форму и обнови список.':String(err?.message??'Ошибка сохранения');}
 finally{setBusy(false);}});
$('delete-session').addEventListener('click',async()=>{if(busy||!editing||!confirm('Удалить эту запись из локального реестра?'))return;setBusy(true);try{await registry.remove(editing.id,editing.revision);$('editor').close();editing=null;await load();toast('Запись удалена');}catch{$('form-error').textContent='Не удалось удалить запись. Обнови список.';}finally{setBusy(false);}});
$('editor').addEventListener('cancel',e=>{if(busy)e.preventDefault();else editing=null;});
$('close-editor').addEventListener('click',closeEditor);
$('refresh').addEventListener('click',refresh);
$('show-demo').addEventListener('click',()=>selectMode('demo'));
$('show-registry').addEventListener('click',()=>selectMode('registry'));
$('nav-overview').addEventListener('click',()=>nav('overview'));
$('nav-settings').addEventListener('click',()=>nav('settings'));
$('add').addEventListener('click',()=>openEditor());$('empty-add').addEventListener('click',()=>openEditor());
$('clear').addEventListener('click',async()=>{if(busy||!registry||!confirm('Очистить все локальные записи Work Monitor?'))return;setBusy(true);try{await registry.clear();observations.clear();await load();toast('Реестр очищен');}catch{toast('Не удалось очистить реестр');}finally{setBusy(false);}});
$('export').addEventListener('click',async()=>{if(busy||!registry)return;setBusy(true);try{const blob=new Blob([await registry.exportSanitized()],{type:'application/json'}),url=URL.createObjectURL(blob),a=make('a');a.href=url;a.download='work-monitor-sanitized.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);toast('Обезличенный файл подготовлен');}catch{toast('Ошибка экспорта');}finally{setBusy(false);}});
$('import').addEventListener('change',async e=>{const f=e.target.files?.[0];e.target.value='';if(!f||busy||!registry)return;if(f.size>16384){toast('Файл слишком большой');return;}setBusy(true);try{await registry.importSanitized(await f.text());await load();nav('overview');selectMode('registry');toast('Импортированы обезличенные записи');}catch{toast('Некорректный файл или превышен лимит реестра');}finally{setBusy(false);}});
function offer(worker){if(!worker)return;waitingWorker=worker;$('update-bar').hidden=false;}
async function setupSW(){if(!('serviceWorker'in navigator)){$('sw-status').textContent='Service Worker недоступен';return;}try{
 const r=await navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'});$('sw-status').textContent='Офлайн-оболочка зарегистрирована';offer(r.waiting);
 r.addEventListener('updatefound',()=>{const w=r.installing;if(w)w.addEventListener('statechange',()=>{if(w.state==='installed'&&navigator.serviceWorker.controller)offer(r.waiting??w);});});
 navigator.serviceWorker.addEventListener('controllerchange',()=>{if(updateRequested)location.reload();});
 $('apply-update').addEventListener('click',()=>{if(busy||$('editor').open||!waitingWorker)return;updateRequested=true;waitingWorker.postMessage({type:'ACTIVATE_UPDATE'});});
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){r.update().catch(()=>{});if(mode==='registry'&&!busy&&!$('editor').open)load().catch(()=>{});}});
 }catch{$('sw-status').textContent='Офлайн-режим не подтверждён';}}
render();setBusy(true);
try{registry=await openRegistry({dbName:'work-monitor-public-pilot-v1'});await load();if(records.length)selectMode('registry');}catch{toast('Локальное хранилище недоступно. Демо доступно без сохранения.');}finally{setBusy(false);}
setupSW();if(registry&&records.length&&navigator.onLine!==false)refresh();
function tick(){if(view!=='overview'||mode!=='registry'||$('editor').open||document.hidden||busy)return;render();const n=records.filter(r=>observationTarget(r)).length;if(registry&&navigator.onLine!==false&&Date.now()-lastRefreshAt>=foregroundInterval(n))refresh();}
window.addEventListener('offline',()=>render());window.addEventListener('online',tick);setInterval(tick,30000);
