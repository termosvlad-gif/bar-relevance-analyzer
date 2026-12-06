import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {setTimeout as sleep} from "node:timers/promises";
import {analyzeOffline} from "../scripts/bar-offline.mjs";
import {createJobGateway} from "../scripts/bar-job-gateway.mjs";
import {createStoredJob,requestCancel,getStoredJob,jobPath} from "../scripts/bar-managed-job-store.mjs";
import {executeStoredJob} from "../scripts/bar-managed-job-worker.mjs";
import {DIRECT_MODE,applyDirectEdits,directModelInput} from "../scripts/bar-direct-editor.mjs";
import {discoverCommercialBlocks} from "../scripts/bar-auto-blocks.mjs";
const target="https://arenda-avto-turciya.ru/city/test/";
const ids=["why","conditions","prices","classes","pickup","documents","booking-steps","routes","useful","seo-text","faq"];
const words="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги.";
const html='<html lang="ru"><head><title>Аренда автомобиля</title></head><body><main class="at-city-master-v5"><h1>Аренда автомобиля</h1><section id="catalog"><lr-whitelabel country="109"></lr-whitelabel></section>'+ids.map(id=>'<section id="'+id+'"><h2>'+id+'</h2><p>'+words+'</p></section>').join("")+'</main></body></html>';
async function fixture(){
 const seed=await analyzeOffline({queries:["аренда автомобиля","прокат машины"],language:"ru",ownPage:{url:target,text:words},competitors:[1,2,3].map(i=>({name:"Test "+i,text:words+" Аренда автомобиля. Прокат машины. Условия договора."}))});
 const report=await analyzeOffline({snapshot:seed.snapshot,queries:seed.meta.queries,stopWords:seed.meta.stopWords,stopPhrases:seed.meta.stopPhrases,ownHtml:html});
 return {requestId:"a".repeat(32),projectId:"autoturkey",sourceHtml:html,corpus:report};
}
const listen=server=>new Promise(resolve=>server.listen(0,"127.0.0.1",()=>resolve(server.address().port)));
const close=server=>new Promise(resolve=>server.close(resolve));
test("real offline job, same-origin gateway, durable history, private artifacts and idempotent launch",async()=>{
 const root=await mkdtemp(join(tmpdir(),"bar-jobs-")),token="synthetic-token-".repeat(4),headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const up=createServer((req,res)=>{res.end("existing analyzer");}),upPort=await listen(up);
 const children=[];let launches=0;
 const launch=dir=>{launches++;const env={...process.env,BAR_ALLOW_CHATGPT_USAGE:"0"};const child=spawn(process.execPath,["--experimental-strip-types","scripts/bar-managed-job-worker.mjs",dir],{env,stdio:"ignore"});children.push(child);return child;};
 let gateway=createJobGateway({root,token,upstreamPort:upPort,launch}),port=await listen(gateway);
 let url="http://127.0.0.1:"+port;
 try{
  assert.equal(await(await fetch(url+"/analyzer")).text(),"existing analyzer");
  assert.match(await(await fetch(url+"/jobs")).text(),/БАР · Задания/);
  assert.equal((await fetch(url+"/api/jobs")).status,401);
  const input=await fixture();
  const create=()=>fetch(url+"/api/jobs",{method:"POST",headers,body:JSON.stringify(input)});
  assert.equal((await create()).status,202);assert.equal((await create()).status,200);assert.equal(launches,1);
  let job;
  for(let i=0;i<100;i++){job=(await(await fetch(url+"/api/jobs/"+input.requestId,{headers})).json()).job;if(!["queued","running"].includes(job.status))break;await sleep(100);}
  if(job.status!=="blocked"){const diag=await readFile(join(root,input.requestId,"diagnostic.txt"),"utf8").catch(()=>"");assert.fail(JSON.stringify(job)+" "+diag);}
  assert.equal(job.reason,"AI_PROVIDER_NOT_CONFIGURED");assert.equal(job.accounting.xmlriverAttemptsThisPreparation,0);assert.equal(job.accounting.directAttemptsThisPreparation,0);assert.equal(job.publicationAuthorized,false);
  const artifact=await fetch(url+"/api/jobs/"+input.requestId+"/files/snapshot.json",{headers});assert.equal(artifact.status,200);assert.match(artifact.headers.get("content-disposition"),/attachment/);assert.equal((await artifact.json()).snapshot.id,input.corpus.snapshot.id);
  assert.equal((await fetch(url+"/api/jobs/"+input.requestId+"/files/snapshot.json")).status,401);
  assert.equal((await fetch(url+"/api/jobs/"+input.requestId+"/files/diagnostic.txt",{headers})).status,404);
  await close(gateway);gateway=createJobGateway({root,token,upstreamPort:upPort,launch});port=await listen(gateway);url="http://127.0.0.1:"+port;
  const history=(await(await fetch(url+"/api/jobs",{headers})).json()).jobs;assert.equal(history.length,1);assert.equal(history[0].snapshotId,job.snapshotId);assert.equal(launches,1);
  assert.equal((await create()).status,200);assert.equal(launches,1);
  const other={...input,requestId:"b".repeat(32),projectId:"autothailand"};assert.equal((await fetch(url+"/api/jobs",{method:"POST",headers,body:JSON.stringify(other)})).status,400);
 }finally{await close(gateway);await close(up);for(const child of children)if(child.exitCode===null)child.kill();await rm(root,{recursive:true,force:true});}
});
test("cancellation prevents preparation and provider use",async()=>{
 const root=await mkdtemp(join(tmpdir(),"bar-cancel-"));
 try{const input=await fixture();await createStoredJob(root,input);await requestCancel(root,input.requestId);
 await executeStoredJob(jobPath(root,input.requestId),{prepare:()=>assert.fail("must not prepare"),proceed:()=>assert.fail("must not invoke provider")});
 const job=await getStoredJob(root,input.requestId);assert.equal(job.status,"cancelled");assert.equal(job.publicationAuthorized,false);
 }finally{await rm(root,{recursive:true,force:true});}
});

test("direct managed job invokes no classifier, measures original brief and saves a candidate",async()=>{
 const root=await mkdtemp(join(tmpdir(),"bar-direct-managed-"));
 try{
  const input=await fixture();
  await createStoredJob(root,{...input,workflow:DIRECT_MODE});
  const dir=jobPath(root,input.requestId);
  let calls=0,requirements;
  const result=await executeStoredJob(dir,{env:{BAR_ALLOW_CHATGPT_USAGE:"1",BAR_CODEX_EXECUTABLE:join(root,"synthetic-codex"),BAR_CLASSIFICATION_CALL_LIMIT:"1",BAR_CONTENT_CALL_LIMIT:"2"},
   makeClassifier:()=>assert.fail("Direct editor must never initialize a classifier"),
   makeEditor:()=>async request=>{
    calls++;
    const model=directModelInput(request);
    assert.equal(request.directEdit,DIRECT_MODE);
    assert.equal(request.quantitativePlan,undefined);
    assert.equal(request.planningBlockers,undefined);
    assert.ok(model.requirements.length>0);
    assert.equal(model.requirements.length,request.requirements.length);
    if(requirements===undefined)requirements=model.requirements.length;else assert.equal(model.requirements.length,requirements);
    const b=model.editableBlocks.find(x=>x.id==="seo-text");
    const html=b.html.replace("</p>"," Аренда автомобиля. Прокат машины. Условия договора.</p>");
    const candidate=applyDirectEdits(request,{edits:[{id:b.id,html}],rationale:"Synthetic direct editing"});
    assert.deepEqual(candidate.applied,["seo-text"]);
    return {format:"bar-chat-response-v1",taskId:request.taskId,requestId:request.requestId,round:request.round,currentSha256:request.currentSha256,action:"revise",html:candidate.html,rationale:candidate.rationale};
   }});
  assert.ok(calls>=1&&calls<=2,JSON.stringify(result));
  assert.equal(result.modelUsage.classification,0);
  assert.equal(result.modelUsage.editor,calls);
  assert.equal(result.result.classificationPerformed,false);
  assert.equal(result.result.compliance.totalBaseline,requirements);
  assert.equal(result.result.compliance.excluded,0);
  assert.equal(result.result.compliance.applicable,requirements);
  assert.equal(result.accounting.xmlriverAttemptsThisPreparation,0);
  assert.equal(result.accounting.directAttemptsThisPreparation,0);
  const round=join(dir,"pipeline","session",result.result.reportRound);
  const report=JSON.parse(await readFile(join(round,"report.json"),"utf8"));
  assert.equal(report.snapshot.id,input.corpus.snapshot.id);
  assert.deepEqual(report.snapshot.competitors,JSON.parse(JSON.stringify(input.corpus.snapshot.competitors)));
  const history=JSON.parse(await readFile(join(round,"iterations.json"),"utf8"));
  assert.equal(history.length,calls);
  assert.ok(history.some(x=>x.metrics),"At least one actual BAR measurement must be completed");
  assert.equal(result.publicationAuthorized,false);
 }finally{await rm(root,{recursive:true,force:true});}
});
test("direct block assembly keeps safe changes while rejecting altered tags, numbers and unknown blocks",()=>{
 const source=html.replace("<p>"+words+"</p>","<p>Цена 20. "+words+"</p>");
 const request={currentHtml:source,protectedFragments:['<lr-whitelabel country="109">']};
 const blocks=discoverCommercialBlocks(source,{protectedFragments:request.protectedFragments}).blocks;
 const find=id=>blocks.find(b=>b.id===id).fragment;
 const result=applyDirectEdits(request,{edits:[
  {id:"why",html:find("why").replace("20","10")},
  {id:"conditions",html:find("conditions").replace("<p>","<p onclick=\"alert(1)\">")},
  {id:"seo-text",html:find("seo-text").replace("</p>"," Полезное описание аренды.</p>")},
  {id:"catalog",html:"<script>bad</script>"}
 ],rationale:"Mixed synthetic edits"});
 assert.deepEqual(result.applied,["seo-text"]);
 assert.deepEqual(new Set(result.rejected.map(x=>x.id)),new Set(["why","conditions","catalog"]));
 assert.equal(result.html,source.replace(find("seo-text"),find("seo-text").replace("</p>"," Полезное описание аренды.</p>")));
 assert.throws(()=>applyDirectEdits(request,{edits:[{id:"why",html:find("why")},{id:"why",html:find("why")}],rationale:"duplicate"}),/Duplicate/);
});
