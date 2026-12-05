import {validateBlockManifest} from './bar-quantitative-plan.mjs';

const profile=new Map([
 ['why','Цены и условия'],['conditions','Особые условия'],['prices','Таблица цен'],
 ['classes','Классы авто'],['pickup','Получение'],['documents','Документы'],
 ['booking-steps','Бронирование'],['routes','Маршруты'],['useful','Вождение'],
 ['seo-text','SEO-текст'],['faq','FAQ']
]);
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
// Narrow template scanner, not a general HTML parser. Preserve original bytes.
// Raw-text elements and comments are consumed as a single token.
export function htmlTokens(html){
 const re=/<!--[\s\S]*?-->|<(script|style|textarea|template)\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1\s*>|<\/?[A-Za-z][\w:-]*(?:[^>"']|"[^"]*"|'[^']*')*>|<![^>]*>/giu;
 return [...html.matchAll(re)].map(m=>({raw:m[0],start:m.index,end:m.index+m[0].length,name:/^<\/?([\w:-]+)/u.exec(m[0])?.[1].toLowerCase(),closing:m[0].startsWith('</')}));
}
function attribute(raw,name){
 const opening=/^<[A-Za-z][\w:-]*/u.exec(raw)?.[0];
 if(!opening)return '';
 const attributes=raw.slice(opening.length).matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/gu);
 let result='';
 for(const m of attributes)if(m[1].toLowerCase()===name){check(!result,'Duplicate attribute '+name);result=m[2]??m[3]??m[4]??'';}
 return result;
}
function pairs(tokens,name){
 const out=[],stack=[];
 for(const t of tokens)if(t.name===name){
  if(!t.closing){stack.push(t);continue;}
  const opening=stack.pop();check(opening,'Unbalanced '+name);out.push({opening,start:opening.start,end:t.end});
 }
 check(!stack.length,'Unbalanced '+name);return out;
}
export function discoverCommercialBlocks(html,{protectedFragments=[],profileId='avtoturkey-city-v5'}={}){
 check(profileId==='avtoturkey-city-v5','Unknown automatic block profile');
 check(typeof html==='string'&&html.length>0&&html.length<=2_000_000,'Full HTML required');
 const tokens=htmlTokens(html), main=pairs(tokens,'main').filter(p=>attribute(p.opening.raw,'class').split(/\s+/u).includes('at-city-master-v5'));
 check(main.length===1,'Unsupported city template: unique at-city-master-v5 required');
 const titles=pairs(tokens,'title');check(titles.length===1,'Unique Title required');
 const sections=pairs(tokens,'section').filter(p=>p.start>main[0].start&&p.end<main[0].end);
 const blocks=[{id:'title',label:'Title',fragment:html.slice(titles[0].start,titles[0].end),zones:['title'],additionBudget:{title:3},approvedKeys:[],preserveMarkup:true}];
 for(const [id,label] of profile){
  const found=sections.filter(p=>attribute(p.opening.raw,'id')===id);
  check(found.length===1,'Unsupported city template: missing or duplicate '+id);
  const p=found[0],fragment=html.slice(p.start,p.end);
  check(!/<(?:script|style|iframe|form|input|select|textarea|lr-whitelabel|template|object|embed)\b/iu.test(fragment),'Interactive block must remain immutable: '+id);
  blocks.push({id,label,fragment,zones:['headings','text','anchors'],additionBudget:{headings:6,text:30,anchors:12},approvedKeys:[],preserveMarkup:true,editableAnchorText:true});
 }
 validateBlockManifest(html,blocks,protectedFragments);
 return {format:'bar-auto-block-map-v1',profileId,blocks,note:'Known city template only. Title and eleven approved content sections; H1, catalog, CTA, navigation, all tags and attributes, link destinations and numeric literals protected. Existing anchor labels inside approved content sections may be edited. Budgets are conservative row-addition limits, not proven word capacity. No fact or new key approval.'};
}
// Every tag/attribute, comment and raw-text element remains byte-identical.
// Anchor labels may change only with explicit block permission; destinations never change. Numeric visible literals remain fixed.
// Other text outside selected fragments is checked by immutableSlicesIntact.
export function automaticMarkupIntact(source,candidate,{editableAnchorRanges=[]}={}){
 const signature=(html,editable)=>{
  const tokens=htmlTokens(html);
  const anchors=pairs(tokens,'a').map((p,i)=>editable.has(i)?null:html.slice(p.start,p.end));
  let cursor=0,visible='';
  for(const t of tokens){visible+=html.slice(cursor,t.start)+' ';cursor=t.end;}visible+=html.slice(cursor);
  return JSON.stringify([tokens.map(t=>t.raw),anchors,visible.match(/\d+(?:[.,]\d+)*/gu)??[]]);
 };
 try{
  const editable=new Set(pairs(htmlTokens(source),'a').flatMap((p,i)=>editableAnchorRanges.some(r=>p.start>=r.start&&p.end<=r.end)?[i]:[]));
  return signature(source,editable)===signature(candidate,editable);
 }catch{return false;}
}
