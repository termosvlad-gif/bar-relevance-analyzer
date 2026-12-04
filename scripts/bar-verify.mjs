import { readFile,mkdir,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { analyzeOffline,exportOffline } from "./bar-offline.mjs";
import { ZONES,countUp,termsForZone,ngramsForZone } from "../lib/report-view.ts";
import { snapshotCount } from "./bar-snapshot-count.mjs";

const sha256=value=>createHash("sha256").update(value).digest("hex");
const ids=(zone,kind,key)=>JSON.stringify([zone,kind,key]);
const same=(a,b)=>isDeepStrictEqual(a,b);
const settings=result=>({queries:result.meta.queries,stopWords:result.meta.stopWords??[],stopPhrases:result.meta.stopPhrases??[],language:result.snapshot.language});
const thresholds={keyTfidfScore:95,weightedCoverage:95,weightedDensity:90,compliance:98};
function checkReport(result){
  if(result?.snapshot?.version!==5||!result.snapshot.id||result.meta?.snapshotId!==result.snapshot.id||
    !Array.isArray(result.snapshot.competitors)||!result.snapshot.competitors.length||!result.snapshot.own?.wordCount||
    !result.summary||!Array.isArray(result.terms)||!Array.isArray(result.ngrams)) throw new Error("A complete baseline BAR report with real own content is required");
}
function rows(result){
  return ZONES.flatMap(zone=>[
    ...termsForZone(result,zone.key).map(row=>({row,kind:"lemma",term:row.term})),
    ...ngramsForZone(result,zone.key).map(row=>({row,kind:"phrase",term:row.phrase})),
  ].map(({row,kind,term})=>{
    const min=countUp(row.q25),max=Math.max(min,countUp(row.q75));
    return {id:ids(zone.key,kind,row.key),zone:zone.key,kind,key:row.key,term,initial:countUp(row.ownCount),min,max,
      target:countUp(row.medianCount),importance:row.importance};
  }));
}
const outside=(value,row)=>value!==null&&(value<row.min||value>row.max);

export function compareSiteDraft(baseline,after,exclusions=[],draftHtml){
  checkReport(baseline);checkReport(after);
  if(baseline.snapshot.id!==after.snapshot.id||!same(baseline.snapshot.competitors,after.snapshot.competitors)||
    !same(settings(baseline),settings(after))) throw new Error("Fixed corpus or analysis settings changed");
  if(!Array.isArray(exclusions)) throw new Error("Editorial exclusions must be an array");
  const original=rows(baseline), tasks=original.filter(row=>outside(row.initial,row));
  const validIds=new Set(tasks.map(row=>row.id)), reasons=new Map();
  for(const item of exclusions){
    if(!validIds.has(item?.id)||reasons.has(item.id)||typeof item.reason!=="string"||!item.reason.trim()) throw new Error("Each editorial exclusion requires a baseline recommendation and reason");
    reasons.set(item.id,item.reason.trim());
  }
  const measured=tasks.map(row=>{
    const current=snapshotCount(after,row.zone,row.kind,row.key);
    return {...row,current,excludedReason:reasons.get(row.id)??null,fulfilled:current!==null&&!outside(current,row)};
  });
  const applicable=measured.filter(row=>!row.excludedReason);
  const fulfilled=applicable.filter(row=>row.fulfilled).length;
  const unknown=applicable.filter(row=>row.current===null).length;
  const percent=applicable.length?Math.round(10000*fulfilled/applicable.length)/100:null;
  const previous=new Map(original.map(row=>[row.id,row]));
  const regressions=original.filter(row=>!outside(row.initial,row)).flatMap(row=>{
    const current=snapshotCount(after,row.zone,row.kind,row.key);
    return current===null||outside(current,row)?[{...row,current}]:[];
  });
  const newRecommendations=rows(after).filter(row=>!previous.has(row.id)&&outside(row.initial,row));
  const metrics=Object.fromEntries(["keyTfidfScore","weightedCoverage","weightedDensity","ownWords"].map(key=>{
    const before=baseline.summary[key],next=after.summary[key];
    if(!Number.isFinite(before)||!Number.isFinite(next)) throw new Error("Invalid analytical metric");
    return [key,{before,after:next,delta:Math.round((next-before)*100)/100}];
  }));
  const targetChecks=Object.fromEntries(Object.entries(thresholds).map(([key,min])=>{
    const value=key==="compliance"?percent:metrics[key].after;
    return [key,{min,value,passed:value!==null&&value>=min}];
  }));
  const completeCorpus=after.meta.competitorsAnalyzed===after.snapshot.competitors.length&&
    after.meta.competitorsAnalyzed===after.meta.competitorsRequested&&
    !after.snapshot.competitors.some(row=>row.truncated)&&!after.snapshot.own.truncated;
  return {format:"bar-site-verification-v1",snapshotId:baseline.snapshot.id,
    corpusSha256:sha256(JSON.stringify(baseline.snapshot.competitors)),
    baselineSha256:sha256(JSON.stringify(baseline)),
    draftSha256:typeof draftHtml==="string"?sha256(draftHtml):null,
    metrics,thresholds:targetChecks,compliance:{totalBaseline:tasks.length,applicable:applicable.length,fulfilled,unknown,excluded:reasons.size,percent,rows:measured},
    regressions,newRecommendations,completeCorpus,
    numericalTargetsMet:completeCorpus&&unknown===0&&regressions.length===0&&newRecommendations.length===0&&Object.values(targetChecks).every(row=>row.passed),
    editorialReviewRequired:true,publicationAuthorized:false,
    note:"Процент по фиксированным нарушениям исходного ТЗ; диапазоны не подменяются текущими. При отсутствии требований процент null. Неизвестные частоты не засчитываются. Проверка коммерческого качества, фактов, ссылок и изоляции WP выполняется отдельно."};
}
export async function verifySiteDraft(baseline,html,exclusions=[]){
  checkReport(baseline);
  if(typeof html!=="string"||!html.trim()) throw new Error("Full draft HTML required");
  const after=await analyzeOffline({snapshot:baseline.snapshot,queries:baseline.meta.queries,stopWords:baseline.meta.stopWords??[],stopPhrases:baseline.meta.stopPhrases??[],ownHtml:html});
  return {after,verification:compareSiteDraft(baseline,after,exclusions,html)};
}
async function main(){
  const [basePath,htmlPath,output,exclusionsPath,...rest]=process.argv.slice(2);
  if(!basePath||!htmlPath||!output||rest.length) throw new Error("Usage: node --experimental-strip-types scripts/bar-verify.mjs baseline-report.json draft.html new-output-dir [exclusions.json]");
  const json=async path=>JSON.parse((await readFile(path,"utf8")).replace(/^\uFEFF/u,""));
  const baseline=await json(basePath),html=await readFile(htmlPath,"utf8"),exclusions=exclusionsPath?await json(exclusionsPath):[];
  const {after,verification}=await verifySiteDraft(baseline,html,exclusions);
  await mkdir(output);
  await exportOffline(after,output);
  await writeFile(join(output,"verification.json"),JSON.stringify(verification,null,2),"utf8");
  console.log("Verification saved; editorial review remains required. No external requests.");
  if(!verification.numericalTargetsMet)process.exitCode=2;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) await main();
