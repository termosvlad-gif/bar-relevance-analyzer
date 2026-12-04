import assert from "node:assert/strict";
import test from "node:test";
import { analyzeOffline } from "../scripts/bar-offline.mjs";
import { publicationHtml,publicationPlan,publicationCompliance,publicationProfile } from "../scripts/bar-publication.mjs";

test("publication uses article only and excludes aggregate and platform title from compliance",async()=>{
  const text="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги. Стоимость зависит от периода, категории автомобиля и условий договора.";
  const before=await analyzeOffline({queries:["аренда автомобилей"],language:"ru",ownPage:{text},competitors:[1,2,3].map(i=>({name:"Конкурент "+i,text:text+" Аренда автомобилей на неделю. Условия договора, стоимость страховки."}))});
  const archive={snapshot:before.snapshot,queries:before.meta.queries,stopWords:before.meta.stopWords,stopPhrases:before.meta.stopPhrases};
  const html=publicationHtml({title:"Прокат автомобилей",bodyHtml:"<h2>Условия</h2><p>"+text+"</p><a href='#'>Выбрать машину</a>"});
  const first=await analyzeOffline({...archive,ownHtml:html});
  const plan=publicationPlan(first,"vc.ru");
  assert.ok(plan.applicable.length>0);
  assert.ok(plan.applicable.every(row=>["h1","text","headings","anchors"].includes(row.zone)));
  assert.ok(plan.excluded.every(row=>["all","title"].includes(row.zone)));
  const revised=await analyzeOffline({...archive,ownHtml:html.replace("</p>"," Аренда автомобилей на неделю. Условия договора, стоимость страховки.</p>")});
  assert.equal(first.snapshot.id,revised.snapshot.id);
  assert.deepEqual(first.snapshot.competitors,revised.snapshot.competitors);
  const result=publicationCompliance(plan,revised);
  assert.equal(result.applicable,plan.applicable.length);
  assert.equal(result.unknown,0);
  assert.ok(result.percent>=0&&result.percent<=100);
  const row=plan.applicable[0];
  const filtered=publicationCompliance(plan,revised,[{id:row.id,reason:"Редакционно неприменимо"}]);
  assert.equal(filtered.applicable,result.applicable-1);
  assert.equal(filtered.editorialExcluded,1);
  assert.throws(()=>publicationCompliance(plan,revised,[{id:row.id,reason:""}]),/reason/);
  assert.throws(()=>publicationCompliance({...plan,snapshotId:"different"},revised),/fixed corpus/);
  assert.equal(publicationCompliance({...plan,applicable:[]},revised).percent,null);
  assert.equal(publicationProfile("sostav.ru").platform,"sostav.ru");
});
test("publication rejects whole platform page and unrecognized platform",()=>{
  assert.throws(()=>publicationHtml({title:"Title",bodyHtml:"<body><p>Article</p></body>"}),/article content/);
  assert.throws(()=>publicationHtml({title:"Title",bodyHtml:"<script>alert(1)</script>"}),/article content/);
  assert.throws(()=>publicationProfile("example.com"),/platform/);
});
