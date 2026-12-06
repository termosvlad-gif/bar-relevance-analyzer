const $=id=>document.getElementById(id);
let archive=null,measuredHtml="",requestId=null,busy=false,token="";
try{token=sessionStorage.getItem("bar:jobs:token")??"";}catch{/* private tab */}
$("token").value=token;
const msg=t=>$("message").textContent=t;
async function api(path,method="GET",value){
 const r=await fetch("/api/jobs"+path,{method,headers:{Authorization:"Bearer "+token,...(value?{"Content-Type":"application/json"}:{})},...(value?{body:JSON.stringify(value)}:{})});
 const data=await r.json();if(!r.ok)throw Error(data.error??"Request rejected");return data;
}
function node(tag,text){const el=document.createElement(tag);el.textContent=text;return el;}
function button(label,action){const b=node("button",label);b.onclick=async()=>{try{await action();await refresh();}catch(e){msg(e.message);}};return b;}
async function download(id,name){
 const r=await fetch("/api/jobs/"+id+"/files/"+name,{headers:{Authorization:"Bearer "+token}});
 if(!r.ok)throw Error("Файл ещё не сформирован");
 const url=URL.createObjectURL(await r.blob()),a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function refresh(){
 if(!token)return;const {jobs}=await api("");const container=$("jobs");container.replaceChildren();
 for(const j of jobs){
  const a=document.createElement("article");a.append(node("strong",j.targetUrl),node("p",j.workflow==="direct-block-v1"?"Прямая редактура блоков":"Прежний конвейер"),node("p",j.status+" · "+j.stage+(j.cancelRequested?" · отмена запрошена":"")),node("p",j.reason??""),node("p","ID: "+j.id+" · Snapshot: "+j.snapshotId),node("p",j.queries.join(" | ")));
  if(j.baselineSummary)a.append(node("pre",JSON.stringify(j.baselineSummary,null,2)));
  if(j.result)a.append(node("pre",JSON.stringify(j.result,null,2)));
  if(["queued","running"].includes(j.status))a.append(button("Отменить",()=>api("/"+j.id+"/cancel","POST")));
  if(j.status==="cancelled"||j.status==="blocked"&&["AI_PROVIDER_NOT_CONFIGURED","classification-invocation-limit","classification-editorial-review-required","classification-editor-response-required"].includes(j.reason))a.append(button("Продолжить",()=>api("/"+j.id+"/resume","POST")));
  if(j.accounting)a.append(node("p","XMLRiver: "+j.accounting.xmlriverAttemptsThisPreparation+" · HTTP: "+j.accounting.directAttemptsThisPreparation));
  for(const name of ["snapshot.json","report.json","bar-brief.md","terms.csv","ngrams.csv",...(j.workflow==="direct-block-v1"?[]:["editorial-input.json"])])a.append(button(name,()=>download(j.id,name)));
  if(j.reason==="classification-editorial-review-required"||j.result?.deferredCount!==null&&j.result?.deferredCount!==undefined)a.append(button("classification-review.json",()=>download(j.id,"classification-review.json")));
  if(j.result?.reportRound)for(const name of ["final-verification.json","final-report.json","final-html.txt","iterations.json",...(j.workflow==="direct-block-v1"?[]:["quantitative-plan.json"])])a.append(button(name,()=>download(j.id,name)));
  container.append(a);
 }
 if(!jobs.length)container.append(node("p","Сохранённых заданий пока нет."));
}
$("connect").onclick=async()=>{token=$("token").value;try{await refresh();sessionStorage.setItem("bar:jobs:token",token);msg("Доступ открыт");}catch(e){msg(e.message);}};
function setArchive(value,html=""){archive=value;measuredHtml=typeof html==="string"&&html.length<=2_000_000?html:"";$("html").value="";requestId=null;const queries=value?.meta?.queries??value?.queries??[];$("source").textContent=(value?.snapshot?.own?.url??"Нет URL")+" · "+queries.join(" | ");$("html-status").textContent=measuredHtml?"HTML последнего замера восстановлен — файл не нужен.":"Для старого отчёта без HTML укажите исходный файл.";}
$("corpus").onchange=async()=>{try{const f=$("corpus").files[0];if(!f||f.size>50_000_000)throw Error("Некорректный размер");setArchive(JSON.parse(await f.text()));}catch(e){archive=null;msg(e.message);}};
$("html").onchange=()=>{requestId=null;measuredHtml="";$("html-status").textContent="Выбран отдельный HTML; соответствие проверит БАР.";};
async function restoreAnalyzer(){try{
 const db=await new Promise((resolve,reject)=>{const r=indexedDB.open("bar-analyzer-workspace-v1",1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onupgradeneeded=()=>r.transaction.abort();});
 const value=await new Promise((resolve,reject)=>{const r=db.transaction("state").objectStore("state").get("current");r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});db.close();
 if(!value?.result)throw Error("В этом браузере нет сохранённого отчёта");setArchive(value.result,value.measuredHtml??"");msg("Отчёт восстановлен");
 }catch(e){msg(e.message);}};
$("saved").onclick=restoreAnalyzer;
$("start").onclick=async()=>{if(busy)return;busy=true;$("start").disabled=true;try{
 const f=$("html").files[0];if(!archive||(!measuredHtml&&!f)||(f&&f.size>8_000_000))throw Error("Нужен сохранённый корпус и HTML последнего замера");
 const sourceHtml=measuredHtml||await f.text();
 requestId??=crypto.randomUUID().replaceAll("-","");
 const {job}=await api("","POST",{requestId,projectId:$("project").value,corpus:archive,sourceHtml,workflow:"direct-block-v1"});
 msg("Задание создано: "+job.id);await refresh();
 }catch(e){msg(e.message);}finally{busy=false;$("start").disabled=false;}};
void restoreAnalyzer();if(token)refresh().catch(e=>msg(e.message));setInterval(()=>{if(token)refresh().catch(()=>{});},3000);
