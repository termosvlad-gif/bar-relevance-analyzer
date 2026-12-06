import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp,readFile,writeFile,rm } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { join,resolve } from "node:path";
import { tmpdir } from "node:os";
import { analyzeOffline } from "../scripts/bar-offline.mjs";
import { prepareEditorialInput } from "../scripts/bar-editorial-input.mjs";
import { classifyEditorial,validateClassificationBatch,editorialCodexProvider } from "../scripts/bar-editorial-classify.mjs";
const target="https://our-site.test/car";
const text="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги.";
const fragment='<a href="#catalog">Выбрать автомобиль</a>';
const html='<html lang="ru"><head><title>Прокат машин</title></head><body><h1>Прокат машин</h1><h2>Условия</h2><p>'+text+'</p>'+fragment+'</body></html>';
async function fixture(){
  const seed=await analyzeOffline({queries:["аренда автомобилей"],language:"ru",ownPage:{url:target,text},competitors:[1,2,3].map(i=>({name:"Конкурент "+i,text:text+" Аренда автомобилей на неделю. Условия договора, стоимость страховки."}))});
  const report=await analyzeOffline({snapshot:seed.snapshot,queries:seed.meta.queries,stopWords:seed.meta.stopWords,stopPhrases:seed.meta.stopPhrases,ownHtml:html});
  const input=await prepareEditorialInput(report,html,{target,intent:"Выбор машины",evidence:[{fact:"Синтетический каталог",source:"fixture"}],protectedFragments:[fragment]});
  return {report,input};
}
function response(batch){
  return {commercialMatrix:batch.commercialMatrix.map(x=>({id:x.id,state:"unverified",action:"Проверить отдельно",evidenceRefs:[]})),
    decisions:batch.semanticRows.map(x=>({id:x.id,decision:"apply",priority:"P2",reason:"Synthetic decision",block:"Условия",target:x.min}))};
}
test("classification saves every batch and compiles fixed policy through mocked Codex",async()=>{
  const {report,input}=await fixture();
  const temp=await mkdtemp(join(tmpdir(),"bar-classification-")),root=join(temp,"job");
  let invocations=0;
  const fake=(exe,args,options)=>{
    assert.equal(exe,resolve("synthetic-codex.exe"));
    assert.equal(options.shell,false);
    if(args[0]==="login")return {status:0,stdout:"Logged in using ChatGPT"};
    invocations++;
    const batch=JSON.parse(options.input.split("ДАННЫЕ JSON:\n").at(-1));
    writeFileSync(args[args.indexOf("--output-last-message")+1],JSON.stringify(response(batch)));
    return {status:0};
  };
  try{
    let result=await classifyEditorial(root,input,report,html,editorialCodexProvider({executable:resolve("synthetic-codex.exe"),allowChatgptUsage:true,maxCalls:1},fake),{batchSize:25,maxCalls:1});
    assert.equal(invocations,1);
    for(let i=0;i<result.totalBatches&&result.state==="invocation-limit";i++){
      result=await classifyEditorial(root,input,report,html,editorialCodexProvider({executable:resolve("synthetic-codex.exe"),allowChatgptUsage:true,maxCalls:1},fake),{batchSize:25,maxCalls:1,resume:true});
    }
    assert.equal(result.state,"policy-compiled");
    assert.equal(invocations,result.totalBatches);
    const policy=JSON.parse(await readFile(result.policyFile,"utf8"));
    assert.equal(policy.target,target);
    assert.equal(JSON.parse(policy.semanticPlan).length,input.semanticRows.filter(x=>x.action!=="retain").length);
    assert.equal(result.publicationAuthorized,false);
    const resumed=await classifyEditorial(root,input,report,html,()=>assert.fail("must reuse saved batches"),{batchSize:25,maxCalls:1,resume:true});
    assert.equal(resumed.attempts,0);
  }finally{await rm(temp,{recursive:true,force:true});}
});
test("interrupted classification never repeats model call and deferred rows block policy",async()=>{
  const {report,input}=await fixture();
  const temp=await mkdtemp(join(tmpdir(),"bar-classification-")),root=join(temp,"job");
  try{
    const failed=await classifyEditorial(root,input,report,html,()=>{throw Error("timeout");},{batchSize:300,maxCalls:1});
    assert.equal(failed.state,"editor-response-required");
    const again=await classifyEditorial(root,input,report,html,()=>assert.fail("must not retry"),{batchSize:300,maxCalls:1,resume:true});
    assert.equal(again.responseFile,failed.responseFile);
    const batch=JSON.parse(await readFile(failed.requestFile,"utf8"));
    const r=response(batch);assert.ok(r.decisions.length>0);
    const missing=structuredClone(r);missing.decisions.pop();
    assert.throws(()=>validateClassificationBatch(batch,missing),/Missing semantic/);
    r.decisions[0]={...r.decisions[0],decision:"defer",block:"",target:0};
    await writeFile(failed.responseFile,JSON.stringify(r),{flag:"wx"});
    let result=await classifyEditorial(root,input,report,html,response,{batchSize:300,maxCalls:5,resume:true});
    while(result.state==="invocation-limit")result=await classifyEditorial(root,input,report,html,response,{batchSize:300,maxCalls:5,resume:true});
    assert.equal(result.state,"editorial-review-required");
    await assert.rejects(()=>readFile(join(root,"policy.json")),/ENOENT/);
    const resumed=await classifyEditorial(root,input,report,html,()=>assert.fail("reuse saved decisions"),{batchSize:300,maxCalls:5,resume:true,bestEffort:true});
    assert.equal(resumed.state,"policy-compiled");assert.equal(resumed.attempts,0);
    const policy=JSON.parse(await readFile(resumed.policyFile,"utf8"));
    assert.equal(policy.bestEffort,true);assert.equal(policy.deferredRequirements.length,1);assert.equal(policy.exclusions.length,0);
  }finally{await rm(temp,{recursive:true,force:true});}
});

test("managed fallback continues missing response without repeating it or dropping any original requirement",async()=>{
  const {report,input}=await fixture();
  const temp=await mkdtemp(join(tmpdir(),"bar-fallback-")),root=join(temp,"job");
  try{
    const failed=await classifyEditorial(root,input,report,html,()=>{throw Object.assign(Error("synthetic timeout"),{code:"CODEX_TIMEOUT"});},{batchSize:25,maxCalls:1});
    assert.equal(failed.state,"editor-response-required");
    assert.equal(JSON.parse(await readFile(failed.diagnosticFile,"utf8")).code,"CODEX_TIMEOUT");
    const resumed=await classifyEditorial(root,input,report,html,()=>assert.fail("must not make additional model calls"),{batchSize:25,maxCalls:5,resume:true,bestEffort:true,conservativeFallback:true});
    assert.equal(resumed.state,"policy-compiled");
    assert.equal(resumed.attempts,0);
    assert.equal(resumed.fallbackBatches.length,resumed.totalBatches);
    const policy=JSON.parse(await readFile(resumed.policyFile,"utf8"));
    assert.equal(policy.exclusions.length,0);
    assert.equal(policy.deferredRequirements.length,input.semanticRows.filter(x=>x.action!=="retain").length);
    await assert.rejects(()=>readFile(failed.responseFile),/ENOENT/);
    const again=await classifyEditorial(root,input,report,html,()=>assert.fail("no duplicate"),{batchSize:25,maxCalls:5,resume:true,bestEffort:true,conservativeFallback:true});
    assert.equal(again.attempts,0);
  }finally{await rm(temp,{recursive:true,force:true});}
});
