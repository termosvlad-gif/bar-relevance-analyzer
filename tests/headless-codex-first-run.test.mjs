import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {importHtmlCorpus} from "../scripts/bar-import-html.mjs";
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

test("Local full HTML import preserves all zones and clearly marks manual selection",async t=>{
  const parent=await mkdtemp(join(tmpdir(),"bar-local-html-"));
  t.after(()=>rm(parent,{recursive:true,force:true}));
  const own={url:"https://own.test/car",name:"Own",file:"own.html"};
  const competitors=[1,2,3].map(i=>({url:"https://site-"+i+".test/car",name:"Fixture "+i,file:"site-"+i+".html"}));
  for(const row of [own,...competitors])await writeFile(join(parent,row.file),html);
  const manifest=join(parent,"manifest.json"),output=join(parent,"output");
  const spec={format:"bar-local-html-v1",selection:"manual",own,competitors,queries:["аренда автомобилей"]};
  await writeFile(manifest,JSON.stringify(spec));
  const status=await importHtmlCorpus(manifest,output);
  assert.equal(status.state,"manual-baseline-ready");assert.equal(status.searchEngineVerified,false);
  assert.equal(status.paidRequests,0);assert.equal(status.networkRequests,0);
  const saved=JSON.parse(await readFile(join(output,"baseline","snapshot.json"),"utf8"));
  assert.equal(saved.snapshot.competitors.length,3);
  assert.equal(saved.snapshot.search.engine,undefined);
  assert.match(saved.snapshot.search.region,/Ручной подбор/u);
  for(const row of [saved.snapshot.own,...saved.snapshot.competitors]){
    for(const key of ["title","h1","headings","anchors"])assert.equal(row.zones[key].available,true);
  }
  assert.equal(await readFile(join(output,"original.html.txt"),"utf8"),html);
  const restored=await analyzeOffline({...saved,ownHtml:html});
  assert.equal(restored.snapshot.id,saved.snapshot.id);
  assert.deepEqual(restored.snapshot.competitors,saved.snapshot.competitors);
  await assert.rejects(importHtmlCorpus(manifest,output),/EEXIST/);
  await writeFile(join(parent,"own.html"),"<p>fragment only</p>".repeat(10));
  await assert.rejects(importHtmlCorpus(manifest,join(parent,"bad")),/Full UTF-8 HTML/);
});

test("Conflict-adjusted compliance preserves original denominator and rejects changed ranges or invalid certificates",async()=>{
  const {feasibilityGate}=await import("../scripts/bar-feasibility-gate.mjs");
  const {createHash}=await import("node:crypto");
  const row=(zone,kind,key,min,max,current)=>({id:JSON.stringify([zone,kind,key]),zone,kind,key,initial:0,min,max,target:min,current,fulfilled:current>=min&&current<=max,excludedReason:null});
  const cap=row("all","lemma","оплата",0,1,2);
  const text=row("text","lemma","оплата",1,1,1);
  const heading=row("headings","lemma","оплата",1,1,1);
  const before={format:"bar-site-verification-v1",snapshotId:"fixed",baselineSha256:"baseline",corpusSha256:"corpus",draftSha256:"draft",
    compliance:{rows:[cap,text,heading],applicable:3,fulfilled:2,unknown:0,percent:66.67},
    metrics:{keyTfidfScore:{after:100},weightedCoverage:{after:100},weightedDensity:{after:90.7}},regressions:[],newRecommendations:[],completeCorpus:true};
  const bytes=Buffer.from(JSON.stringify(before));
  const plan={format:"bar-feasibility-plan-v1",targetPercent:98,snapshotId:"fixed",baselineSha256:"baseline",corpusSha256:"corpus",referenceDraftSha256:"draft",
    referenceVerificationSha256:createHash("sha256").update(bytes).digest("hex"),originalApplicable:3,originalExcluded:0,
    exceptions:[{id:cap.id,category:"numeric_conflict",reason:"1+1 > 1"}],
    numericCertificates:[{type:"TERM_VIA_DISJOINT_ZONES",ids:[cap.id,text.id,heading.id],exceptionId:cap.id}]};
  const result=feasibilityGate(bytes,before,plan);
  assert.equal(result.original.percent,66.67);
  assert.equal(result.adjusted.percent,100);
  assert.equal(result.adjusted.needed,2);
  assert.equal(result.publicationAuthorized,false);
  const changed=structuredClone(before);changed.compliance.rows[0].max=2;changed.compliance.rows[0].fulfilled=true;
  assert.throws(()=>feasibilityGate(bytes,changed,plan),/Fixed requirements/);
  const invalid=structuredClone(plan);invalid.numericCertificates[0].ids=[cap.id,text.id,text.id];
  assert.throws(()=>feasibilityGate(bytes,before,invalid),/disjoint/);
});
