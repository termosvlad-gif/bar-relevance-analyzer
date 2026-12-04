import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {startFirstRun,collectFirstRun} from "../scripts/bar-first-run.mjs";
import {collectSavedSearch} from "../scripts/bar-collect.mjs";
import {exportOffline,analyzeOffline} from "../scripts/bar-offline.mjs";
import {exportHtmlArchive,verifyHtmlArchive} from "../scripts/bar-html-archive.mjs";

const input={ownUrl:"https://own.test/car",query:"аренда автомобилей",queries:["аренда автомобилей"],region:"213",count:3};
const body="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги. Стоимость зависит от периода, категории автомобиля и условий договора. Путешественники сравнивают доступные предложения, проверяют размер залога, уточняют условия отмены бронирования и требования к водителям.";
const html="<html lang='ru'><head><title>Аренда автомобилей</title></head><body><h1>Прокат машин</h1><h2>Условия аренды</h2><p>"+body+"</p><a href='/booking'>Выбрать автомобиль</a></body></html>";
async function fixture(t){
  const parent=await mkdtemp(join(tmpdir(),"bar-codex-"));
  const before=[process.env.XMLRIVER_USER,process.env.XMLRIVER_KEY];
  process.env.XMLRIVER_USER="fixture-user";process.env.XMLRIVER_KEY="fixture-secret";
  t.after(async()=>{for(const [i,name] of ["XMLRIVER_USER","XMLRIVER_KEY"].entries()){if(before[i]===undefined)delete process.env[name];else process.env[name]=before[i];}await rm(parent,{recursive:true,force:true});});
  let paid=0,direct=0;
  const deps={
    search:async (input,budget)=>{paid++;assert.equal(budget,1);return {format:"bar-search-v1",complete:true,authorizedRequests:1,actualAttempts:1,input,
      competitors:[1,2,3].map(position=>({url:"https://site-"+position+".test/car",name:"Fixture "+position,position}))}},
    collect:(search,config)=>collectSavedSearch(search,config,async url=>{
      direct++;assert.match(new URL(url).hostname,/^(own|site-[123])\.test$/u);
      return new Response(html,{headers:{"content-type":"text/html; charset=utf-8"}})
    }),exportReport:exportOffline,offline:analyzeOffline,exportArchive:exportHtmlArchive,verifyArchive:verifyHtmlArchive};
  return {root:join(parent,"job"),deps,paid:()=>paid,direct:()=>direct};
}
test("Codex first-run integrates real analyzer, direct collector, archive and offline recalibration using fixtures only",async t=>{
  const f=await fixture(t);
  const status=await startFirstRun(f.root,input,1,f.deps);
  assert.equal(status.state,"baseline-ready");assert.equal(f.paid(),1);assert.equal(f.direct(),4);
  const snapshot=JSON.parse(await readFile(join(f.root,"collection","baseline","snapshot.json"),"utf8"));
  const result=await analyzeOffline({...snapshot,ownHtml:html.replace("</p>"," "+body+"</p>")});
  assert.equal(result.snapshot.id,snapshot.snapshot.id);
  assert.deepEqual(result.snapshot.competitors,snapshot.snapshot.competitors);
  assert.equal(await readFile(join(f.root,"collection","original.html.txt"),"utf8"),html);
  for(const name of ["input.json","search-result.json","search-started.json"])assert.ok(!(await readFile(join(f.root,name),"utf8")).includes("fixture-secret"));
  await assert.rejects(startFirstRun(f.root,input,1,f.deps),/EEXIST/);
  await assert.rejects(collectFirstRun(f.root,f.deps),/EEXIST/);
  assert.equal(f.paid(),1);assert.equal(f.direct(),4);
});
test("missing authorization blocks all work; uncertain search never retries",async t=>{
  const f=await fixture(t);
  await assert.rejects(startFirstRun(f.root,input,0,f.deps),/authorized/);
  assert.equal(f.paid(),0);
  let attempts=0;
  f.deps.search=async()=>{attempts++;throw new Error("timeout")};
  await assert.rejects(startFirstRun(f.root,input,1,f.deps),/timeout/);
  await assert.rejects(startFirstRun(f.root,input,1,f.deps),/EEXIST/);
  assert.equal(attempts,1);assert.equal(f.direct(),0);
  assert.ok(await readFile(join(f.root,"search-started.json"),"utf8"));
});
