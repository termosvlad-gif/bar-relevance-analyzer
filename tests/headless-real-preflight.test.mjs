import assert from "node:assert/strict";
import test from "node:test";
import { prepareRealPage } from "../scripts/bar-real-page-preflight.mjs";
test("real preflight refuses partial exports, wrong page, fragment and synthetic corpus before analysis",async()=>{
  const url="https://site.test/page",config={target:url};
  const html="<html><body>Full page</body></html>";
  await assert.rejects(()=>prepareRealPage({terms:[]},html,config),/complete saved/);
  const saved={format:"bar-corpus-v1",queries:["car"],stopWords:[],stopPhrases:[],snapshot:{version:5,id:"fixture",own:{url},competitors:[{url:"https://competitor.test/page"}]}};
  await assert.rejects(()=>prepareRealPage(saved,html,{target:"https://another.test/page"}),/target page/);
  await assert.rejects(()=>prepareRealPage(saved,"<p>SEO text</p>",config),/Full original HTML/);
  await assert.rejects(()=>prepareRealPage(saved,html,config),/Synthetic or non-public/);
});
