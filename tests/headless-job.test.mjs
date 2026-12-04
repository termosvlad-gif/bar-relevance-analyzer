import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp,readFile,writeFile,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { analyzeOffline } from "../scripts/bar-offline.mjs";
import { initChatSession } from "../scripts/bar-chat-session.mjs";
import { runJob,localProvider } from "../scripts/bar-job.mjs";

const text="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги.";
const fragment='<a href="#catalog">Выбрать автомобиль</a>';
const source='<html lang="ru"><head><title>Прокат машин</title></head><body><h1>Прокат машин</h1><h2>Условия</h2><p>'+text+'</p>'+fragment+'</body></html>';
const policy={target:"synthetic.test/car",intent:"Выбор машины",commercialMatrix:"Каталог сохранить",semanticPlan:"Условия и заголовки",evidence:"Синтетический тест",protectedFragments:[fragment],exclusions:[],maxIterations:3};
const reply=(request,fields)=>({format:"bar-chat-response-v1",taskId:request.taskId,requestId:request.requestId,round:request.round,currentSha256:request.currentSha256,rationale:"Synthetic editor",...fields});
async function setup(root){
  const seed=await analyzeOffline({queries:["аренда автомобилей"],language:"ru",ownPage:{text},competitors:[1,2,3].map(i=>({name:"Конкурент "+i,text:text+" Аренда автомобилей на неделю. Условия договора, стоимость страховки."}))});
  const baseline=await analyzeOffline({snapshot:seed.snapshot,queries:seed.meta.queries,stopWords:seed.meta.stopWords,stopPhrases:seed.meta.stopPhrases,ownHtml:source});
  await initChatSession(root,baseline,source,policy);
  return baseline;
}
test("one local job loops through editor requests, checks drafts and stops without publishing",async()=>{
  const temp=await mkdtemp(join(tmpdir(),"bar-job-")),root=join(temp,"session");
  try{
    const baseline=await setup(root);
    let calls=0;
    const result=await runJob(root,request=>{
      calls++;
      if(calls===1)return reply(request,{action:"revise",html:source.replace("#catalog","#bad")});
      return reply(request,{action:"stop"});
    });
    assert.equal(calls,2);
    assert.equal(result.state,"completed");
    assert.equal(result.publicationAuthorized,false);
    assert.equal(result.selectedIteration,0);
    const report=JSON.parse(await readFile(join(result.reportDirectory,"report.json"),"utf8"));
    assert.deepEqual(report.snapshot.competitors,JSON.parse(JSON.stringify(baseline.snapshot.competitors)));
    assert.equal(report.snapshot.id,baseline.snapshot.id);
    assert.equal((await runJob(root,()=>assert.fail("already complete"))).state,"completed");
  }finally{await rm(temp,{recursive:true,force:true});}
});
test("interrupted editor call is not repeated and a saved response resumes the job",async()=>{
  const temp=await mkdtemp(join(tmpdir(),"bar-job-")),root=join(temp,"session");
  try{
    await setup(root);
    let calls=0;
    const pending=await runJob(root,()=>{calls++;throw new Error("timeout");});
    assert.equal(pending.state,"editor-response-required");
    const again=await runJob(root,()=>assert.fail("must not repeat editor call"));
    assert.equal(again.requestId,pending.requestId);
    assert.equal(calls,1);
    const request=JSON.parse(await readFile(pending.requestFile,"utf8"));
    await writeFile(pending.responseFile,JSON.stringify(reply(request,{action:"stop"})),{flag:"wx"});
    const complete=await runJob(root,()=>assert.fail("saved response must be used"));
    assert.equal(complete.state,"completed");
    assert.match(complete.stopReason,/editor-stop/);
  }finally{await rm(temp,{recursive:true,force:true});}
});
test("trusted local provider receives JSON and no inherited arbitrary secret",async()=>{
  const temp=await mkdtemp(join(tmpdir(),"bar-provider-"));
  try{
    const file=join(temp,"editor.mjs");
    await writeFile(file,'let s=""; for await(const chunk of process.stdin)s+=chunk; const request=JSON.parse(s); console.log(JSON.stringify({request,secret:process.env.BAR_TEST_SECRET??null}));');
    process.env.BAR_TEST_SECRET="synthetic-secret";
    try{assert.deepEqual(localProvider(file)({id:"synthetic"}),{request:{id:"synthetic"},secret:null});}
    finally{delete process.env.BAR_TEST_SECRET;}
  }finally{await rm(temp,{recursive:true,force:true});}
});
