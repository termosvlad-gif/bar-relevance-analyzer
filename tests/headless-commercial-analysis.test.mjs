import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHtmlCapture,exportHtmlArchive } from "../scripts/bar-html-archive.mjs";
import { scanCommercialHtml,analyzeCommercialArchive,commercialContext } from "../scripts/bar-commercial-analysis.mjs";
test("static commercial scan keeps actual evidence and skips script, comment and style text",()=>{
  const html='<html><head><title>Аренда &amp; прокат</title></head><body><h1>Прокат машин</h1><h2>Условия</h2><p>Депозит 100 евро</p><form><input><button>Выбрать</button></form><script>const x="страховка паспорт";</script><!-- отзывы --><style>.x{content:"минивэн"}</style></body></html>';
  const result=scanCommercialHtml(html);
  assert.equal(result.title,"Аренда & прокат");
  assert.deepEqual(result.headings.map(x=>x.level),[1,2]);
  assert.equal(result.controls.forms,1);
  assert.equal(result.factors.find(x=>x.id==="deposit").status,"observed");
  assert.match(result.factors.find(x=>x.id==="deposit").excerpts[0],/Депозит 100 евро/);
  for(const id of ["insurance","trust","vehicles"])assert.equal(result.factors.find(x=>x.id===id).status,"not-detected");
});
test("commercial comparison preserves missing competitor coverage and does not turn claims into own facts",async()=>{
  const url="https://site.test/car",missing="https://missing.test/car";
  const capture=createHtmlCapture();
  const html='<html><body><h1>Прокат автомобилей</h1><p>Депозит 100 евро</p><p>Страхование по договору</p></body></html>';
  await capture.wrap(url,new Response(html,{headers:{"content-type":"text/html; charset=utf-8"}})).text();
  const snapshot={id:"synthetic",competitors:[{url,position:1},{url:missing,position:2}],own:{url:""}};
  const temp=await mkdtemp(join(tmpdir(),"bar-commercial-")),root=join(temp,"archive");
  try{
    await exportHtmlArchive({snapshot},capture.records,root);
    const result=await analyzeCommercialArchive(root,snapshot,"<html><body><h1>Аренда авто</h1></body></html>");
    assert.equal(result.scanned,1);assert.equal(result.expected,2);assert.equal(result.complete,false);
    const deposit=result.comparison.find(x=>x.id==="deposit");
    assert.equal(deposit.competitorsObserved,1);assert.equal(deposit.ownStatus,"not-detected");
    assert.equal(deposit.recommendation,"review-potential-gap");
    assert.equal(deposit.competitorEvidence[0].url,url);
    assert.equal(commercialContext(result).snapshotId,snapshot.id);
    assert.equal(result.documents[1].status,"unavailable");
  }finally{await rm(temp,{recursive:true,force:true});}
});
