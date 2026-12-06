import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp,readFile,writeFile,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { analyzeOffline } from "../scripts/bar-offline.mjs";
import { initChatSession,getChatSession,submitChatResponse,validateChatResponse } from "../scripts/bar-chat-session.mjs";
const text="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги.";
const protectedFragment='<a href="#catalog">Выбрать автомобиль</a>';
const source='<html lang="ru"><head><title>Прокат машин</title></head><body><h1>Прокат машин</h1><h2>Условия</h2><p>'+text+'</p>'+protectedFragment+'</body></html>';
const policy={target:"synthetic.test/car",intent:"Выбор машины",commercialMatrix:"Каталог сохранить",semanticPlan:"Условия и заголовки",evidence:"Синтетический тест",protectedFragments:[protectedFragment],exclusions:[],maxIterations:3};
const read=async path=>JSON.parse(await readFile(path,"utf8"));
const respond=(request,html)=>({format:"bar-chat-response-v1",taskId:request.taskId,requestId:request.requestId,round:request.round,currentSha256:request.currentSha256,action:"revise",html,rationale:"Synthetic candidate"});
test("private ChatGPT handoff resumes iterations, rejects stale responses and preserves corpus",async()=>{
  const seed=await analyzeOffline({queries:["аренда автомобилей"],language:"ru",ownPage:{text},competitors:[1,2,3].map(i=>({name:"Конкурент "+i,text:text+" Аренда автомобилей на неделю. Условия договора, стоимость страховки."}))});
  const baseline=await analyzeOffline({snapshot:seed.snapshot,queries:seed.meta.queries,stopWords:seed.meta.stopWords,stopPhrases:seed.meta.stopPhrases,ownHtml:source});
  const temp=await mkdtemp(join(tmpdir(),"bar-chat-")),root=join(temp,"private");
  try{
    const first=await initChatSession(root,baseline,source,policy);
    assert.equal(first.status.nextRound,1);
    const request=await read(join(first.dir,"chat-request.json"));
    assert.equal(request.format,"bar-chat-request-v1");
    assert.equal(request.currentHtml,source);
    assert.equal(request.baseline,undefined);
    const invalid=respond(request,source.replace("#catalog","#different"));
    const second=await submitChatResponse(root,invalid);
    assert.equal(second.status.nextRound,2);
    const history=await read(join(second.dir,"iterations.json"));
    assert.equal(history[0].accepted,false);
    assert.match(history[0].reasons.join(" "),/Protected/);
    await assert.rejects(()=>submitChatResponse(root,invalid),/stale/);
    const next=await read(join(second.dir,"chat-request.json"));
    assert.notEqual(next.requestId,request.requestId);
    const third=await submitChatResponse(root,respond(next,source.replace("</p>"," Аренда автомобилей на неделю.</p>")));
    const report=await read(join(third.dir,"report.json"));
    assert.deepEqual(report.snapshot.competitors,JSON.parse(JSON.stringify(baseline.snapshot.competitors)));
    assert.equal(report.snapshot.id,baseline.snapshot.id);
    assert.equal(third.status.publicationAuthorized,false);
    if(!third.status.done){
      const last=await read(join(third.dir,"chat-request.json"));
      const stop={format:"bar-chat-response-v1",taskId:last.taskId,requestId:last.requestId,round:last.round,currentSha256:last.currentSha256,action:"stop",rationale:"No more useful edits"};
      const final=await submitChatResponse(root,stop);
      assert.equal(final.status.done,true);
      assert.match(final.status.stopReason,/editor-stop/);
      await assert.rejects(()=>submitChatResponse(root,stop),/completed/);
    }
  }finally{await rm(temp,{recursive:true,force:true});}
});
test("handoff refuses mismatched draft fingerprint, missing rationale and stop with HTML",()=>{
  const request={taskId:"a",requestId:"b",round:1,currentSha256:"c"};
  const response=respond(request,"<html>draft</html>");
  assert.throws(()=>validateChatResponse(request,{...response,currentSha256:"other"}),/stale/);
  assert.throws(()=>validateChatResponse(request,{...response,rationale:""}),/rationale/);
  assert.throws(()=>validateChatResponse(request,{...response,action:"stop"}),/Stop response/);
});

test("best-effort retry gets a fresh request and only one remaining content cycle",async()=>{
  const seed=await analyzeOffline({queries:["аренда автомобилей"],language:"ru",ownPage:{text},competitors:[1,2,3].map(i=>({name:"Конкурент "+i,text:text+" Аренда автомобилей на неделю. Условия договора, стоимость страховки."}))});
  const baseline=await analyzeOffline({snapshot:seed.snapshot,queries:seed.meta.queries,stopWords:seed.meta.stopWords,stopPhrases:seed.meta.stopPhrases,ownHtml:source});
  const temp=await mkdtemp(join(tmpdir(),"bar-chat-retry-")),root=join(temp,"private");
  const policy={target:"synthetic.test/car",intent:"Выбор машины",commercialMatrix:"Каталог сохранить",semanticPlan:"Условия и заголовки",evidence:"Синтетический тест",protectedFragments:[protectedFragment],exclusions:[],maxIterations:2,bestEffort:true,deferredRequirements:[{id:"blocked-row",reason:"synthetic fixed conflict"}]};
  try{
    await initChatSession(root,baseline,source,policy);
    const original=await getChatSession(root);
    const state=await read(join(root,"session.json"));
    state.retryAttempt=1;
    await writeFile(join(root,"session.json"),JSON.stringify(state));
    const retry=await getChatSession(root);
    assert.notEqual(retry.request.requestId,original.request.requestId);
    assert.equal(retry.request.retryAttempt,1);
    assert.match(retry.request.instructions.join(" "),/ПРЕДЫДУЩАЯ ПОПЫТКА ПРЕЖДЕВРЕМЕННО ОСТАНОВИЛАСЬ/);
    const result=await submitChatResponse(root,respond(retry.request,source.replace("</p>"," Дополнительный текст для проверки аренды автомобиля.</p>")));
    assert.equal(result.status.done,true);
    assert.equal(result.status.nextRound,null);
    assert.equal(result.status.bestEffort,true);
  }finally{await rm(temp,{recursive:true,force:true});}
});
