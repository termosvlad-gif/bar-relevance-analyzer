import assert from "node:assert/strict";
import test from "node:test";
import { analyzeOffline } from "../scripts/bar-offline.mjs";
import { verifySiteDraft,compareSiteDraft } from "../scripts/bar-verify.mjs";
import { snapshotCount } from "../scripts/bar-snapshot-count.mjs";

test("site verification uses fixed original brief, exact HTML hash and unchanged corpus",async()=>{
  const text="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги.";
  const baseline=await analyzeOffline({queries:["аренда автомобилей"],language:"ru",ownPage:{text},competitors:[1,2,3].map(i=>({name:"Конкурент "+i,text:text+" Аренда автомобилей на неделю. Условия договора, стоимость страховки."}))});
  const html="<html lang='ru'><head><title>Аренда автомобилей</title></head><body><h1>Аренда автомобилей</h1><h2>Условия аренды</h2><p>"+text+" Аренда автомобилей на неделю.</p><a href='#'>Выбрать автомобиль</a></body></html>";
  const {after,verification}=await verifySiteDraft(baseline,html);
  assert.equal(verification.snapshotId,baseline.snapshot.id);
  assert.deepEqual(after.snapshot.competitors,baseline.snapshot.competitors);
  assert.match(verification.draftSha256,/^[a-f0-9]{64}$/);
  assert.equal(verification.metrics.keyTfidfScore.after,after.summary.keyTfidfScore);
  assert.equal(verification.thresholds.compliance.min,98);
  assert.equal(verification.editorialReviewRequired,true);
  assert.equal(verification.publicationAuthorized,false);
  assert.ok(verification.compliance.totalBaseline>0);
  const row=verification.compliance.rows[0];
  const filtered=compareSiteDraft(baseline,after,[{id:row.id,reason:"Не относится к предложению"}]);
  assert.equal(filtered.compliance.applicable,verification.compliance.applicable-1);
  assert.throws(()=>compareSiteDraft(baseline,after,[{id:row.id,reason:""}]),/reason/);
  const changed=structuredClone(after);changed.snapshot.competitors[0].name="changed";
  assert.throws(()=>compareSiteDraft(baseline,changed),/Fixed corpus/);
});
test("saturated snapshot cannot turn an unknown missing key into zero",()=>{
  const result={snapshot:{own:{zones:{text:{termCounts:Array.from({length:4000},(_,i)=>["term"+i,1]),ngramCounts:[]}}}}};
  assert.equal(snapshotCount(result,"text","lemma","missing"),null);
  assert.equal(snapshotCount(result,"text","lemma","term1"),1);
  assert.equal(snapshotCount(result,"text","phrase","missing"),0);
});
