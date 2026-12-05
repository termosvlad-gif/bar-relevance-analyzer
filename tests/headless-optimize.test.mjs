import assert from "node:assert/strict";
import test from "node:test";
import { analyzeOffline } from "../scripts/bar-offline.mjs";
import { prepareOptimization,evaluateProposals,optimizeWithProvider } from "../scripts/bar-optimize.mjs";

const text="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги.";
const protectedFragment='<a href="#catalog">Выбрать автомобиль</a>';
const source='<html lang="ru"><head><title>Прокат машин</title></head><body><h1>Прокат машин</h1><h2>Условия</h2><p>'+text+'</p>'+protectedFragment+'</body></html>';
const policy={target:"synthetic.test/car",intent:"Выбор машины",commercialMatrix:"Каталог сохранить",semanticPlan:"Условия и заголовки",evidence:"Синтетический тест",protectedFragments:[protectedFragment],exclusions:[],maxIterations:3};
async function baseline(){
  const seed=await analyzeOffline({queries:["аренда автомобилей"],language:"ru",ownPage:{text},competitors:[1,2,3].map(i=>({name:"Конкурент "+i,text:text+" Аренда автомобилей на неделю. Условия договора, стоимость страховки."}))});
  return analyzeOffline({snapshot:seed.snapshot,queries:seed.meta.queries,stopWords:seed.meta.stopWords,stopPhrases:seed.meta.stopPhrases,ownHtml:source});
}
test("optimization calibrates source, freezes task and rejects stale or unsafe candidates",async()=>{
  const report=await baseline(),prepared=await prepareOptimization(report,source,policy);
  assert.match(prepared.task.taskId,/^[a-f0-9]{64}$/);
  assert.equal(prepared.task.snapshotId,report.snapshot.id);
  await assert.rejects(()=>prepareOptimization(report,source.replace("Условия","Документы"),policy),/baseline/);
  await assert.rejects(()=>evaluateProposals(prepared,{format:"bar-optimization-proposal-v1",taskId:"other",candidates:[]}),/match task/);
  const result=await evaluateProposals(prepared,{format:"bar-optimization-proposal-v1",taskId:prepared.task.taskId,candidates:[
    {html:source.replace("#catalog","#other"),rationale:"Invalid"},
    {html:source,rationale:"Duplicate"},
    {html:source.replace("</p>"," Аренда автомобилей на неделю.</p>"),rationale:"Add a relevant phrase"}
  ]});
  assert.equal(result.history[0].accepted,false);
  assert.match(result.history[0].reasons.join(" "),/Protected/);
  assert.equal(result.history[1].accepted,false);
  assert.match(result.history[1].reasons.join(" "),/Duplicate/);
  assert.equal(result.history.length,3);
  assert.deepEqual(result.best.report.snapshot.competitors,report.snapshot.competitors);
  assert.equal(result.summary.publicationAuthorized,false);
  assert.equal(result.summary.editorialReviewRequired,true);
  assert.ok(result.best.html.includes(protectedFragment));
});
test("provider iterations are bounded and always use original corpus and brief",async()=>{
  const report=await baseline(),prepared=await prepareOptimization(report,source,{...policy,maxIterations:2});
  let calls=0;
  const result=await optimizeWithProvider(prepared,({task,iteration,currentHtml})=>{
    calls++;assert.equal(task.taskId,prepared.task.taskId);assert.ok(currentHtml.includes(protectedFragment));
    return {html:source.replace("</p>"," "+("аренда автомобилей ".repeat(iteration))+"</p>"),rationale:"Synthetic candidate"};
  });
  assert.ok(calls<=2);
  assert.equal(result.summary.iterations,calls);
  assert.equal(result.best.report.snapshot.id,report.snapshot.id);
  assert.equal(result.best.verification.baselineSha256,prepared.initial.baselineSha256);
});

test("quantitative plan prevents a content call when frozen block constraints cannot be met",async()=>{
  const report=await baseline();
  const prepared=await prepareOptimization(report,source,{...policy,maxIterations:2,quantitativeBlocks:[{id:"title",label:"Title",fragment:"<title>Прокат машин</title>",zones:["title"],additionBudget:{title:0}}]});
  assert.equal(prepared.quantitativePlan.format,"bar-quantitative-plan-v1");
  assert.equal(prepared.quantitativePlan.readyForEditorialReview,false);
  let calls=0;
  const result=await optimizeWithProvider(prepared,()=>{calls++;throw Error("must not invoke editor");});
  assert.equal(calls,0);assert.equal(result.summary.status,"quantitative-plan-blocked");
  assert.equal(result.best.html,source);assert.equal(result.summary.publicationAuthorized,false);
  await assert.rejects(()=>prepareOptimization(report,source,{...policy,quantitativeBlocks:[{id:"title",label:"Title",fragment:"<title>Прокат машин</title>",zones:["title"],additionBudget:{title:0}}]}),/two content cycles/);
});
