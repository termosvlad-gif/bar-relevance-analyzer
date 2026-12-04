import { readFile,mkdir,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { analyzeOffline,exportOffline } from "./bar-offline.mjs";
import { prepareEditorialInput } from "./bar-editorial-input.mjs";

const hash=value=>createHash("sha256").update(value).digest("hex");
const json=async path=>JSON.parse((await readFile(path,"utf8")).replace(/^\uFEFF/u,""));
const normalize=value=>JSON.parse(JSON.stringify(value));
export async function prepareRealPage(saved,sourceHtml,editorial){
  if(saved?.format!=="bar-corpus-v1"||saved.snapshot?.version!==5||!saved.snapshot.id||
    !Array.isArray(saved.queries)||!saved.queries.length||!Array.isArray(saved.stopWords)||!Array.isArray(saved.stopPhrases)||
    !Array.isArray(saved.snapshot.competitors)||!saved.snapshot.competitors.length)
    throw new Error("A complete saved bar-corpus-v1 snapshot is required; PDF and CSV cannot replace it");
  if(!editorial?.target||saved.snapshot.own?.url!==new URL(editorial.target).href)
    throw new Error("Saved corpus does not belong to target page");
  if(typeof sourceHtml!=="string"||!/<html(?:\s|>)/iu.test(sourceHtml)||!/<body(?:\s|>)/iu.test(sourceHtml)||
    !/<\/html\s*>/iu.test(sourceHtml))throw new Error("Full original HTML document required, not an SEO fragment");
  // Require actual public-looking URL documents. This is not proof of their
  // provenance; operator must confirm they are the real search corpus.
  const urls=saved.snapshot.competitors.map(row=>row.url);
  for(const value of urls){
    let url;
    try{url=new URL(value);}catch{throw new Error("Competitor URL missing; synthetic text corpora cannot qualify");}
    if(!["https:","http:"].includes(url.protocol)||url.username||url.password||
      !url.hostname.includes(".")||/\.(?:test|example|invalid|localhost|local)$/iu.test(url.hostname)||
      /^(?:example\.(?:com|org|net)|localhost)$/iu.test(url.hostname))
      throw new Error("Synthetic or non-public competitor URL; real corpus required");
  }
  if(new Set(urls).size!==urls.length||urls.includes(saved.snapshot.own.url))throw new Error("Duplicate or own URL in competitor corpus");
  const baseline=await analyzeOffline(saved);
  if(baseline.snapshot.id!==saved.snapshot.id||
    !isDeepStrictEqual(normalize(baseline.snapshot.competitors),normalize(saved.snapshot.competitors))||
    !isDeepStrictEqual(normalize(baseline.snapshot.own.zones),normalize(saved.snapshot.own.zones))||
    !isDeepStrictEqual(baseline.meta.queries,saved.queries)||
    !isDeepStrictEqual(baseline.meta.stopWords??[],saved.stopWords)||
    !isDeepStrictEqual(baseline.meta.stopPhrases??[],saved.stopPhrases))
    throw new Error("Restored corpus or settings differ from saved snapshot");
  // The existing editor input verifier recalculates exact source HTML against
  // this restored report. Any mismatch blocks further steps before model use.
  const input=await prepareEditorialInput(baseline,sourceHtml,editorial);
  const spec={format:"bar-site-pipeline-v1",inputMode:"baseline",sourceHtml,baseline,editorial};
  return {baseline,input,spec,preflight:{format:"bar-real-page-preflight-v1",target:editorial.target,
    snapshotId:baseline.snapshot.id,competitors:urls,sourceSha256:hash(sourceHtml),corpusSha256:hash(JSON.stringify(saved.snapshot.competitors)),
    queries:saved.queries,summary:baseline.summary,recommendations:input.semanticRows.filter(row=>row.action!=="retain").length,
    sourceCalibrationPassed:true,paidSearchCalls:0,modelCalls:0,publicationAuthorized:false,
    provenanceReviewRequired:true,competitorHtmlAvailable:false,
    note:"No new fetch. Confirm saved real search provenance, full original HTML, facts and protected fragments. Snapshot-only mode cannot reconstruct competitor HTML."}};
}
async function main(){
  const [snapshotPath,htmlPath,configPath,output,...rest]=process.argv.slice(2);
  if(!snapshotPath||!htmlPath||!configPath||!output||rest.length)
    throw new Error("Usage: bar-real-page-preflight.mjs snapshot.json original.html editorial.json new-output-dir");
  const result=await prepareRealPage(await json(snapshotPath),await readFile(htmlPath,"utf8"),await json(configPath));
  await mkdir(output);
  await exportOffline(result.baseline,join(output,"baseline"));
  for(const [name,value] of [["spec.json",result.spec],["editorial-input.json",result.input],["preflight.json",result.preflight]])
    await writeFile(join(output,name),JSON.stringify(value,null,2),{encoding:"utf8",flag:"wx"});
  console.log(JSON.stringify(result.preflight,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
