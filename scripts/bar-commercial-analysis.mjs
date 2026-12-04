import { readFile,mkdir,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { verifyHtmlArchive } from "./bar-html-archive.mjs";

const sha=value=>createHash("sha256").update(value).digest("hex");
const MAX_SNIPPETS=3;
const factors=[
  ["intent","Интент и предложение",/аренд[а-яё]*|прокат[а-яё]*|rent(?:al|ing)?|hire/iu],
  ["catalog","Каталог и получение",/каталог|подбор|выбер[а-яё]*|получени[а-яё]*|возврат|доставк[а-яё]*|pick.?up|drop.?off|catalog/iu],
  ["price","Стоимость и тариф",/цен[ауы]|стоимост[а-яё]*|тариф[а-яё]*|рубл[а-яё]*|₽|€|\$|price|rates?|cost/iu],
  ["deposit","Депозит и оплата",/депозит[а-яё]*|залог[а-яё]*|кредитн[а-яё]* карт[а-яё]*|оплат[а-яё]*|deposit|credit card|payment/iu],
  ["insurance","Документы и страхование",/страхов[а-яё]*|франшиз[а-яё]*|паспорт[а-яё]*|водительск[а-яё]* (?:прав[а-яё]*|удостоверен[а-яё]*)|документ[а-яё]*|insurance|licen[cs]e|passport/iu],
  ["vehicles","Категории автомобилей",/минив[эе]н[а-яё]*|кроссовер[а-яё]*|кабриолет[а-яё]*|эконом.?класс|коробк[а-яё]* передач|suv|minivan|automatic|vehicle class/iu],
  ["booking","Бронирование и отмена",/бронир[а-яё]*|заброниров[а-яё]*|отмен[а-яё]*|предоплат[а-яё]*|booking|book now|cancell?ation/iu],
  ["local","Локальные сведения и маршруты",/маршрут[а-яё]*|достопримечательност[а-яё]*|аэропорт[а-яё]*|парков[а-яё]*|отел[а-яё]*|airport|parking|hotel|route/iu],
  ["trust","FAQ и доверие",/отзыв[а-яё]*|вопрос[а-яё]* и ответ[а-яё]*|часто задаваем[а-яё]*|faq|reviews?|ratings?/iu],
  ["links","CTA и ссылки",/выбрать|подобрать|сравнить|забронировать|проверить наличие|book now|choose|compare/iu],
];
const normalize=value=>value.replace(/\s+/gu," ").trim();
function entities(value){
  return value.replace(/&(#x[0-9a-f]+|#\d+|nbsp|amp|lt|gt|quot|apos);/giu,(whole,key)=>{
    const lower=key.toLowerCase();
    const named={nbsp:" ",amp:"&",lt:"<",gt:">",quot:'"',apos:"'"};
    if(Object.hasOwn(named,lower))return named[lower];
    const n=lower.startsWith("#x")?parseInt(lower.slice(2),16):Number(lower.slice(1));
    return Number.isInteger(n)&&n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):whole;
  });
}
// Heuristic static markup scan. Never execute JS, resolve links, or load assets.
// Ignore comments and executable/non-content elements. CSS visibility and
// client-side components cannot be inferred from raw HTML.
export function scanCommercialHtml(html){
  if(typeof html!=="string"||html.length>2_000_000)throw new Error("HTML exceeds static analysis limit");
  const cleaned=html.replace(/<!--[\s\S]*?(?:-->|$)/gu," ")
    .replace(/<(script|style|template|noscript|svg|iframe|object)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/giu," ");
  const plain=value=>normalize(entities(value.replace(/<[^>]*>/gu," ")));
  const title=plain(cleaned.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/iu)?.[1]??"");
  const body=cleaned.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/iu)?.[1]??cleaned;
  const headings=Array.from(body.matchAll(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1\s*>/giu),m=>({level:Number(m[1][1]),text:plain(m[2]).slice(0,240)})).filter(x=>x.text);
  const blocks=body.replace(/<\/?(?:p|div|section|article|main|header|footer|nav|li|ul|ol|h[1-6]|td|th|tr|table|br|form|button|a|label|dt|dd|details|summary|fieldset|legend)\b[^>]*>/giu,"\n").split(/\n+/u).map(plain).filter(Boolean);
  const hits=factors.map(([id,label,pattern])=>{
    const candidates=[];
    let matchingBlocks=0;
    for(const block of blocks){
      const m=pattern.exec(block);
      if(!m)continue;
      matchingBlocks++;
      // Keep the actual matching text in a short source excerpt.
      const start=Math.max(0,m.index-65);
      const excerpt=block.slice(start,start+220);
      if(candidates.length<MAX_SNIPPETS&&!candidates.includes(excerpt))candidates.push(excerpt);
    }
    return {id,label,status:matchingBlocks?"observed":"not-detected",matchingBlocks,excerpts:candidates};
  });
  const controls={forms:(body.match(/<form\b/giu)??[]).length,buttons:(body.match(/<button\b/giu)??[]).length,
    inputs:(body.match(/<input\b/giu)??[]).length,selects:(body.match(/<select\b/giu)??[]).length,
    links:(body.match(/<a\b/giu)??[]).length,iframesExcluded:true,
    localrentTag:/<lr-whitelabel\b/iu.test(body)};
  return {title:title.slice(0,300),headings:headings.slice(0,100),headingsTotal:headings.length,controls,factors:hits,
    limitations:["Эвристические совпадения в исходной разметке, не подтверждение наличия услуги.","Не проверены CSS-видимость, работа каталога, цены, JavaScript и актуальность заявлений."]};
}
function decode(bytes,type){
  const charset=type?.match(/charset\s*=\s*["']?([^;"'\s]+)/iu)?.[1]??"utf-8";
  try{return new TextDecoder(charset).decode(bytes);}catch{return new TextDecoder("utf-8").decode(bytes);}
}
export async function analyzeCommercialArchive(directory,snapshot,ownHtml){
  const manifest=await verifyHtmlArchive(directory,snapshot);
  const documents=[];
  for(const entry of manifest.entries.filter(row=>row.role==="competitor")){
    if(!entry.complete){documents.push({url:entry.url,position:entry.position,status:"unavailable",reason:entry.reason??"missing",sha256:null});continue;}
    const bytes=await readFile(join(directory,entry.file));
    if(sha(bytes)!==entry.sha256)throw new Error("Archive content changed during commercial analysis");
    const scan=scanCommercialHtml(decode(bytes,entry.contentType));
    documents.push({url:entry.url,position:entry.position,status:"scanned",sha256:entry.sha256,analysisTruncated:entry.analysisTruncated,...scan});
  }
  const own=scanCommercialHtml(ownHtml);
  const scanned=documents.filter(row=>row.status==="scanned");
  const comparison=factors.map(([id,label])=>{
    const matches=scanned.filter(row=>row.factors.find(x=>x.id===id)?.status==="observed");
    return {id,label,competitorsObserved:matches.length,competitorsScanned:scanned.length,competitorsTotal:documents.length,
      ownStatus:own.factors.find(x=>x.id===id).status,
      competitorEvidence:matches.slice(0,3).map(row=>({url:row.url,excerpt:row.factors.find(x=>x.id===id).excerpts[0]})),
      ownEvidence:own.factors.find(x=>x.id===id).excerpts.slice(0,1),
      recommendation:matches.length&&own.factors.find(x=>x.id===id).status==="not-detected"?"review-potential-gap":"review-existing-content"};
  });
  return {format:"bar-commercial-analysis-v1",snapshotId:snapshot.id,archiveSha256:sha(JSON.stringify(manifest)),ownHtmlSha256:sha(ownHtml),
    scanned:scanned.length,expected:documents.length,complete:scanned.length===documents.length,documents,own,comparison,
    note:"Наблюдения не подтверждают условия нашего предложения. Не обнаружено означает только отсутствие совпадения в статическом скане. Не копировать тексты, цены, отзывы или обещания конкурентов."};
}
export function commercialContext(analysis){
  return {format:"bar-commercial-context-v1",snapshotId:analysis.snapshotId,archiveSha256:analysis.archiveSha256,
    ownHtmlSha256:analysis.ownHtmlSha256,scanned:analysis.scanned,expected:analysis.expected,complete:analysis.complete,
    comparison:analysis.comparison,
    structure:analysis.documents.filter(row=>row.status==="scanned").map(row=>({url:row.url,headings:row.headings.slice(0,12),controls:row.controls})),
    note:analysis.note};
}
async function main(){
  const [archive,reportPath,htmlPath,output,...rest]=process.argv.slice(2);
  if(!archive||!reportPath||!htmlPath||!output||rest.length)throw new Error("Usage: bar-commercial-analysis.mjs html-archive report.json source.html new-output-dir");
  const report=JSON.parse(await readFile(reportPath,"utf8"));
  const analysis=await analyzeCommercialArchive(archive,report.snapshot,await readFile(htmlPath,"utf8"));
  await mkdir(output);
  await writeFile(join(output,"commercial-analysis.json"),JSON.stringify(analysis,null,2),{encoding:"utf8",flag:"wx"});
  await writeFile(join(output,"commercial-context.json"),JSON.stringify(commercialContext(analysis),null,2),{encoding:"utf8",flag:"wx"});
  console.log("Commercial observations saved locally; no external requests.");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
