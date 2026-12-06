import {mkdir,writeFile,rm} from "node:fs/promises";
import {join,isAbsolute,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {analyzeOffline} from "./bar-offline.mjs";
import {preparePipeline,continuePipeline} from "./bar-pipeline.mjs";
import {discoverCommercialBlocks,htmlTokens} from "./bar-auto-blocks.mjs";
import {codexProvider} from "./bar-codex-provider.mjs";
import {editorialCodexProvider} from "./bar-editorial-classify.mjs";
import {DIRECT_MODE,makeDirectPolicy} from "./bar-direct-editor.mjs";
import {resolveProject} from "./bar-project-registry.mjs";
import {checkedInput,updateJob,exists,readJson,atomicJson} from "./bar-managed-job-store.mjs";
function providerConfig(env){
 if(env.BAR_ALLOW_CHATGPT_USAGE!=="1"||!env.BAR_CODEX_EXECUTABLE||!isAbsolute(env.BAR_CODEX_EXECUTABLE))return null;
 const classification=Number(env.BAR_CLASSIFICATION_CALL_LIMIT),editor=Number(env.BAR_CONTENT_CALL_LIMIT);
 if(!Number.isInteger(classification)||classification<1||classification>5||!Number.isInteger(editor)||editor<1||editor>2)return null;
 return {executable:env.BAR_CODEX_EXECUTABLE,allowChatgptUsage:true,classification,editor};
}
export async function executeStoredJob(dir,{env=process.env,prepare=preparePipeline,proceed=continuePipeline,analyze=analyzeOffline,makeClassifier=editorialCodexProvider,makeEditor=codexProvider}={}){
 const lock=join(dir,"worker.lock"),pipeline=join(dir,"pipeline");
 await mkdir(lock,{mode:0o700}); // Never remove another worker's or an interrupted worker's lock.
 const cancelled=()=>exists(join(dir,"cancel-requested"));
 const finish=(status,stage,extra={})=>updateJob(dir,{status,stage,...extra,pid:null});
 const cancellation=()=>finish("cancelled","cancelled",{reason:"CANCELLED_WITH_CHECKPOINTS_RETAINED"});
 try{
  const input=await checkedInput(dir),project=resolveProject(input.projectId,input.targetUrl);
  await updateJob(dir,{status:"running",stage:"validate",pid:process.pid,reason:null});
  if(await cancelled())return await cancellation();
  if(!await exists(join(pipeline,"ready.json"))){
   if(await exists(pipeline))return await finish("blocked","prepare",{reason:"INITIAL_PREPARATION_INTERRUPTED_NO_REPLAY"});
   await updateJob(dir,{stage:"restore-corpus"});
   const baseline=input.corpus.format==="bar-corpus-v1"?await analyze({snapshot:input.corpus.snapshot,queries:input.corpus.queries,stopWords:input.corpus.stopWords??[],stopPhrases:input.corpus.stopPhrases??[]}):input.corpus;
   if(await cancelled())return await cancellation();
   const catalog=htmlTokens(input.sourceHtml).find(t=>t.name==="lr-whitelabel"&&!t.closing);
   if(!catalog)return await finish("blocked","map-blocks",{reason:"KNOWN_CATALOG_TAG_REQUIRED"});
   const protectedFragments=[catalog.raw];
   discoverCommercialBlocks(input.sourceHtml,{protectedFragments,profileId:project.blockProfile});
   const evidence=[{fact:"В исходной HTML-странице присутствует каталог lr-whitelabel. Сохранить параметры; это не подтверждает наличие машин или текущие цены.",source:input.targetUrl},...input.evidence];
   const spec=input.workflow===DIRECT_MODE?{format:"bar-site-pipeline-v1",inputMode:"baseline",baseline,sourceHtml:input.sourceHtml,policy:makeDirectPolicy(baseline,input.sourceHtml,{evidence:input.evidence,competitorContext:input.competitorContext})}:{format:"bar-site-pipeline-v1",inputMode:"baseline",quantitativePlanningRequired:true,blockProfile:project.blockProfile,baseline,sourceHtml:input.sourceHtml,editorial:{target:input.targetUrl,intent:"Выбор и бронирование автомобиля в целевом городе. Сохранить условия, проверить новые утверждения.",evidence,protectedFragments,maxIterations:2,batchSize:150}};
   await updateJob(dir,{stage:"prepare-editorial-input",baselineSummary:baseline.summary});
   const ready=await prepare(pipeline,spec,{});
   if(ready.state!=="ready")return await finish("blocked","prepare",{reason:ready.state,accounting:ready.accounting??null});
   await updateJob(dir,{stage:"prepared",accounting:ready.accounting});
  }
  if(await cancelled())return await cancellation();
  const config=providerConfig(env);
  if(!config)return await finish("blocked","editor",{reason:"AI_PROVIDER_NOT_CONFIGURED"});
  const usagePath=join(dir,"model-usage.json");
  const usage=await exists(usagePath)?await readJson(usagePath):{classification:0,editor:0};
  const reserve=async(kind,limit,call)=>{
   if(await cancelled())throw Error("Cancelled");
   if(!Number.isInteger(usage[kind])||usage[kind]<0||usage[kind]>=limit)throw Error("Persistent model budget exhausted");
   usage[kind]++;await atomicJson(usagePath,usage);
   await updateJob(dir,{stage:kind==="classification"?"classify":"edit-and-verify",modelUsage:{...usage}});
   return call();
  };
  const classifier=input.workflow===DIRECT_MODE?null:makeClassifier({...config,maxCalls:config.classification}),editor=makeEditor({...config,maxCalls:config.editor});
  await updateJob(dir,{stage:"execute-pipeline"});
  const result=await proceed(pipeline,request=>reserve("editor",config.editor,()=>editor(request)),input.workflow===DIRECT_MODE?{}:{classifier:request=>reserve("classification",config.classification,()=>classifier(request)),maxClassificationCalls:config.classification,bestEffort:true,conservativeFallback:true});
  if(await cancelled())return await cancellation();
  const round=result.reportDirectory?.match(/(?:^|[\\/])(round-\d{2})$/u)?.[1]??null;
  const reportRound=round&&/^round-0[0-3]$/u.test(round)?round:null;
  const verification=reportRound?await readJson(join(pipeline,"session",reportRound,"verification.json")):null;
  const finalData={reportRound,metrics:verification?.metrics??null,compliance:verification?{...verification.compliance,rows:undefined}:null,quantitativeBlockers:input.workflow===DIRECT_MODE?null:result.quantitativeBlockers??null,deferredCount:input.workflow===DIRECT_MODE?null:result.deferredRequirements?.length??null,...(input.workflow===DIRECT_MODE?{classificationPerformed:false,commercialArchiveIncluded:Boolean(input.competitorContext)}:{})};
  if(result.state==="completed"&&result.selectedIteration>0)return await finish("completed_candidate","review-required",{result:{...finalData,selectedIteration:result.selectedIteration,numericalTargetsMet:result.numericalTargetsMet,status:result.status},reason:"WORDPRESS_RENDER_AND_RELEASE_GATE_REQUIRED"});
  return await finish("blocked","review-required",{reason:result.state==="completed"?(result.stopReason??"SOURCE_RETAINED"):result.state,result:{...finalData,diagnosticCode:result.diagnosticCode??null,status:result.status??null,selectedIteration:result.selectedIteration??0,numericalTargetsMet:result.numericalTargetsMet??false}});
 }catch(e){
  if(await cancelled())return await cancellation();
  await writeFile(join(dir,"diagnostic.txt"),String(e?.message??"Unexpected failure").slice(0,1000),{mode:0o600});
  return await finish("failed","failed",{reason:"LOCAL_PIPELINE_ERROR_CHECK_PRIVATE_DIAGNOSTIC"});
 }finally{await rm(lock,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const dir=process.argv[2];if(!dir||process.argv.length!==3)throw Error("One trusted job directory required");await executeStoredJob(resolve(dir));
}
