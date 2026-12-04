import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { analyzeOffline, exportOffline } from "./bar-offline.mjs";
import { snapshotCount } from "./bar-snapshot-count.mjs";
import { ZONES, countUp, termsForZone, ngramsForZone } from "../lib/report-view.ts";

const zones = new Set(["h1","text","headings","anchors"]);
const platforms = new Set(["vc.ru","sostav.ru"]);
const escape = value => String(value).replace(/[&<>"']/gu, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

export function publicationProfile(platform) {
  if (!platforms.has(platform)) throw new Error("Choose publication platform vc.ru or sostav.ru");
  return {mode:"publication",platform,editableZones:[...zones],excludedZones:["all","title"]};
}

export function publicationHtml(article) {
  if (typeof article?.title !== "string" || !article.title.trim() || /[<>]/u.test(article.title) ||
      typeof article.bodyHtml !== "string" || !article.bodyHtml.trim()) throw new Error("Supply title and article bodyHtml");
  // Only the article fragment is accepted, not a complete platform page.
  // No remote resources are rendered or fetched during BAR analysis.
  if (/<\s*\/?\s*(?:html|head|body|title|h1|nav|footer|header|aside|script|style|iframe|object|embed|form|template)\b/iu.test(article.bodyHtml) ||
      /<!doctype|<!--[\s\S]*?-->/iu.test(article.bodyHtml)) throw new Error("Use article content only; no platform chrome or embedded scripts");
  const title=escape(article.title.trim());
  return '<!doctype html><html lang="ru"><head><title>'+title+'</title></head><body><main><article><h1>'+title+'</h1>'+article.bodyHtml+'</article></main></body></html>';
}

function applicableRows(result) {
  return ZONES.flatMap(zone=>[
    ...termsForZone(result,zone.key).map(row=>({row,kind:"lemma",term:row.term})),
    ...ngramsForZone(result,zone.key).map(row=>({row,kind:"phrase",term:row.phrase})),
  ].flatMap(({row,kind,term})=>{
    const current=countUp(row.ownCount), min=countUp(row.q25), max=Math.max(min,countUp(row.q75));
    if (current>=min&&current<=max) return [];
    return [{id:JSON.stringify([zone.key,kind,row.key]),zone:zone.key,kind,key:row.key,term,current,min,max,target:countUp(row.medianCount),importance:row.importance,
      editable:zones.has(zone.key),reason:zones.has(zone.key)?null:"Платформенная или общая зона не контролируется автором"}];
  }));
}

export function publicationPlan(result,platform) {
  const profile=publicationProfile(platform);
  if (!result?.snapshot?.id || !result.snapshot.own?.wordCount) throw new Error("Analyze the first real article draft before creating a compliance plan");
  const rows=applicableRows(result);
  return {format:"bar-publication-plan-v1",...profile,snapshotId:result.snapshot.id,queries:result.meta.queries,
    stopWords:result.meta.stopWords??[],stopPhrases:result.meta.stopPhrases??[],
    applicable:rows.filter(row=>row.editable),excluded:rows.filter(row=>!row.editable),
    note:"Ориентиры по всему HTML конкурентов могут включать элементы площадки. Не считать их автоматически обязательными; требуется редакционная проверка."};
}

export function publicationCompliance(plan,result,exclusions=[]) {
  publicationProfile(plan?.platform);
  if (plan.format!=="bar-publication-plan-v1" || plan.snapshotId!==result.snapshot.id ||
      JSON.stringify(plan.queries)!==JSON.stringify(result.meta.queries) ||
      JSON.stringify(plan.stopWords)!==JSON.stringify(result.meta.stopWords??[]) ||
      JSON.stringify(plan.stopPhrases)!==JSON.stringify(result.meta.stopPhrases??[])) throw new Error("Plan must match fixed corpus, queries and stop terms");
  if (!Array.isArray(plan.applicable)||!Array.isArray(exclusions)||!result.snapshot.own.wordCount) throw new Error("Invalid plan or article");
  const reasons=new Map();
  const ids=new Set(plan.applicable.map(row=>row.id));
  for(const item of exclusions){
    if(!ids.has(item?.id)||reasons.has(item.id)||typeof item.reason!=="string"||!item.reason.trim()) throw new Error("Each editorial exclusion requires a known recommendation and reason");
    reasons.set(item.id,item.reason.trim());
  }
  const seen=new Set();
  const rows=plan.applicable.map(row=>{
    if(!zones.has(row.zone)||!["lemma","phrase"].includes(row.kind)||typeof row.key!=="string"||
        row.id!==JSON.stringify([row.zone,row.kind,row.key])||seen.has(row.id)||
        ![row.min,row.max].every(x=>Number.isSafeInteger(x)&&x>=0)||row.max<row.min) throw new Error("Invalid applicable recommendation");
    seen.add(row.id);
    const current=snapshotCount(result,row.zone,row.kind,row.key);
    const reason=reasons.get(row.id)??null;
    return {...row,current,editorialExclusion:reason,fulfilled:current!==null&&current>=row.min&&current<=row.max};
  });
  const included=rows.filter(row=>!row.editorialExclusion), fulfilled=included.filter(row=>row.fulfilled).length;
  return {format:"bar-publication-compliance-v1",snapshotId:plan.snapshotId,platform:plan.platform,
    totalBaseline:rows.length,applicable:included.length,fulfilled,unknown:included.filter(row=>row.current===null).length,editorialExcluded:rows.length-included.length,
    platformExcluded:plan.excluded?.length??0,percent:included.length?Math.round(10000*fulfilled/included.length)/100:null,
    rows,note:"Выполнение фиксированного применимого ТЗ первого черновика. Общие метрики БАР не пересчитываются по новой формуле. Не подтверждает качество или готовность к публикации."};
}

async function main(){
  const [archivePath,articlePath,output,platform,planPath,exclusionsPath,...rest]=process.argv.slice(2);
  if(!archivePath||!articlePath||!output||!platform||rest.length||(!planPath&&exclusionsPath)) throw new Error("Usage: node --experimental-strip-types scripts/bar-publication.mjs snapshot.json article.json new-output-dir vc.ru [plan.json] [exclusions.json]");
  const json=async path=>JSON.parse((await readFile(path,"utf8")).replace(/^\uFEFF/u,""));
  publicationProfile(platform);
  const archive=await json(archivePath),article=await json(articlePath);
  if(archive.publication?.platform&&archive.publication.platform!==platform) throw new Error("Publication platform differs from saved archive");
  if(archive.format!=="bar-corpus-v1"||!archive.snapshot) throw new Error("Saved corpus required");
  const ownHtml=publicationHtml(article);
  const plan=planPath?await json(planPath):null;
  if(plan&&plan.platform!==platform) throw new Error("Publication platform differs from plan");
  const exclusions=exclusionsPath?await json(exclusionsPath):[];
  await mkdir(output);
  const result=await analyzeOffline({...archive,ownHtml});
  const baseline=plan??publicationPlan(result,platform);
  const compliance=publicationCompliance(baseline,result,exclusions);
  await exportOffline(result,output);
  const save=(name,value)=>writeFile(join(output,name),JSON.stringify(value,null,2),"utf8");
  const saved=await json(join(output,"snapshot.json"));
  await save("snapshot.json",{...saved,publication:publicationProfile(platform)});
  await save("publication-plan.json",baseline);
  await save("publication-compliance.json",compliance);
  await writeFile(join(output,"article-analysis.html.txt"),ownHtml,"utf8");
  console.log("Publication report saved; no publication or external requests");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) await main();
