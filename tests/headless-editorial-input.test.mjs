import assert from "node:assert/strict";
import test from "node:test";
import { analyzeOffline } from "../scripts/bar-offline.mjs";
import { prepareEditorialInput,compileEditorialPolicy } from "../scripts/bar-editorial-input.mjs";
const target="https://our-site.test/car";
const text="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги.";
const fragment='<a href="#catalog">Выбрать автомобиль</a>';
const html='<html lang="ru"><head><title>Прокат машин</title></head><body><h1>Прокат машин</h1><h2>Условия</h2><p>'+text+'</p>'+fragment+'</body></html>';
const config={target,intent:"Выбор машины",evidence:[{fact:"Синтетический каталог",source:"fixture"}],protectedFragments:[fragment]};
async function baseline(){
  const seed=await analyzeOffline({queries:["аренда автомобилей"],language:"ru",ownPage:{url:target,text},competitors:[1,2,3].map(i=>({name:"Конкурент "+i,text:text+" Аренда автомобилей на неделю. Условия договора, стоимость страховки."}))});
  return analyzeOffline({snapshot:seed.snapshot,queries:seed.meta.queries,stopWords:seed.meta.stopWords,stopPhrases:seed.meta.stopPhrases,ownHtml:html});
}
function review(input){
  return {format:"bar-editorial-review-v1",inputId:input.id,commercialMatrix:input.commercialMatrix.map(row=>({id:row.id,state:"unverified",action:"Проверить отдельно",evidenceRefs:[]})),
    decisions:input.semanticRows.filter(row=>row.action!=="retain").map(row=>({id:row.id,decision:"apply",priority:"P2",reason:"Synthetic review",block:"Условия",target:row.min}))};
}
test("editorial preparation uses all report zones and keeps facts explicitly sourced",async()=>{
  const report=await baseline(),input=await prepareEditorialInput(report,html,config);
  assert.equal(input.snapshotId,report.snapshot.id);
  assert.equal(input.competitorInventory.length,3);
  assert.ok(input.semanticRows.length>0);
  assert.ok(input.semanticRows.every(row=>row.id&&row.min<=row.max));
  assert.ok(input.commercialMatrix.every(row=>row.state==="unreviewed"));
  assert.equal(input.publicationAuthorized,false);
  const result=await compileEditorialPolicy(input,review(input),report,html);
  assert.equal(result.policy.target,target);
  assert.equal(result.summary.excluded,0);
  assert.equal(result.publicationAuthorized,false);
  assert.deepEqual(result.policy.protectedFragments,[fragment]);
  await assert.rejects(()=>prepareEditorialInput(report,html,{...config,evidence:[]}),/sourced facts/);
  await assert.rejects(()=>compileEditorialPolicy({...input,intent:"changed"},review(input),report,html),/changed/);
});
test("editorial compiler rejects missing, deferred and invented recommendations",async()=>{
  const report=await baseline(),input=await prepareEditorialInput(report,html,config);
  const r=review(input);assert.ok(r.decisions.length>0);
  await assert.rejects(()=>compileEditorialPolicy(input,{...r,decisions:r.decisions.slice(1)},report,html),/Every original/);
  const deferred=structuredClone(r);deferred.decisions[0].decision="defer";
  await assert.rejects(()=>compileEditorialPolicy(input,deferred,report,html),/deferred/);
  const invented=structuredClone(r);invented.decisions[0].target=999999;
  await assert.rejects(()=>compileEditorialPolicy(input,invented,report,html),/within baseline/);
});
