import {htmlTokens} from './bar-auto-blocks.mjs';
const norm=s=>String(s??'').normalize('NFKC').toLowerCase().replaceAll('ё','е').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const topics=new Map([
 ['why',/^(?:аренд|прокат|автомобил|машин|поездк|турист|курорт|транспорт)/u],
 ['conditions',/^(?:депозит|залог|кредит|карт|оплат|налич|франшиз|долгосроч)/u],
 ['prices',/^(?:цен|стоимост|тариф|дешев|сутк|днев|недел|месяц|евро|рубл|валют|скид|сезон)/u],
 ['classes',/^(?:класс|модел|минив|кроссов|кабриол|эконом|компакт|премиум|коробк|багаж|пассажир|автомат|механик)/u],
 ['pickup',/^(?:аэропорт|отел|гостиниц|достав|получ|возврат|выдач|адрес|трансфер)/u],
 ['documents',/^(?:документ|паспорт|удостовер|водител|прав|стаж|возраст|страхов|договор|франшиз|ответствен)/u],
 ['booking-steps',/^(?:бронир|заказ|отмен|аванс|предоплат|подтвержд|резерв)/u],
 ['routes',/^(?:маршрут|экскурс|достопримеч|пляж|расстоян|поездк)/u],
 ['useful',/^(?:парков|вожден|дорог|топлив|бензин|движен|штраф|пробег|скорост)/u]
]);
function stripMarkup(html){
 let out='',cursor=0;
 for(const t of htmlTokens(html)){out+=html.slice(cursor,t.start)+' ';cursor=t.end;}
 return norm(out+html.slice(cursor));
}
function occurrences(text,form){
 if(!form)return 0;
 // Boundary-sensitive literal observations, not BAR's morphological counts.
 let n=0,pos=0;const hay=' '+text+' ',needle=' '+form+' ';
 while((pos=hay.indexOf(needle,pos))!==-1){n++;pos+=needle.length-1;}
 return n;
}
export function semanticPlacementHints(rows,blocks){
 if(!Array.isArray(rows)||!Array.isArray(blocks))throw Error('Rows and exact block manifest required');
 const views=blocks.map(b=>({id:b.id,zones:b.zones,text:stripMarkup(b.fragment)}));
 return rows.map(row=>{
  const compatible=views.filter(b=>row.zone==='all'||b.zones.includes(row.zone));
  if(!compatible.length)return {id:row.id,state:'locked-zone',candidates:[]};
  const forms=[...new Set([row.key,row.term,...(row.forms??[])].map(norm).filter(Boolean))];
  const words=norm(row.key).split(' ');
  const ranked=compatible.flatMap(b=>{
   const observed=Math.max(0,...forms.map(f=>occurrences(b.text,f)));
   const topical=Boolean(topics.get(b.id)&&words.some(w=>topics.get(b.id).test(w)));
   // Reductions must have observed text; topic-only hints never approve placement.
   if((row.action==='reduce'&&!observed)||(!observed&&!topical))return [];
   return [{blockId:b.id,observed,topicHint:topical,score:(topical?4:0)+Math.min(6,observed)*2+(b.id==='faq'?-2:0)}];
  }).sort((a,b)=>b.score-a.score||b.observed-a.observed||a.blockId.localeCompare(b.blockId)).slice(0,3);
  return {id:row.id,state:ranked.length?'suggested':'no-evidence',candidates:ranked.map(({blockId,observed,topicHint})=>({blockId,observed,topicHint}))};
 });
}
