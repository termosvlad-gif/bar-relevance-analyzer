// Import already acquired, operator-reviewed HTML. No DNS, HTTP, proxy or
// credentials are used by the importer. The worker only sees local responses.
import { readFile, mkdir, writeFile, lstat, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isIP } from "node:net";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { callWorker } from "./bar-worker.mjs";
import { exportOffline, analyzeOffline } from "./bar-offline.mjs";
import { exportHtmlArchive, verifyHtmlArchive } from "./bar-html-archive.mjs";
import { stopTermPresetFor } from "../lib/default-stop-terms.ts";

const MAX_BYTES=2_000_000;
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const save=(path,value)=>writeFile(path,JSON.stringify(value,null,2),{flag:"wx",mode:0o600});
function checkedUrl(value){
  const u=new URL(value);
  const host=u.hostname.toLowerCase().replace(/\.$/u,"");
  if(!["https:","http:"].includes(u.protocol)||u.username||u.password||u.hash||u.port||
    !host.includes(".")||isIP(host.replace(/^\[|\]$/gu,""))||/\.(?:local|localhost)$/u.test(host)||
    ["xmlriver.com","firecrawl.dev","openai.com"].some(x=>host===x||host.endsWith("."+x)))
    throw new Error("Expected public website URL");
  return u.href;
}

export async function importHtmlCorpus(manifestPath,output){
  const source=JSON.parse((await readFile(manifestPath,"utf8")).replace(/^\uFEFF/u,""));
  if(source.format!=="bar-local-html-v1"||source.selection!=="manual"||
    !Array.isArray(source.queries)||source.queries.length<1||source.queries.length>20||
    source.queries.some(q=>typeof q!=="string"||!q.trim()||q.length>160)||
    !Array.isArray(source.competitors)||source.competitors.length<3||source.competitors.length>10)
    throw new Error("Manual corpus requires 3–10 reviewed competitors and 1–20 queries");
  const root=await realpath(dirname(manifestPath));
  const docs=[source.own,...source.competitors];
  const pages=new Map();
  for(const row of docs){
    const url=checkedUrl(row.url);
    if(pages.has(url)||typeof row.file!=="string"||!/^[-A-Za-z0-9_]+\.html(?:\.txt)?$/u.test(row.file)||
      typeof row.name!=="string"||!row.name.trim()||row.name.length>200)
      throw new Error("Invalid or duplicate local document");
    const path=join(root,row.file);
    const info=await lstat(path);
    if(!info.isFile()||info.size>MAX_BYTES||info.size<80)throw new Error("Expected bounded regular HTML file");
    const bytes=await readFile(path);
    if(bytes.length>MAX_BYTES)throw new Error("HTML exceeds limit");
    const html=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    if(!/<html(?:\s|>)/iu.test(html)||!/<title(?:\s|>)/iu.test(html)||!/<body(?:\s|>)/iu.test(html)||!/<\/html\s*>/iu.test(html))
      throw new Error("Full UTF-8 HTML required");
    pages.set(url,{url,name:row.name,bytes,html,sha256:hash(bytes)});
  }
  const [own,...competitors]=[...pages.values()];
  const preset=stopTermPresetFor("ru");
  const payload={language:"ru",queries:source.queries,serpQuery:source.queries[0],
    ownPage:{url:own.url,name:own.name},
    competitors:competitors.map(p=>({url:p.url,name:p.name})),
    stopWords:preset.words,stopPhrases:preset.phrases,
    search:{region:"Ручной подбор — не поисковая выдача",found:competitors.length}};
  await mkdir(output,{mode:0o700});
  let reads=0,blocked=0;
  const originalFetch=globalThis.fetch;
  let result;
  globalThis.fetch=async(resource,options={})=>{
    const url=new URL(resource instanceof URL?resource.href:typeof resource==="string"?resource:resource.url);
    const page=pages.get(url.href);
    if(!page||(options.method??"GET").toUpperCase()!=="GET"||options.redirect!=="manual"||reads>=4*pages.size){
      blocked++;throw new Error("Local import: all non-file requests blocked");
    }
    reads++;
    return new Response(page.bytes,{status:200,headers:{"content-type":"text/html; charset=utf-8"}});
  };
  try{
    const response=await callWorker("/api/analyze-run",payload,()=>reads+blocked);
    if(!response.response.ok||blocked)throw new Error("Local import failed or attempted external requests");
    result=response.result;
  }finally{globalThis.fetch=originalFetch;}
  if(result.snapshot.own.url!==own.url||result.snapshot.own.truncated||
    result.snapshot.competitors.length!==competitors.length||
    result.snapshot.competitors.some(p=>p.truncated||!pages.has(p.url)||p.url===own.url))
    throw new Error("Incomplete corpus; no baseline released");
  const records=[...pages.values()].map(p=>({url:p.url,complete:true,bytes:p.bytes,status:200,contentType:"text/html; charset=utf-8"}));
  const archive=join(output,"html-archive");
  await exportHtmlArchive(result,records,archive);
  const verified=await verifyHtmlArchive(archive,result.snapshot);
  if(!verified.completeCompetitors||verified.entries.some(p=>!p.complete))throw new Error("Incomplete HTML archive");
  const restored=await analyzeOffline({format:"bar-corpus-v1",snapshot:result.snapshot,queries:result.meta.queries,
    stopWords:result.meta.stopWords??[],stopPhrases:result.meta.stopPhrases??[],ownHtml:own.html});
  if(restored.snapshot.id!==result.snapshot.id||!isDeepStrictEqual(restored.snapshot.competitors,result.snapshot.competitors)||
    !isDeepStrictEqual(restored.snapshot.own.zones,result.snapshot.own.zones)||!isDeepStrictEqual(restored.summary,result.summary))
    throw new Error("Original HTML calibration mismatch");
  await exportOffline(result,join(output,"baseline"));
  await writeFile(join(output,"original.html.txt"),own.html,{flag:"wx",mode:0o600});
  const status={format:"bar-local-html-result-v1",state:"manual-baseline-ready",selection:"manual",
    searchEngineVerified:false,note:"Manually selected real HTML corpus, not verified Yandex ranking. Engine field in legacy report defaults to yandex; do not interpret as SERP provenance.",
    snapshotId:result.snapshot.id,documents:[...pages.values()].map(p=>({url:p.url,sha256:p.sha256})),
    localReads:reads,networkRequests:0,paidRequests:0,publicationAuthorized:false};
  await save(join(output,"provenance.json"),status);
  return status;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const [manifest,output,...rest]=process.argv.slice(2);
    if(!manifest||!output||rest.length)throw new Error("Usage: bar-import-html.mjs manifest.json new-output-dir");
    console.log(JSON.stringify(await importHtmlCorpus(resolve(manifest),resolve(output)),null,2));
  }catch(error){console.error(error instanceof Error?error.message:"Local import failed");process.exitCode=1;}
}
