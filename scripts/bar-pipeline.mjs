import { mkdir,readFile,writeFile,rename,stat,rm } from "node:fs/promises";
import { join,resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { searchWithBudget } from "./bar-search.mjs";
import { collectSavedSearch } from "./bar-collect.mjs";
import { exportOffline } from "./bar-offline.mjs";
import { initChatSession } from "./bar-chat-session.mjs";
import { runJob,localProvider } from "./bar-job.mjs";
import { codexProvider } from "./bar-codex-provider.mjs";
import { prepareEditorialInput } from "./bar-editorial-input.mjs";
import { discoverCommercialBlocks } from "./bar-auto-blocks.mjs";
import { classifyEditorial,editorialCodexProvider } from "./bar-editorial-classify.mjs";
import { exportHtmlArchive,verifyHtmlArchive } from "./bar-html-archive.mjs";
import { analyzeCommercialArchive,commercialContext } from "./bar-commercial-analysis.mjs";

const json=async path=>JSON.parse((await readFile(path,"utf8")).replace(/^\uFEFF/u,""));
const save=(path,value)=>writeFile(path,JSON.stringify(value,null,2),{encoding:"utf8",flag:"wx"});
const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const exists=async path=>{try{await stat(path);return true;}catch(error){if(error?.code==="ENOENT")return false;throw error;}};
const present=x=>typeof x==="string"&&Boolean(x.trim());
const baseResult=(state,extra={})=>({format:"bar-pipeline-status-v1",state,publicationAuthorized:false,...extra});

// Explicitly scoped to existing commercial pages. Never take credentials,
// executable paths, budget or network permissions from model-controlled data.
function validateSpec(spec,permissions){
  if(spec?.format!=="bar-site-pipeline-v1"||!["baseline","saved-search","xmlriver"].includes(spec.inputMode))
    throw new Error("Expected existing-page pipeline specification");
  const config=spec.editorial??spec.policy;
  if(spec.quantitativePlanningRequired===true&&!Array.isArray(config?.quantitativeBlocks))throw new Error("Quantitative block manifest required before preparing pipeline");
  if(Boolean(spec.editorial)===Boolean(spec.policy)||!present(spec.sourceHtml)||spec.sourceHtml.length>2_000_000||!config||
    !["target","intent"].every(key=>present(config[key]))||
    !Array.isArray(config.protectedFragments)||!config.protectedFragments.length||
    !config.protectedFragments.every(x=>present(x)&&spec.sourceHtml.includes(x))||
    !Number.isSafeInteger(config.maxIterations??3)||(config.maxIterations??3)<1||(config.maxIterations??3)>5)
    throw new Error("Full source HTML and one editorial configuration required");
  if(spec.editorial){
    if(!Array.isArray(config.evidence)||!config.evidence.length||config.evidence.some(x=>!present(x?.fact)||!present(x?.source))||
      !Number.isSafeInteger(config.batchSize??150)||(config.batchSize??150)<25||(config.batchSize??150)>300)
      throw new Error("Sourced facts and valid classification batch size required");
  }else if(!["commercialMatrix","semanticPlan","evidence"].every(key=>present(config[key]))||!Array.isArray(config.exclusions))
    throw new Error("Reviewed editorial policy required");
  const target=new URL(config.target);
  if(!["http:","https:"].includes(target.protocol)||target.username||target.password||target.hash)
    throw new Error("Policy target must be an exact page URL");
  if(spec.inputMode==="baseline"){
    if(!spec.baseline?.snapshot||spec.baseline.snapshot.own.url!==target.href)
      throw new Error("Baseline must belong to the exact target URL");
    return;
  }
  if(permissions?.allowDirectHttp!==true)throw new Error("Explicit direct HTTP permission required");
  if(!spec.collection||spec.collection.mode==="new-page"||spec.collection.mode==="publication"||
    spec.collection.ownPage?.url!==target.href||spec.collection.ownPage.text!==undefined||
    !Array.isArray(spec.collection.queries)||!spec.collection.queries.length||
    spec.collection.queries.length>20||spec.collection.queries.some(x=>!present(x)||x.length>160))
    throw new Error("Collection must use exact existing own URL and valid queries");
  if(spec.inputMode==="saved-search"){
    if(spec.search?.format!=="bar-search-v1"||!spec.search.complete||spec.search.input?.ownUrl!==target.href)
      throw new Error("Complete saved search for exact target required");
  }else{
    if(!Number.isSafeInteger(permissions.xmlriverRequests)||permissions.xmlriverRequests<1||permissions.xmlriverRequests>5)
      throw new Error("Explicit XMLRiver budget required");
    if(spec.searchInput?.ownUrl!==target.href||!present(spec.searchInput.query)||
      !["yandex","google"].includes(spec.searchInput.engine)||
      !Number.isSafeInteger(spec.searchInput.count)||spec.searchInput.count<1||spec.searchInput.count>50)
      throw new Error("Search input must match target and valid parameters");
  }
}
async function checkpoint(root,name,value){
  const path=join(root,name+".json");
  await save(path+".tmp",value);
  await rename(path+".tmp",path);
}
async function readReady(root){
  const ready=await json(join(root,"ready.json"));
  const spec=await json(join(root,"spec.json"));
  const baseline=await json(join(root,"baseline","report.json"));
  if(ready.format!=="bar-pipeline-ready-v1"||ready.specSha256!==hash(spec)||
    ready.baselineSha256!==hash(baseline)||ready.snapshotId!==baseline.snapshot.id)
    throw new Error("Pipeline checkpoint changed; do not resume");
  if(ready.archiveSha256){
    const archive=await verifyHtmlArchive(join(root,"html-archive"),baseline.snapshot);
    if(hash(archive)!==ready.archiveSha256)throw new Error("Archive manifest changed");
  }
  if(ready.commercialSha256){
    const commercial=await json(join(root,"commercial-analysis.json"));
    if(hash(commercial)!==ready.commercialSha256||commercial.snapshotId!==baseline.snapshot.id)throw new Error("Commercial analysis checkpoint changed");
  }
  return {ready,spec,baseline};
}
export async function preparePipeline(root,spec,permissions={},deps={}){
  // Derive only the supported city profile; unsupported templates fail before collection or model use.
  if(spec?.quantitativePlanningRequired===true){
    const field=spec.editorial?"editorial":"policy";
    const config=spec[field];
    if(config&&config.quantitativeBlocks===undefined){
      const map=discoverCommercialBlocks(spec.sourceHtml,{protectedFragments:config.protectedFragments,profileId:spec.blockProfile});
      spec={...spec,[field]:{...config,quantitativeBlocks:map.blocks,maxIterations:config.maxIterations??2}};
    }
  }
  validateSpec(spec,permissions);
  // New directory only. An interrupted initial search must never be rerun by
  // resuming this directory, even if the upstream response was lost.
  await mkdir(root);
  const frozen=JSON.parse(JSON.stringify(spec));
  await save(join(root,"spec.json"),frozen);
  const specSha256=hash(frozen);
  let baseline,archiveSha256=null;
  let accounting={xmlriverAttemptsThisPreparation:0,directAttemptsThisPreparation:0};
  if(frozen.inputMode==="baseline"){
    baseline=frozen.baseline;
  }else{
    let search=frozen.search;
    if(frozen.inputMode==="xmlriver"){
      await save(join(root,"search-started.json"),{specSha256,authorizedRequests:permissions.xmlriverRequests});
      try{search=await (deps.search??searchWithBudget)(frozen.searchInput,permissions.xmlriverRequests);}
      catch{return baseResult("search-interrupted",{reason:"No automatic retry; inspect initial search reservation"});}
      await checkpoint(root,"search-result",search);
      accounting.xmlriverAttemptsThisPreparation=search.actualAttempts;
      if(!search.complete)return baseResult("search-incomplete",accounting);
    }else await checkpoint(root,"search-result",search);
    await save(join(root,"collection-started.json"),{specSha256,searchSha256:hash(search)});
    let collected;
    try{collected=await (deps.collect??collectSavedSearch)(search,frozen.collection);}
    catch{return baseResult("collection-interrupted",{...accounting,reason:"Saved search retained; no automatic reload"});}
    await checkpoint(root,"collection",collected.collection);
    accounting.directAttemptsThisPreparation=collected.collection.directAttempts;
    baseline=collected.result;
    const archive=await exportHtmlArchive(baseline,collected.htmlArchive??[],join(root,"html-archive"));
    archiveSha256=hash(archive);
    if(!collected.collection.complete){
      await exportOffline(baseline,join(root,"incomplete-corpus"));
      return baseResult("collection-incomplete",accounting);
    }
  }
  await exportOffline(baseline,join(root,"baseline"));
  // initChatSession re-analyzes the supplied full HTML and checks calibration.
  // No model invocation before this check succeeds.
  let session=null,editorialInputSha256=null,commercialSha256=null,context;
  if(archiveSha256){
    const analysis=await analyzeCommercialArchive(join(root,"html-archive"),baseline.snapshot,frozen.sourceHtml);
    await checkpoint(root,"commercial-analysis",analysis);
    commercialSha256=hash(analysis);
    context=commercialContext(analysis);
  }
  if(frozen.editorial){
    const input=await prepareEditorialInput(baseline,frozen.sourceHtml,{...frozen.editorial,competitorContext:context});
    await checkpoint(root,"editorial-input",input);
    editorialInputSha256=hash(input);
  }else session=await initChatSession(join(root,"session"),baseline,frozen.sourceHtml,frozen.policy);
  // Hash the persisted report, since JSON serialization omits undefined keys.
  await checkpoint(root,"ready",{format:"bar-pipeline-ready-v1",specSha256,
    baselineSha256:hash(await json(join(root,"baseline","report.json"))),snapshotId:baseline.snapshot.id,accounting,archiveSha256,editorialInputSha256,commercialSha256});
  return baseResult("ready",{snapshotId:baseline.snapshot.id,accounting,sessionStatus:session?.status??null});
}
export async function continuePipeline(root,provider,options={}){
  if(!await exists(join(root,"ready.json")))return baseResult("initial-stage-not-complete",{reason:"Resume never repeats initial search or collection"});
  const lock=join(root,".pipeline-lock");
  await mkdir(lock);
  try{
    const {ready,spec,baseline}=await readReady(root);
    if(spec.editorial){
      const input=await json(join(root,"editorial-input.json"));
      if(hash(input)!==ready.editorialInputSha256)throw new Error("Editorial input checkpoint changed");
      if(typeof options.classifier!=="function")return baseResult("classification-required",{accounting:ready.accounting});
      const classificationDir=join(root,"classification");
      const review=await classifyEditorial(classificationDir,input,baseline,spec.sourceHtml,options.classifier,{
        batchSize:spec.editorial.batchSize??150,maxCalls:options.maxClassificationCalls??1,resume:await exists(classificationDir),bestEffort:options.bestEffort===true,conservativeFallback:options.conservativeFallback===true});
      if(review.state!=="policy-compiled")return baseResult("classification-"+review.state,{classification:review,accounting:ready.accounting});
      const policy=await json(review.policyFile);
      const sessionDir=join(root,"session");
      if(!await exists(sessionDir))await initChatSession(sessionDir,baseline,spec.sourceHtml,policy);
      else{
        const state=await json(join(sessionDir,"session.json"));
        const expected={...policy,protectedFragments:[...new Set(policy.protectedFragments)]};
        if(hash(state.baseline)!==hash(baseline)||state.sourceHtml!==spec.sourceHtml||hash(state.policy)!==hash(expected))
          throw new Error("Session baseline or compiled policy changed");
      }
    }
    const result=await runJob(join(root,"session"),provider);
    return {...result,format:"bar-pipeline-status-v1",accounting:ready.accounting,publicationAuthorized:false};
  }finally{await rm(lock,{recursive:true,force:true});}
}
export async function startPipeline(root,spec,permissions,provider,deps={}){
  if(typeof provider!=="function")throw new Error("Explicit editor required");
  if(spec.editorial&&typeof deps.classifier!=="function")throw new Error("Explicit classification editor required");
  const prepared=await preparePipeline(root,spec,permissions,deps);
  return prepared.state==="ready"?continuePipeline(root,provider,deps):prepared;
}
async function main(){
  const [mode,root,...args]=process.argv.slice(2);
  if(!root||!["start","resume"].includes(mode))throw new Error("Usage: bar-pipeline.mjs start job-dir spec.json [--allow-direct-http] [--authorize-xmlriver-requests N] (--provider editor.mjs | --codex ABSOLUTE --allow-chatgpt-usage --max-editor-calls N) | resume job-dir [editor flags]");
  const directory=resolve(root);
  const specPath=mode==="start"?args.shift():null;
  if(mode==="start"&&!specPath)throw new Error("Specification required");
  const permissions={},flags=new Set();
  let editorPath,codexPath,allowChatgptUsage=false,maxCalls,maxClassificationCalls;
  while(args.length){
    const flag=args.shift();
    if(flags.has(flag))throw new Error("Duplicate flag");
    flags.add(flag);
    if(flag==="--allow-direct-http")permissions.allowDirectHttp=true;
    else if(flag==="--authorize-xmlriver-requests")permissions.xmlriverRequests=Number(args.shift());
    else if(flag==="--provider")editorPath=args.shift();
    else if(flag==="--codex")codexPath=args.shift();
    else if(flag==="--allow-chatgpt-usage")allowChatgptUsage=true;
    else if(flag==="--max-editor-calls")maxCalls=Number(args.shift());
    else if(flag==="--max-classification-calls")maxClassificationCalls=Number(args.shift());
    else throw new Error("Unknown flag");
  }
  if(mode==="resume"&&(permissions.allowDirectHttp||permissions.xmlriverRequests!==undefined))throw new Error("Resume is offline for BAR; no initial-network flags accepted");
  if(Boolean(editorPath)===Boolean(codexPath))throw new Error("Choose exactly one editor");
  if(editorPath&&(allowChatgptUsage||maxCalls!==undefined||maxClassificationCalls!==undefined))throw new Error("Codex flags require Codex editor");
  if(!await exists(resolve(editorPath??codexPath)))throw new Error("Editor not found");
  if(codexPath&&maxCalls===undefined)throw new Error("Explicit editor invocation limit required");
  const provider=editorPath?localProvider(editorPath):codexProvider({executable:codexPath,allowChatgptUsage,maxCalls});
  const options={};
  if(maxClassificationCalls!==undefined){
    options.maxClassificationCalls=maxClassificationCalls;
    options.classifier=editorialCodexProvider({executable:codexPath,allowChatgptUsage,maxCalls:maxClassificationCalls});
  }
  const result=mode==="start"?await startPipeline(directory,await json(specPath),permissions,provider,options):await continuePipeline(directory,provider,options);
  console.log(JSON.stringify(result,null,2));
  if(result.state!=="completed")process.exitCode=2;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
