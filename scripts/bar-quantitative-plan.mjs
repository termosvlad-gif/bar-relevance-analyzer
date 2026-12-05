import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import {automaticMarkupIntact} from './bar-auto-blocks.mjs';
const physical=['title','h1','headings','text','anchors'];
const zones=['all',...physical];
const sha=s=>createHash('sha256').update(s).digest('hex');
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const id=(z,k,t)=>JSON.stringify([z,k,t]);
const count=(report,zone,kind,key)=>{
 const rows=report?.snapshot?.own?.zones?.[zone]?.[kind==='lemma'?'termCounts':'ngramCounts'];
 if(!Array.isArray(rows))return null;
 const found=rows.find(x=>x[0]===key);return found?found[1]:rows.length>=(kind==='lemma'?4000:6000)?null:0;
};
const corpus=r=>[r.snapshot.id,r.snapshot.language,r.snapshot.competitors,r.meta.queries,r.meta.stopWords??[],r.meta.stopPhrases??[]];
export function validateBlockManifest(html,blocks,protectedFragments=[]){
 check(typeof html==='string'&&html.length>0&&html.length<=2_000_000&&Array.isArray(blocks)&&blocks.length>0&&blocks.length<=40,'Explicit editable block manifest required');
 check(Array.isArray(protectedFragments)&&protectedFragments.every(p=>typeof p==='string'&&p.length&&html.includes(p)),'Invalid protected fragments');
 const seen=new Set();
 const out=blocks.map(b=>{
  check(typeof b.id==='string'&&b.id&&b.id.length<=100&&!seen.has(b.id)&&typeof b.label==='string'&&b.label.trim()&&typeof b.fragment==='string'&&b.fragment.trim(),'Invalid block');seen.add(b.id);
  const start=html.indexOf(b.fragment);check(start>=0&&html.indexOf(b.fragment,start+1)<0,'Block must match exactly once: '+b.id);
  check(Array.isArray(b.zones)&&b.zones.length&&new Set(b.zones).size===b.zones.length&&b.zones.every(z=>physical.includes(z)),'Explicit physical zones required: '+b.id);
  check(b.additionBudget&&b.zones.every(z=>integer(b.additionBudget[z]))&&Object.keys(b.additionBudget).every(z=>b.zones.includes(z)),'Explicit zone addition budgets required: '+b.id);
  check(b.editableAnchorText!==true||(b.preserveMarkup===true&&b.zones.includes('anchors')),'Anchor editing requires explicit markup protection');
  check(Array.isArray(b.approvedKeys??[])&&(b.approvedKeys??[]).every(k=>typeof k==='string'&&k.trim()),'Invalid approved keys');
  const end=start+b.fragment.length;
  for(const p of protectedFragments){let i=html.indexOf(p);while(i>=0){check(end<=i||start>=i+p.length,'Editable block overlaps protected fragment: '+b.id);i=html.indexOf(p,i+1);}}
  return {id:b.id,label:b.label,fragment:b.fragment,zones:b.zones,additionBudget:b.additionBudget,approvedKeys:b.approvedKeys??[],start,end};
 }).sort((a,b)=>a.start-b.start);
 for(let i=1;i<out.length;i++)check(out[i].start>=out[i-1].end,'Editable blocks overlap');return out;
}
function mask(html,selected){
 let cursor=0,out='';for(const b of selected){
  // Keep a nonempty Title and the parser's main-source length guard. Punctuation has no word tokens.
  out+=html.slice(cursor,b.start)+(/^<title\b/i.test(b.fragment)?'<title>....</title>':'\n<p>'+'.'.repeat(1000)+'</p>\n');cursor=b.end;
 }return out+html.slice(cursor);
}
// Require every immutable byte slice between editable blocks to survive in order.
export function immutableSlicesIntact(source,candidate,blocks,protectedFragments=[]){
 const ranges=validateBlockManifest(source,blocks,protectedFragments);
 const editableAnchorRanges=ranges.filter(r=>blocks.find(b=>b.id===r.id)?.editableAnchorText===true);
 if(blocks.some(b=>b.preserveMarkup===true)&&!automaticMarkupIntact(source,candidate,{editableAnchorRanges}))return false;
 const fixed=[];let cursor=0;for(const b of ranges){fixed.push(source.slice(cursor,b.start));cursor=b.end;}fixed.push(source.slice(cursor));
 if(!candidate.startsWith(fixed[0])||!candidate.endsWith(fixed.at(-1)))return false;
 cursor=fixed[0].length;const end=candidate.length-fixed.at(-1).length;
 for(const slice of fixed.slice(1,-1)){if(!slice)continue;const pos=candidate.indexOf(slice,cursor);if(pos<0||pos+slice.length>end)return false;cursor=pos+slice.length;}
 return cursor<=end;
}
// No corpus collection, model invocation or candidate editing. The caller supplies the stock BAR replay.
export async function prepareQuantitativePlan({baseline,html,rows,blocks,protectedFragments=[],exclusions=[]},measure){
 check(typeof measure==='function','Explicit BAR measuring function required');
 const rs=validateBlockManifest(html,blocks,protectedFragments);
 check(Array.isArray(rows)&&rows.length&&rows.length<=20000,'Complete semantic registry required');
 const ids=new Set(),excluded=new Set(exclusions.map(x=>x.id));
 for(const r of rows){check(r.id===id(r.zone,r.kind,r.key)&&!ids.has(r.id)&&zones.includes(r.zone)&&['lemma','phrase'].includes(r.kind)&&typeof r.key==='string'&&integer(r.min)&&integer(r.max)&&r.min<=r.max,'Invalid semantic row');ids.add(r.id);}
 check(excluded.size===exclusions.length&&exclusions.every(x=>ids.has(x.id)&&typeof x.reason==='string'&&x.reason.trim()),'Invalid frozen exclusions');
 const failedProbes=[];
 const verify=async(source,label)=>{let out;try{out=await measure(source);}catch(e){failedProbes.push({id:label,reason:String(e).slice(0,240)});return null;}check(equal(corpus(baseline),corpus(out)),'Counterfactual corpus changed');check(!out.snapshot.own.truncated,'Counterfactual truncated');return out;};
 const full=await verify(html,'source');check(full&&equal(full.snapshot.own.zones,baseline.snapshot.own.zones),'Source calibration mismatch');
 const fixed=await verify(mask(html,rs),'fixed');
 const probes=[];for(const b of rs)probes.push(await verify(mask(html,[b]),b.id));
 const budgets=new Map(rs.map(b=>[b.id,{...b.additionBudget}]));
 const records=[],blockers=[];
 const groups=new Map();for(const r of rows){const k=JSON.stringify([r.kind,r.key]);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
 const ordered=[...groups.values()].sort((a,b)=>(a[0].kind==='phrase'?0:1)-(b[0].kind==='phrase'?0:1)||Math.max(...b.map(r=>r.importance??0))-Math.max(...a.map(r=>r.importance??0))||a[0].key.localeCompare(b[0].key));
 const inventory=(zone,kind,key)=>{
  const current=count(full,zone,kind,key),outside=count(fixed,zone,kind,key);
  const contributions=rs.map((b,i)=>{const n=count(probes[i],zone,kind,key);return integer(current)&&integer(n)?current-n:null;});
  const additive=integer(current)&&integer(outside)&&contributions.every(integer)&&outside+contributions.reduce((n,c)=>n+c,0)===current;
  return {current,outside,contributions,additive};
 };
 for(const group of ordered){
  const {kind,key}=group[0];
  const state=Object.fromEntries(zones.map(z=>[z,inventory(z,kind,key)]));
  const localRows=new Map(group.filter(r=>r.zone!=='all'&&!excluded.has(r.id)).map(r=>[r.zone,r]));
  const targets=Object.fromEntries(physical.map(z=>[z,state[z].contributions.slice()]));
  const total=z=>state[z].outside+targets[z].reduce((n,x)=>n+x,0);
  const allocate=(z,delta)=>{
   if(!state[z].additive||!delta)return delta;
   const choices=rs.flatMap((b,i)=>{
    if(!b.zones.includes(z))return [];
    const current=state[z].contributions[i],approved=b.approvedKeys.includes(key);
    // A new placement requires explicit review; existing occurrence is an automatic candidate, not fact approval.
    if(delta>0&&!approved&&current===0)return [];
    const capacity=delta>0?budgets.get(b.id)[z]:targets[z][i];
    return capacity>0?[{i,capacity,approved,current}]:[];
   }).sort((a,b)=>Number(b.approved)-Number(a.approved)||b.current-a.current||b.capacity-a.capacity||a.i-b.i);
   for(const c of choices){if(!delta)break;const d=Math.sign(delta)*Math.min(Math.abs(delta),c.capacity);targets[z][c.i]+=d;delta-=d;if(d>0)budgets.get(rs[c.i].id)[z]-=d;}
   return delta;
  };
  for(const [z,r] of localRows){const a=state[z];if(!a.additive)continue;const desired=Math.min(r.max,Math.max(r.min,a.current));allocate(z,desired-a.current);}
  const all=state.all;
  // Confirm the measured partition at document, fixed and every editable-block level.
  const partition=all.additive&&physical.every(z=>state[z].additive)&&
   physical.reduce((n,z)=>n+state[z].current,0)===all.current&&physical.reduce((n,z)=>n+state[z].outside,0)===all.outside&&
   rs.every((_,i)=>physical.reduce((n,z)=>n+state[z].contributions[i],0)===all.contributions[i]);
  const global=group.find(r=>r.zone==='all'&&!excluded.has(r.id));
  if(global&&partition){
   const minPossible=physical.reduce((n,z)=>n+Math.max(localRows.get(z)?.min??0,state[z].outside+state[z].contributions.reduce((s,c,i)=>s+(rs[i].zones.includes(z)?0:c),0)),0);
   if(minPossible>global.max)blockers.push({code:'CONDITIONAL_ZONE_MINIMA_EXCEED_GLOBAL_MAX',id:global.id,minPossible,max:global.max});
   let projected=physical.reduce((n,z)=>n+total(z),0);
   let delta=Math.min(global.max,Math.max(global.min,projected))-projected;
   // Resolve the global requirement with remaining room in physical zones, never double-count an addition.
   for(const z of ['text','headings','title','h1','anchors']){
    if(!delta)break;const local=localRows.get(z),current=total(z);
    // Excluded local rows have no target, but their raw counts are still measured.
    const room=delta>0?Math.max(0,(local?.max??Number.MAX_SAFE_INTEGER)-current):Math.max(0,current-(local?.min??0));
    const request=Math.sign(delta)*Math.min(Math.abs(delta),room);if(!request)continue;
    const remaining=allocate(z,request);delta-=request-remaining;
   }
  }
  for(const r of group){
   const a=state[r.zone],ignored=excluded.has(r.id),isAll=r.zone==='all';
   const additive=a.additive&&(!isAll||partition);
   const blockRows=rs.map((b,i)=>({id:b.id,current:a.contributions[i],target:additive?(isAll?physical.reduce((n,z)=>n+targets[z][i],0):targets[r.zone][i]):null,
    allocations:additive?(isAll?physical.filter(z=>targets[z][i]!==state[z].contributions[i]).map(z=>({zone:z,delta:targets[z][i]-state[z].contributions[i]})):targets[r.zone][i]!==a.contributions[i]?[{zone:r.zone,delta:targets[r.zone][i]-a.contributions[i]}]:[]):[]}));
   const immutable=additive?(isAll?physical.reduce((n,z)=>n+state[z].outside+state[z].contributions.reduce((s,c,i)=>s+(rs[i].zones.includes(z)?0:c),0),0):a.outside+a.contributions.reduce((s,c,i)=>s+(rs[i].zones.includes(r.zone)?0:c),0)):null;
   const target=additive?(isAll?physical.reduce((n,z)=>n+total(z),0):total(r.zone)):null;
   const remaining=target===null?null:Math.min(r.max,Math.max(r.min,target))-target;
   const status=ignored?'excluded':!additive?'unmeasured':immutable>r.max?'fixed-conflict':remaining?'unallocated':target===a.current?'retain':'allocated';
   if(!ignored&&['unmeasured','fixed-conflict','unallocated'].includes(status))blockers.push({code:status==='unmeasured'?(a.additive?'GLOBAL_PARTITION_UNVERIFIED':'NON_ADDITIVE_OR_UNKNOWN'):status==='fixed-conflict'?'IMMUTABLE_ABOVE_MAX':'INSUFFICIENT_REVIEWED_PLACEMENT',id:r.id,remaining});
   records.push({id:r.id,zone:r.zone,kind,key,term:r.term??key,importance:r.importance??0,min:r.min,max:r.max,current:a.current,outsideBlocks:a.outside,immutable,additive,target,remaining,status,excluded:ignored,blocks:blockRows});
  }
 }
 const byId=new Map(records.map(r=>[r.id,r]));
 // Check necessary phrase-to-lemma bounds. This is not a proof of complete joint feasibility.
 for(const r of records.filter(r=>r.kind==='phrase'&&!r.excluded))for(const key of new Set(r.key.split(' '))){
  const lemma=byId.get(id(r.zone,'lemma',key));if(!lemma||lemma.excluded)continue;
  if(r.min>lemma.max)blockers.push({code:'PHRASE_MIN_EXCEEDS_LEMMA_MAX',id:r.id,lemmaId:lemma.id});
  else if(integer(r.target)&&integer(lemma.target)&&r.target>lemma.target)blockers.push({code:'PHRASE_TARGET_EXCEEDS_LEMMA_TARGET',id:r.id,lemmaId:lemma.id});
 }
 return {format:'bar-quantitative-plan-v1',snapshotId:baseline.snapshot.id,sourceSha256:sha(html),manifest:rs.map(({id,label,start,end,zones,additionBudget,approvedKeys})=>({id,label,start,end,zones,additionBudget,approvedKeys})),probeCount:rs.length+2,failedProbes,rows:records,blockers,remainingBudgets:Object.fromEntries(budgets),readyForEditorialReview:blockers.length===0,publicationAuthorized:false,note:'Measured block contributions and conditional zone partition; not proof of future disjointness or full joint feasibility. Add budgets count row occurrences, not independent words. No new exclusions, factual approval, or publication authorized.'};
}
export function lostRequirementIds(current,next){const fulfilled=new Set(current.compliance.rows.filter(r=>!r.excludedReason&&r.fulfilled).map(r=>r.id));return next.compliance.rows.filter(r=>fulfilled.has(r.id)&&!r.fulfilled).map(r=>r.id);}
