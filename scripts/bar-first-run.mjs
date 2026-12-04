import { mkdir, readFile, writeFile, chmod } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

const read = async path => JSON.parse((await readFile(path,"utf8")).replace(/^\uFEFF/u,""));
const save = (path,value) => writeFile(path,JSON.stringify(value,null,2),{encoding:"utf8",flag:"wx",mode:0o600});

export function validateConfig(raw){
  const target=new URL(raw.ownUrl);
  if(!["https:","http:"].includes(target.protocol)||target.username||target.password||target.hash||!target.hostname.includes(".")||
    typeof raw.query!=="string"||raw.query.trim().length<2||raw.query.length>160||
    !Array.isArray(raw.queries)||raw.queries.length<1||raw.queries.length>20||
    raw.queries.some(q=>typeof q!=="string"||!q.trim()||q.length>160)||
    !/^[0-9]{1,8}$/u.test(raw.region)||!Number.isSafeInteger(raw.count)||raw.count<1||raw.count>10)
    throw new Error("Invalid search configuration");
  if(Object.keys(raw).some(k=>!["ownUrl","query","queries","region","count","engine","device","language"].includes(k)))
    throw new Error("Only search fields allowed; no credentials in config");
  return {ownUrl:target.href,query:raw.query.trim(),queries:raw.queries.map(q=>q.trim()),region:String(raw.region),
    count:raw.count,engine:"yandex",device:"desktop",language:"ru"};
}

export async function startFirstRun(root,raw,budget,deps){
  if(budget!==1)throw new Error("Exactly one explicitly authorized XMLRiver request required");
  if(!process.env.XMLRIVER_USER?.trim()||!process.env.XMLRIVER_KEY?.trim())throw new Error("XMLRiver runtime credentials missing");
  const config=validateConfig(raw);
  await mkdir(root,{mode:0o700});
  await chmod(root,0o700);
  await save(join(root,"input.json"),config);
  await save(join(root,"search-started.json"),{authorizedRequests:1});
  const searchInput={...config};
  delete searchInput.queries;
  // Any timeout leaves the marker. Never retry the paid operation.
  const search=await deps.search(searchInput,1);
  await save(join(root,"search-result.json"),search);
  return collectFirstRun(root,deps);
}
export async function collectFirstRun(root,deps){
  const config=validateConfig(await read(join(root,"input.json")));
  const search=await read(join(root,"search-result.json"));
  const {queries,...expected}=config;
  if(search.format!=="bar-search-v1"||!search.complete||search.actualAttempts!==1||search.authorizedRequests!==1||
    !isDeepStrictEqual(search.input,expected)||!Array.isArray(search.competitors)||search.competitors.length!==config.count)
    throw new Error("Saved search incomplete or mismatched. Do not retry the paid search.");
  const output=join(root,"collection");
  await mkdir(output,{mode:0o700});
  const {result,collection,htmlArchive}=await deps.collect(search,{queries,language:"ru",ownPage:{url:config.ownUrl}});
  await save(join(output,"collection.json"),collection);
  await deps.exportReport(result,join(output,"baseline"));
  const archive=join(output,"html-archive");
  await deps.exportArchive(result,htmlArchive,archive);
  const manifest=await deps.verifyArchive(archive,result.snapshot);
  const own=manifest.entries.find(row=>row.role==="own");
  let calibrated=false;
  if(collection.complete&&manifest.completeCompetitors&&own?.complete){
    const html=await readFile(join(archive,own.file),"utf8");
    if(/<html(?:\s|>)/iu.test(html)&&/<body(?:\s|>)/iu.test(html)&&/<\/html\s*>/iu.test(html)){
      const restored=await deps.offline({format:"bar-corpus-v1",snapshot:result.snapshot,queries:result.meta.queries,
        stopWords:result.meta.stopWords??[],stopPhrases:result.meta.stopPhrases??[],ownHtml:html});
      calibrated=restored.snapshot.id===result.snapshot.id&&
        isDeepStrictEqual(restored.snapshot.competitors,result.snapshot.competitors)&&
        isDeepStrictEqual(restored.snapshot.own.zones,result.snapshot.own.zones)&&
        isDeepStrictEqual(restored.summary,result.summary);
      if(calibrated)await writeFile(join(output,"original.html.txt"),html,{flag:"wx",mode:0o600,encoding:"utf8"});
    }
  }
  const status={state:calibrated?"baseline-ready":"blocked",snapshotId:result.snapshot.id,calibrated,
    expected:collection.expected,analyzed:collection.analyzed,xmlriverAttemptsInSavedSearch:search.actualAttempts,
    xmlriverAttemptsDuringCollection:0,publicationAuthorized:false};
  await save(join(output,"status.json"),status);
  return status;
}
async function main(){
  const [mode,job,...args]=process.argv.slice(2);
  if(!job||!["start","collect-saved"].includes(mode))throw new Error("Expected start or collect-saved");
  if(mode==="start"&&(args.length!==3||args[1]!=="--authorize-xmlriver-requests"||args[2]!=="1"))throw new Error("Explicit one-request budget required");
  if(mode==="collect-saved"&&args.length)throw new Error("No network budget accepted when restoring saved search");
  const [{searchWithBudget},{collectSavedSearch},{exportOffline,analyzeOffline},{exportHtmlArchive,verifyHtmlArchive}]=await Promise.all([
    import("./bar-search.mjs"),import("./bar-collect.mjs"),import("./bar-offline.mjs"),import("./bar-html-archive.mjs")]);
  const deps={search:searchWithBudget,collect:collectSavedSearch,exportReport:exportOffline,offline:analyzeOffline,
    exportArchive:exportHtmlArchive,verifyArchive:verifyHtmlArchive};
  const result=mode==="start"?await startFirstRun(resolve(job),await read(args[0]),1,deps):await collectFirstRun(resolve(job),deps);
  console.log(JSON.stringify(result,null,2));
  if(!result.calibrated)process.exitCode=2;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{await main()}catch{console.error("BAR stopped. Keep private job files. Do not repeat a paid search automatically.");process.exitCode=1;}
}
