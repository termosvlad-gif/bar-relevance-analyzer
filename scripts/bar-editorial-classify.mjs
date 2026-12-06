import { mkdir,readFile,writeFile,rename,rm,stat } from "node:fs/promises";
import { join,resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { prepareEditorialInput,compileEditorialPolicy } from "./bar-editorial-input.mjs";
import { codexStructuredProvider } from "./bar-codex-provider.mjs";
import { semanticPlacementHints } from "./bar-semantic-placement.mjs";

const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const json=async path=>JSON.parse((await readFile(path,"utf8")).replace(/^\uFEFF/u,""));
const save=(path,value)=>writeFile(path,JSON.stringify(value,null,2),{encoding:"utf8",flag:"wx"});
const exists=async path=>{try{await stat(path);return true;}catch(error){if(error?.code==="ENOENT")return false;throw error;}};
const nonempty=x=>typeof x==="string"&&Boolean(x.trim())&&x.length<=4000;
const shape=(required,properties)=>({type:"object",additionalProperties:false,required,properties});
const str={type:"string"};
const rowSchema=shape(["id","decision","priority","reason","block","target"],{
  id:str,decision:{type:"string",enum:["apply","exclude","defer"]},priority:{type:"string",enum:["P1","P2","P3","X"]},
  reason:str,block:str,target:{type:"integer"}});
const factorSchema=shape(["id","state","action","evidenceRefs"],{id:str,
  state:{type:"string",enum:["preserve","improve","not-applicable","unverified"]},action:str,evidenceRefs:{type:"array",items:{type:"integer"}}});
export const classificationSchema=shape(["commercialMatrix","decisions"],{
  commercialMatrix:{type:"array",items:factorSchema},decisions:{type:"array",items:rowSchema}});
const instruction="Ты коммерческий редактор и SEO-специалист. Классифицируй каждую переданную строку ровно один раз, не меняй ID. Факты и полезность важнее чисел. apply: релевантно, укажи блок и целое целевое число в исходном диапазоне, P1/P2/P3. exclude: только явный тематический шум с конкретной причиной, X, block пустая строка, target=0; точный ключ не исключать. defer: нужны данные, причина, block пустая строка, target=0; не угадывай. Для commercialMatrix верни ровно переданные факторы; improve допускается только с индексами предоставленных evidence, unverified для неподтвержденных фактов. Не выдавай статистику или наблюдения из competitorContext за подтвержденные условия нашей страницы. Используй competitorContext для сравнения структуры и выявления потенциальных пробелов; не копируй чужие цены, отзывы и обещания. Наблюдение not-detected не доказывает отсутствие блока. Если в context есть quantitativeBlocks, укажи в block точный ID разрешённого блока, совместимого с зоной строки. Не назначай новые понятия без подтверждения релевантности. placementHint — только машинная подсказка, не подтверждение частоты, факта или допустимости. locked-zone означает отсутствие разрешённого блока: не придумывай блок и не исключай требование автоматически. no-evidence требует проверки, а не переноса в FAQ. Не редактируй HTML, не меняй исходный корпус, не добавляй факты. Верни только структурированный JSON.";
function makeBatches(input,size){
  if(!Number.isSafeInteger(size)||size<25||size>300)throw new Error("Batch size must be 25–300");
  const {semanticRows,commercialMatrix,...context}=input;
  let pending=semanticRows.filter(row=>row.action!=="retain");
  if(Array.isArray(context.quantitativeBlocks)){
    const hints=semanticPlacementHints(pending,context.quantitativeBlocks);
    pending=pending.map((row,i)=>({...row,placementHint:hints[i]}));
  }
  // All rows, not just high-importance ones. Matrix is requested once.
  const count=Math.max(1,Math.ceil(pending.length/size));
  return Array.from({length:count},(_,index)=>{
    const batch={format:"bar-editorial-batch-v1",inputId:input.id,index,total:count,
      context:{...context,format:input.format},commercialMatrix:index===0?commercialMatrix:[],
      semanticRows:pending.slice(index*size,(index+1)*size)};
    return {...batch,batchId:digest(batch)};
  });
}
function exactKeys(row,keys){return row&&typeof row==="object"&&!Array.isArray(row)&&Object.keys(row).sort().join(",")===keys.slice().sort().join(",");}
export function validateClassificationBatch(batch,response){
  if(!exactKeys(response,["commercialMatrix","decisions"])||!Array.isArray(response.commercialMatrix)||!Array.isArray(response.decisions))
    throw new Error("Invalid classification output");
  const factors=new Set(batch.commercialMatrix.map(x=>x.id)),seenFactors=new Set();
  for(const row of response.commercialMatrix){
    if(!exactKeys(row,["id","state","action","evidenceRefs"])||!factors.has(row.id)||seenFactors.has(row.id)||
      !["preserve","improve","not-applicable","unverified"].includes(row.state)||!nonempty(row.action)||
      !Array.isArray(row.evidenceRefs)||!row.evidenceRefs.every(i=>Number.isSafeInteger(i)&&i>=0&&i<batch.context.evidence.length)||
      (row.state==="improve"&&!row.evidenceRefs.length))throw new Error("Invalid factor or evidence reference");
    seenFactors.add(row.id);
  }
  if(seenFactors.size!==factors.size)throw new Error("Missing commercial factors");
  const pending=new Map(batch.semanticRows.map(row=>[row.id,row])),seen=new Set();
  for(const row of response.decisions){
    if(!exactKeys(row,["id","decision","priority","reason","block","target"]))throw new Error("Invalid decision fields");
    const base=pending.get(row.id);
    if(!base||seen.has(row.id)||!["apply","exclude","defer"].includes(row.decision)||!nonempty(row.reason)||
      !["P1","P2","P3","X"].includes(row.priority)||typeof row.block!=="string"||
      !Number.isSafeInteger(row.target))throw new Error("Invalid or duplicate recommendation");
    if(row.decision==="apply"&&(!nonempty(row.block)||row.priority==="X"||row.target<base.min||row.target>base.max))
      throw new Error("Invalid applicable range or block");
    if(row.decision==="apply"&&batch.context.quantitativeBlocks!==undefined){const block=batch.context.quantitativeBlocks.find(b=>b.id===row.block);if(!block||(base.zone!=="all"&&!block.zones.includes(base.zone)))throw new Error("Invalid exact block ID for recommendation zone");}
    if(row.decision==="exclude"&&(base.keyMark==="Ключ"||row.priority!=="X"))throw new Error("Exact keyword cannot be excluded or exclusion priority invalid");
    if(row.decision!=="apply"&&(row.block!==""||row.target!==0))throw new Error("Non-applicable decision must not set target or block");
    seen.add(row.id);
  }
  if(seen.size!==pending.size)throw new Error("Missing semantic recommendations");
  return response;
}
export function editorialCodexProvider(config,run){
  const call=codexStructuredProvider(config,run);
  return batch=>call(batch,classificationSchema,instruction);
}
// Conservative fallback never labels a missing AI response as an AI decision.
// No exclusions, no factual approvals, all pending rows stay in the denominator.
export function conservativeClassification(batch){
  return {commercialMatrix:batch.commercialMatrix.map(x=>({id:x.id,state:"unverified",action:"Не получено решение ИИ; сохранить исходные условия и проверить отдельно.",evidenceRefs:[]})),
    decisions:batch.semanticRows.map(x=>({id:x.id,decision:"defer",priority:x.keyMark==="Ключ"?"P1":"P2",reason:"Решение ИИ не получено; требование остаётся в исходном ТЗ, без разрешения добавлять неподтверждённые сведения.",block:"",target:0}))};
}
const diagnosticCode=e=>e?.code==="CODEX_TIMEOUT"?"CODEX_TIMEOUT":e?.code==="CODEX_PROCESS_FAILED"?"CODEX_PROCESS_FAILED":e?.code==="CODEX_OUTPUT_INVALID"?"CODEX_OUTPUT_INVALID":"CLASSIFICATION_PROVIDER_OR_VALIDATION_FAILED";
export async function classifyEditorial(root,input,report,html,provider,{batchSize=150,maxCalls=1,resume=false,bestEffort=false,conservativeFallback=false}={}){
  if(conservativeFallback&&!bestEffort)throw new Error("Conservative fallback is for best-effort candidates only");
  if(typeof provider!=="function"||!Number.isSafeInteger(maxCalls)||maxCalls<1||maxCalls>5)
    throw new Error("Explicit editor and invocation limit 1–5 required");
  const fresh=await prepareEditorialInput(report,html,input);
  if(!isDeepStrictEqual(JSON.parse(JSON.stringify(fresh)),JSON.parse(JSON.stringify(input))))throw new Error("Editorial input changed");
  const batches=makeBatches(input,batchSize);
  const manifest={format:"bar-editorial-classification-v1",inputId:input.id,inputSha256:digest(input),batchSize,batchIds:batches.map(x=>x.batchId)};
  if(!resume){await mkdir(root);await save(join(root,"manifest.json"),manifest);}
  else if(!isDeepStrictEqual(await json(join(root,"manifest.json")),manifest))throw new Error("Classification checkpoint changed");
  const lock=join(root,".classification-lock");
  await mkdir(lock);
  try{
    const responses=[];
    let attempts=0,fallbackActive=false;
    const fallbackBatches=[];
    const status=(state,extra={})=>({state,inputId:input.id,completedBatches:responses.length,totalBatches:batches.length,attempts,fallbackBatches:[...fallbackBatches],publicationAuthorized:false,...extra});
    for(const batch of batches){
      const dir=join(root,"batch-"+String(batch.index+1).padStart(3,"0"));
      const responseFile=join(dir,"response.json"),requestFile=join(dir,"request.json"),fallbackFile=join(dir,"conservative-fallback.json"),diagnosticFile=join(dir,"diagnostic.json");
      const existing=await exists(dir);
      if(existing){
        if(!isDeepStrictEqual(await json(requestFile),JSON.parse(JSON.stringify(batch))))throw new Error("Batch request changed");
      }else{
        if(!fallbackActive&&attempts>=maxCalls&&!conservativeFallback)return status("invocation-limit");
        await mkdir(dir);await save(requestFile,batch);
        if(!fallbackActive&&attempts<maxCalls){
          attempts++;
          try{
            const response=validateClassificationBatch(batch,await provider(structuredClone(batch)));
            await save(responseFile+".tmp",response);
            await rename(responseFile+".tmp",responseFile);
          }catch(error){
            if(!await exists(diagnosticFile))await save(diagnosticFile,{code:diagnosticCode(error),retryAuthorized:false});
            if(!conservativeFallback)return status("editor-response-required",{requestFile,responseFile,diagnosticFile});
            fallbackActive=true;
          }
        }else fallbackActive=true;
      }
      if(await exists(fallbackFile)){
        if(!conservativeFallback||!isDeepStrictEqual(await json(fallbackFile),conservativeClassification(batch)))throw new Error("Conservative checkpoint changed or fallback not authorized");
        fallbackActive=true;
        fallbackBatches.push(batch.index+1);
        responses.push(validateClassificationBatch(batch,await json(fallbackFile)));
      }else if(await exists(responseFile)){
        responses.push(validateClassificationBatch(batch,await json(responseFile)));
      }else{
        if(!conservativeFallback)return status("editor-response-required",{requestFile,responseFile,diagnosticFile});
        fallbackActive=true;
        if(!await exists(diagnosticFile))await save(diagnosticFile,{code:existing?"MISSING_PRIOR_RESPONSE":"CONSERVATIVE_CONTINUATION_NO_CALL",retryAuthorized:false});
        const fallback=conservativeClassification(batch);
        await save(fallbackFile,fallback);
        fallbackBatches.push(batch.index+1);
        responses.push(validateClassificationBatch(batch,fallback));
      }
    }
    const review={format:"bar-editorial-review-v1",inputId:input.id,
      commercialMatrix:responses.flatMap(x=>x.commercialMatrix),decisions:responses.flatMap(x=>x.decisions)};
    const reviewFile=join(root,"review.json");
    if(!await exists(reviewFile))await save(reviewFile,review);
    else if(!isDeepStrictEqual(await json(reviewFile),review))throw new Error("Saved review changed");
    const deferred=review.decisions.filter(row=>row.decision==="defer");
    if(deferred.length&&!bestEffort)return status("editorial-review-required",{deferred:deferred.length,reviewFile});
    const compiled=await compileEditorialPolicy(input,review,report,html,{bestEffort});
    for(const [name,value] of [["editorial-policy.json",compiled],["policy.json",compiled.policy]]){
      const path=join(root,name);
      if(!await exists(path))await save(path,value);
      else if(!isDeepStrictEqual(await json(path),value))throw new Error("Compiled policy changed");
    }
    return status("policy-compiled",{policyFile:join(root,"policy.json"),summary:compiled.summary,editorialReviewRequired:true});
  }finally{await rm(lock,{recursive:true,force:true});}
}
async function main(){
  const [mode,root,inputPath,reportPath,htmlPath,codexFlag,executable,allowFlag,budgetFlag,budget,sizeFlag,size,...extra]=process.argv.slice(2);
  if(!["start","resume"].includes(mode)||!root||!inputPath||!reportPath||!htmlPath||
    codexFlag!=="--codex"||!executable||allowFlag!=="--allow-chatgpt-usage"||budgetFlag!=="--max-editor-calls"||
    !/^[1-5]$/.test(budget??"")||(sizeFlag!==undefined&&(sizeFlag!=="--batch-size"||!/^\d+$/.test(size??"")))||extra.length)
    throw new Error("Usage: bar-editorial-classify.mjs start|resume job-dir editorial-input.json report.json source.html --codex ABSOLUTE --allow-chatgpt-usage --max-editor-calls 1 [--batch-size 150]");
  const maxCalls=Number(budget),provider=editorialCodexProvider({executable,allowChatgptUsage:true,maxCalls});
  const result=await classifyEditorial(resolve(root),await json(inputPath),await json(reportPath),await readFile(htmlPath,"utf8"),provider,
    {maxCalls,batchSize:size===undefined?150:Number(size),resume:mode==="resume"});
  console.log(JSON.stringify(result,null,2));
  if(result.state!=="policy-compiled")process.exitCode=2;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
