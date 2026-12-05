import { mkdir,readFile,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ZONES,termsForZone,ngramsForZone,countUp,ngramKeyMark } from "../lib/report-view.ts";
import { verifySiteDraft } from "./bar-verify.mjs";
import { prepareOptimization } from "./bar-optimize.mjs";
import { validateBlockManifest } from "./bar-quantitative-plan.mjs";
import { discoverCommercialBlocks } from "./bar-auto-blocks.mjs";

const hash=value=>createHash("sha256").update(typeof value==="string"?value:JSON.stringify(value)).digest("hex");
const nonempty=value=>typeof value==="string"&&Boolean(value.trim());
const factors=[
  ["intent","Интент, география и предложение"],
  ["catalog","Каталог и параметры получения/возврата"],
  ["price","Стоимость, валюта и состав тарифа"],
  ["deposit","Депозит, оплата и кредитная карта"],
  ["insurance","Документы, страхование и ответственность"],
  ["vehicles","Категории автомобилей и наличие"],
  ["booking","Бронирование, отмена и получение"],
  ["local","Локальные сведения и маршруты"],
  ["trust","Отзывы, FAQ и доверие"],
  ["links","Перелинковка, CTA и метаданные"],
];
const rules=[
  "Факты и работоспособность важнее частотности. Не переносить условия конкурентов на собственное предложение.",
  "Оптимизировать полный HTML. Не менять другие страницы, каталог и согласованные коммерческие блоки.",
  "Фразы прежде лемм; не дублировать эффект пересекающихся зон.",
  "Тематический шум и неподтвержденные требования отмечать до начала оптимизации с причиной.",
  "Исходный корпус, стоп-термы и диапазоны не изменять между итерациями."
];

function semanticRows(report){
  return ZONES.flatMap(zone=>[
    ...ngramsForZone(report,zone.key).map(row=>({row,kind:"phrase",term:row.phrase,keyMark:ngramKeyMark(row,report.meta.queries)})),
    ...termsForZone(report,zone.key).map(row=>({row,kind:"lemma",term:row.term,keyMark:row.keywordHit?"Ключ":""}))
  ].map(({row,kind,term,keyMark})=>{
    const min=countUp(row.q25),max=Math.max(min,countUp(row.q75)),current=countUp(row.ownCount);
    return {id:JSON.stringify([zone.key,kind,row.key]),zone:zone.key,kind,key:row.key,term,forms:row.forms,
      keyMark,importance:row.importance,sites:row.sites,current,min,max,target:countUp(row.medianCount),
      action:current<min?"add":current>max?"reduce":"retain",
      reviewStatus:current>=min&&current<=max?"retain":"unreviewed"};
  }));
}
export async function prepareEditorialInput(report,html,{target,intent,evidence,protectedFragments,quantitativeBlocks,autoBlockProfile,maxIterations=quantitativeBlocks!==undefined||autoBlockProfile!==undefined?2:3,competitorContext}={}){
  if(!nonempty(target)||!nonempty(intent)||!nonempty(html)||html.length>2_000_000||
    !Array.isArray(evidence)||!evidence.length||evidence.some(x=>!nonempty(x?.fact)||!nonempty(x?.source))||
    !Array.isArray(protectedFragments)||!protectedFragments.length||
    protectedFragments.some(x=>!nonempty(x)||!html.includes(x))||
    !Number.isSafeInteger(maxIterations)||maxIterations<1||maxIterations>5)
    throw new Error("Provide exact target, intent, source HTML, sourced facts and protected fragments");
  if(autoBlockProfile!==undefined&&quantitativeBlocks===undefined)quantitativeBlocks=discoverCommercialBlocks(html,{protectedFragments,profileId:autoBlockProfile}).blocks;
  if(quantitativeBlocks!==undefined){validateBlockManifest(html,quantitativeBlocks,protectedFragments);if(maxIterations>2)throw new Error("Quantitative optimization is limited to two content cycles");}
  const url=new URL(target);
  if(!["http:","https:"].includes(url.protocol)||url.username||url.password||url.hash||
    report?.snapshot?.own?.url!==url.href)throw new Error("Exact target URL must match baseline");
  const {after,verification}=await verifySiteDraft(report,html);
  if(!verification.completeCorpus||!isDeepStrictEqual(after.summary,report.summary)||
    !isDeepStrictEqual(after.snapshot.own.zones,report.snapshot.own.zones))
    throw new Error("Incomplete corpus or source HTML calibration mismatch");
  if(competitorContext!==undefined&&(competitorContext?.format!=="bar-commercial-context-v1"||competitorContext.snapshotId!==report.snapshot.id||competitorContext.ownHtmlSha256!==hash(html)||!Array.isArray(competitorContext.comparison)))throw new Error("Commercial context belongs to different input");
  const rows=semanticRows(report);
  const id=hash({report:hash(report),html:hash(html),target:url.href,intent,evidence,protectedFragments,maxIterations,competitorContext,quantitativeBlocks});
  return {format:"bar-editorial-input-v1",id,snapshotId:report.snapshot.id,baselineSha256:hash(report),sourceSha256:hash(html),
    target:url.href,intent,queries:report.meta.queries,evidence,protectedFragments,maxIterations,
    sourceHtml:html,summary:report.summary,
    ...(quantitativeBlocks!==undefined?{quantitativeBlocks}:{}),
    competitorInventory:report.documents.filter(row=>!row.ours).map(row=>({url:row.url,title:row.title,position:row.position,words:row.words,headings:row.headings})),
    ...(competitorContext?{competitorContext}:{}),
    competitorLimitations:competitorContext?"Static archived HTML observations only; not verified offer facts or rendered DOM.":"Snapshot contains analytical statistics, not complete competitor HTML. Commercial factors and facts cannot be inferred from term counts.",
    commercialMatrix:factors.map(([id,label])=>({id,label,state:"unreviewed",evidenceRefs:[],action:""})),
    semanticRows:rows,rules,publicationAuthorized:false};
}
export async function compileEditorialPolicy(input,review,report,html,{bestEffort=false}={}){
  if(input?.format!=="bar-editorial-input-v1"||review?.format!=="bar-editorial-review-v1"||review.inputId!==input.id)
    throw new Error("Review must match the original editorial input");
  // Rebuild input rather than trusting editable JSON fields.
  const fresh=await prepareEditorialInput(report,html,input);
  if(!isDeepStrictEqual(JSON.parse(JSON.stringify(fresh)),JSON.parse(JSON.stringify(input))))
    throw new Error("Editorial input changed");
  if(!Array.isArray(review.commercialMatrix)||!Array.isArray(review.decisions))throw new Error("Complete editorial review required");
  const matrixIds=new Set(factors.map(([id])=>id)),matrixSeen=new Set();
  for(const row of review.commercialMatrix){
    if(!matrixIds.has(row?.id)||matrixSeen.has(row.id)||!["preserve","improve","not-applicable","unverified"].includes(row.state)||
      !nonempty(row.action)||!Array.isArray(row.evidenceRefs)||
      !row.evidenceRefs.every(i=>Number.isSafeInteger(i)&&i>=0&&i<input.evidence.length)||
      (row.state==="improve"&&!row.evidenceRefs.length))throw new Error("Invalid commercial matrix decision");
    matrixSeen.add(row.id);
  }
  if(matrixSeen.size!==matrixIds.size)throw new Error("Commercial matrix incomplete");
  const pending=input.semanticRows.filter(row=>row.action!=="retain"),byId=new Map(pending.map(row=>[row.id,row]));
  const seen=new Set(),exclusions=[],plan=[],deferredRequirements=[];
  for(const row of review.decisions){
    const base=byId.get(row?.id);
    if(!base||seen.has(row.id)||!["apply","exclude","defer"].includes(row.decision)||
      !nonempty(row.reason)||!["P1","P2","P3","X"].includes(row.priority))throw new Error("Invalid semantic decision");
    seen.add(row.id);
    if(row.decision==="defer"){
      if(!bestEffort)throw new Error("Resolve deferred recommendations before optimization");
      if(row.block!==""||row.target!==0)throw new Error("Invalid deferred decision");
      deferredRequirements.push({id:row.id,reason:row.reason,zone:base.zone,term:base.term,priority:row.priority});continue;
    }
    if(row.decision==="exclude"){
      if(base.keyMark==="Ключ")throw new Error("Exact target keyword cannot be excluded automatically");
      exclusions.push({id:row.id,reason:row.reason});
    }else{
      if(!nonempty(row.block)||row.priority==="X"||!Number.isSafeInteger(row.target)||row.target<base.min||row.target>base.max)
        throw new Error("Applicable recommendation requires a block and target within baseline range");
      if(input.quantitativeBlocks!==undefined){const block=input.quantitativeBlocks.find(b=>b.id===row.block);if(!block||(base.zone!=="all"&&!block.zones.includes(base.zone)))throw new Error("Applicable recommendation must reference a compatible exact block ID");}
      plan.push({...base,priority:row.priority,block:row.block,plannedCount:row.target,reason:row.reason});
    }
  }
  if(seen.size!==pending.length)throw new Error("Every original recommendation must be reviewed");
  const policy={target:input.target,intent:input.intent,
    commercialMatrix:JSON.stringify( input.competitorContext?{review:review.commercialMatrix,observations:input.competitorContext.comparison,note:input.competitorContext.note}:review.commercialMatrix),
    semanticPlan:JSON.stringify(plan),
    ...(bestEffort?{bestEffort:true,deferredRequirements}:{}),
    evidence:JSON.stringify(input.evidence),protectedFragments:input.protectedFragments,exclusions,maxIterations:input.maxIterations,
    ...(input.quantitativeBlocks!==undefined?{quantitativeBlocks:input.quantitativeBlocks.map(b=>({...b,approvedKeys:[...new Set([...(b.approvedKeys??[]),...plan.filter(r=>r.block===b.id).map(r=>r.key)])]}))}:{})};
  // Confirm the compiled policy is accepted by the original optimizer.
  const prepared=await prepareOptimization(report,html,policy);
  return {format:"bar-editorial-policy-v1",inputId:input.id,policy,
    summary:{applicable:plan.length+deferredRequirements.length,deferred:deferredRequirements.length,excluded:exclusions.length,quantitativePlanBlocked:Boolean(prepared.quantitativePlan&&!prepared.quantitativePlan.readyForEditorialReview),unverifiedFactors:review.commercialMatrix.filter(x=>x.state==="unverified").length},
    publicationAuthorized:false};
}

async function main(){
  const [mode,reportPath,htmlPath,configPath,output,reviewPath,...rest]=process.argv.slice(2);
  if(!["prepare","compile"].includes(mode)||!reportPath||!htmlPath||!configPath||!output||rest.length||
    (mode==="compile"?!reviewPath:Boolean(reviewPath)))throw new Error("Usage: bar-editorial-input.mjs prepare|compile report.json source.html config-or-input.json new-output-dir [review.json]");
  const json=async path=>JSON.parse((await readFile(path,"utf8")).replace(/^\uFEFF/u,""));
  const report=await json(reportPath),html=await readFile(htmlPath,"utf8"),config=await json(configPath);
  const value=mode==="prepare"?await prepareEditorialInput(report,html,config):
    await compileEditorialPolicy(config,await json(reviewPath),report,html);
  await mkdir(output);
  await writeFile(join(output,mode==="prepare"?"editorial-input.json":"editorial-policy.json"),JSON.stringify(value,null,2),"utf8");
  if(mode==="compile")await writeFile(join(output,"policy.json"),JSON.stringify(value.policy,null,2),"utf8");
  console.log("Editorial data saved locally; no model or paid requests.");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
