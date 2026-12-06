import {createHash} from "node:crypto";
import {discoverCommercialBlocks,automaticMarkupIntact,htmlTokens} from "./bar-auto-blocks.mjs";
import {validateBlockManifest,immutableSlicesIntact} from "./bar-quantitative-plan.mjs";
import {scanCommercialHtml} from "./bar-commercial-analysis.mjs";
import {isDeepStrictEqual as eq} from "node:util";

const digest=s=>createHash("sha256").update(s).digest("hex");
export const DIRECT_MODE="direct-block-v1";
const check=(ok,message)=>{if(!ok)throw Error(message)};
const catalogFragment=html=>{
 const tags=htmlTokens(html).filter(t=>t.name==="lr-whitelabel"&&!t.closing);
 check(tags.length===1,"Exactly one supported city catalog is required");
 return tags[0].raw;
};
export function makeDirectPolicy(baseline,html,{evidence=[],competitorContext=null}={}){
 const protectedFragments=[catalogFragment(html)];
 const editableBlocks=discoverCommercialBlocks(html,{protectedFragments}).blocks;
 if(competitorContext)check(competitorContext.snapshotId===baseline.snapshot.id&&competitorContext.ownHtmlSha256===digest(html)&&competitorContext.format==="bar-direct-competitor-context-v1","Commercial context does not match source");
 return {target:baseline.snapshot.own.url,intent:"Выбор и бронирование машины в целевом городе. Полезный коммерческий текст, без новых неподтверждённых обещаний.",
  commercialMatrix:"Сохранить каталог, смысл условий, навигацию и функциональность. Сравнивать темы, а не переносить предложения конкурентов.",
  semanticPlan:"Редактор самостоятельно распределяет совместимые фразы и леммы по всем разрешённым блокам. Не исключать требования; БАР измеряет весь документ.",
  evidence:JSON.stringify([{fact:"В исходном HTML есть каталог. Его параметры сохраняются; наличие, цены и условия отдельных машин не подтверждены.",source:baseline.snapshot.own.url},...evidence]),
  protectedFragments,exclusions:[],maxIterations:2,bestEffort:true,directEdit:DIRECT_MODE,editableBlocks,competitorContext};
}
export function validateDirectPolicy(policy,html){
 check(policy.directEdit===DIRECT_MODE&&policy.bestEffort===true&&policy.maxIterations===2&&policy.exclusions.length===0&&policy.quantitativeBlocks===undefined,"Direct mode requires original unexcluded brief and two-cycle limit");
 check(eq(policy.protectedFragments,[catalogFragment(html)]),"Direct catalog protection changed");
 const expected=discoverCommercialBlocks(html,{protectedFragments:policy.protectedFragments}).blocks;
 check(eq(expected,policy.editableBlocks),"Direct block scope changed");
 return expected;
}
export const directSchema={type:"object",additionalProperties:false,required:["edits","rationale"],properties:{
 edits:{type:"array",items:{type:"object",additionalProperties:false,required:["id","html"],properties:{id:{type:"string"},html:{type:"string"}}}},
 rationale:{type:"string"}}};
const compactRows=rows=>rows.map(r=>({zone:r.zone,kind:r.kind,term:r.term,min:r.min,max:r.max,current:r.current??r.initial,importance:r.importance}));
export function directModelInput(request){
 const blocks=discoverCommercialBlocks(request.currentHtml,{protectedFragments:request.protectedFragments}).blocks;
 return {target:request.target,queries:request.queries,round:request.round,metrics:request.metrics,thresholds:request.thresholds,
  recommendedWords:request.recommendedWords,ownPage:scanCommercialHtml(request.currentHtml),
  competitorBenchmark:request.competitorBenchmark,commercialContext:request.competitorContext??null,evidence:JSON.parse(request.evidence),
  editableBlocks:blocks.map(b=>({id:b.id,label:b.label,html:b.fragment})),
  requirements:compactRows(request.requirements),regressions:compactRows(request.regressions??[]),
  newRecommendations:compactRows(request.newRecommendations??[]),
  previousAttempts:(request.history??[]).map(({iteration,accepted,reasons,metrics,compliance,regressions})=>({iteration,accepted,reasons,metrics,compliance,regressions}))};
}
export const DIRECT_INSTRUCTIONS=[
 "Ты SEO-редактор коммерческой страницы. Твоя задача — написать улучшенные тексты блоков, а не согласовывать требования.",
 "Выполни работу сейчас. Верни массив edits с изменёнными HTML-блоками по их id и краткое rationale. Если часть требований противоречива, оставь их невыполненными и редактируй остальные. Формат ответа не предусматривает stop.",
 "Сначала изучи исходные блоки, ключевые запросы, статистику и доступные коммерческие наблюдения конкурентов; затем улучши содержание и распределение семантики по всей разрешённой части страницы. Для нового SEO-блока заполни существующие пустые заголовки и абзацы. Пиши естественно, не копируй конкурентов, не подгоняй текст механическими повторами.",
 "Сохрани в каждом изменённом блоке ВСЕ исходные HTML-теги, атрибуты, комментарии, ссылки и числовые литералы буквально; изменяй только видимый текст, включая тексты ссылок. Не добавляй теги. Не редактируй закрытые блоки. Передавай полный HTML только изменяемых блоков.",
 "Сохраняй подтверждённые условия из исходного содержания. Не придумывай модели, цены, гарантии, наличие машин, отзывы, скидки, бесплатную отмену и новые адреса. Можно объяснять, что сравнить и что проверить в каталоге, не обещая неподтверждённые услуги.",
 "Все строки requirements — исходные ориентиры. БАР сам проверит частоты и регрессии. Не объявляй ТЗ выполненным и не меняй его. Невыполнимость отдельной строки не является причиной отказа от остальных улучшений.",
 "При втором цикле исправляй слабые метрики и потерянные нормы по измеренному отчёту. Не меняй цифры, факты и технические элементы. Не публикуй ничего."
].join("\n");
export function applyDirectEdits(request,output){
 check(output&&Object.keys(output).sort().join(",")==="edits,rationale"&&Array.isArray(output.edits)&&output.edits.length<=40&&typeof output.rationale==="string"&&output.rationale.trim()&&output.rationale.length<=8000,"Invalid direct editor response");
 const original=request.currentHtml,blocks=discoverCommercialBlocks(original,{protectedFragments:request.protectedFragments}).blocks;
 const ranges=validateBlockManifest(original,blocks,request.protectedFragments),byId=new Map(output.edits.map(e=>[e?.id,e?.html]));
 check(byId.size===output.edits.length&&output.edits.every(e=>e&&Object.keys(e).sort().join(",")==="html,id"&&typeof e.id==="string"&&e.id.length<=100&&typeof e.html==="string"&&e.html.length<=200000),"Duplicate or malformed block edits");
 const rejected=[],applied=[];let cursor=0,html="";
 for(const id of byId.keys())if(!ranges.some(b=>b.id===id))rejected.push({id,reason:"Unknown block"});
 for(const b of ranges){
  let next=byId.get(b.id)??b.fragment;
  const rawText=x=>{let p=0,out="";for(const t of htmlTokens(x)){out+=x.slice(p,t.start);p=t.end;}return out+x.slice(p)};
  if(next!==b.fragment){
   if(!automaticMarkupIntact(b.fragment,next,{editableAnchorRanges:[{start:0,end:b.fragment.length}]})||/[<>]/u.test(rawText(next))||next.length>Math.max(12000,b.fragment.length*6)){
    rejected.push({id:b.id,reason:"Markup, numeric literals or size protection"});next=b.fragment;
   }else applied.push(b.id);
  }
  html+=original.slice(cursor,b.start)+next;cursor=b.end;
 }
 html+=original.slice(cursor);
 check(immutableSlicesIntact(original,html,blocks,request.protectedFragments),"Complete HTML protection failed");
 check(html.length<=2_000_000,"Complete HTML exceeds size limit");
 return {html,rationale:output.rationale+"\nПрименены блоки: "+JSON.stringify(applied)+"; отклонены: "+JSON.stringify(rejected),applied,rejected};
}
