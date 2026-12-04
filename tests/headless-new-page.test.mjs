import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp,readFile,readdir,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectSavedSearch } from "../scripts/bar-collect.mjs";
import { analyzeOffline } from "../scripts/bar-offline.mjs";
import { exportNewCorpus } from "../scripts/bar-new-corpus.mjs";

test("new page corpus needs no existing URL or fabricated page, first HTML retains competitors",async()=>{
  const search={format:"bar-search-v1",complete:true,input:{query:"аренда автомобилей",engine:"yandex",region:"213",count:3,language:"ru"},
    competitors:[1,2,3].map(position=>({name:"Конкурент "+position,url:"https://site-"+position+".test/car",position}))};
  const text="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги. Стоимость зависит от периода, категории автомобиля и условий договора. Путешественники сравнивают доступные предложения, проверяют размер залога, уточняют условия отмены бронирования и требования к водителям.";
  const html="<html lang='ru'><head><title>Аренда автомобилей</title></head><body><h1>Прокат машин</h1><h2>Условия аренды</h2><p>"+text+"</p><a href='#'>Выбрать автомобиль</a></body></html>";
  let calls=0;
  const {result,collection}=await collectSavedSearch(search,{mode:"new-page",queries:["аренда автомобилей"],language:"ru"},async()=>{calls++;return new Response(html,{headers:{"content-type":"text/html"}});});
  assert.equal(calls,3);
  assert.equal(collection.complete,true);
  assert.equal(result.snapshot.own.wordCount,0);
  assert.equal(result.snapshot.own.url,"");
  assert.equal(result.snapshot.own.termCounts.length,0);
  const dir=await mkdtemp(join(tmpdir(),"bar-new-test-"));
  try{
    await exportNewCorpus(result,dir);
    assert.deepEqual((await readdir(dir)).sort(),["README.txt","competitor-targets.json","snapshot.json"]);
    const archive=JSON.parse(await readFile(join(dir,"snapshot.json"),"utf8"));
    const targets=JSON.parse(await readFile(join(dir,"competitor-targets.json"),"utf8"));
    assert.equal(targets.draftRequired,true);
    assert.equal(targets.competitors.length,3);
    assert.ok(targets.zones.find(zone=>zone.zone==="h1").terms.length>0);
    await assert.rejects(()=>analyzeOffline(archive),/first full draft/);
    const draft=await analyzeOffline({...archive,ownHtml:html});
    assert.equal(draft.snapshot.id,result.snapshot.id);
    assert.deepEqual(draft.snapshot.competitors,result.snapshot.competitors);
    assert.ok(draft.summary.ownWords>0);
  }finally{await rm(dir,{recursive:true,force:true});}
});
