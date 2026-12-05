import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const finite=Number.isFinite;
const pct=(a,b)=>b?Math.round(a/b*10000)/100:null;
const ensure=(ok,msg)=>{if(!ok)throw new Error(msg);};
const inside=(r)=>finite(r.current)&&r.current>=r.min&&r.current<=r.max;
export function diagnoseEditorialCycles({baseline,cycles,plan=[],adjustmentIds=[]}){
 ensure(baseline?.format==='bar-site-verification-v1'&&Array.isArray(cycles)&&cycles.length&&cycles.length<=2,'Expected baseline and one or two completed cycles');
 const rows=baseline.compliance.rows;
 const byId=new Map(rows.map(r=>[r.id,r]));
 ensure(byId.size===rows.length,'Duplicate original requirement');
 const originalApplicable=rows.filter(r=>!r.excludedReason);
 const adjusted=new Set(adjustmentIds);
 ensure(adjusted.size===adjustmentIds.length&&adjustmentIds.every(id=>byId.has(id)&&!byId.get(id).excludedReason),'Invalid preapproved adjustment IDs');
 const applicable=originalApplicable.filter(r=>!adjusted.has(r.id));
 const allocation=new Map();
 for(const row of plan){ensure(byId.has(row.id)&&!allocation.has(row.id),'Invalid or duplicate plan ID');allocation.set(row.id,row);}
 const details=[];
 let previous=new Map(rows.map(r=>[r.id,r]));
 for(const [index,cycle] of cycles.entries()){
  ensure(cycle.format===baseline.format&&cycle.snapshotId===baseline.snapshotId&&cycle.corpusSha256===baseline.corpusSha256&&cycle.baselineSha256===baseline.baselineSha256,'Frozen baseline or corpus changed');
  const current=new Map(cycle.compliance.rows.map(r=>[r.id,r]));
  ensure(current.size===rows.length&&cycle.compliance.rows.length===rows.length,'Requirement list changed');
  for(const r of rows){const s=current.get(r.id);ensure(s&&['zone','kind','key','initial','min','max','target','excludedReason'].every(k=>s[k]===r[k]),'Original requirement changed: '+r.id);}
  const measured=applicable.map(r=>({...current.get(r.id),priority:allocation.get(r.id)?.priority??'unplanned',block:allocation.get(r.id)?.block??'unplanned'}));
  const original=originalApplicable.map(r=>current.get(r.id));
  const group=(field)=>Object.fromEntries([...new Set(measured.map(r=>r[field]))].sort().map(key=>{
   const subset=measured.filter(r=>r[field]===key),fulfilled=subset.filter(inside).length;
   return [key,{total:subset.length,fulfilled,percent:pct(fulfilled,subset.length),below:subset.filter(r=>finite(r.current)&&r.current<r.min).length,above:subset.filter(r=>finite(r.current)&&r.current>r.max).length,unknown:subset.filter(r=>!finite(r.current)).length}];
  }));
  const fulfilled=measured.filter(inside).length;
  const lost=measured.filter(r=>inside(previous.get(r.id))&&!inside(r)).map(r=>r.id);
  const gained=measured.filter(r=>!inside(previous.get(r.id))&&inside(r)).map(r=>r.id);
  const unmet=measured.filter(r=>!inside(r)).map(r=>({id:r.id,zone:r.zone,kind:r.kind,term:r.term,priority:r.priority,block:r.block,importance:r.importance,current:r.current,min:r.min,max:r.max,delta:!finite(r.current)?null:r.current<r.min?r.min-r.current:r.max-r.current})).sort((a,b)=>b.importance-a.importance||a.id.localeCompare(b.id));
  details.push({cycle:index+1,metrics:cycle.metrics,original:{total:original.length,fulfilled:original.filter(inside).length,percent:pct(original.filter(inside).length,original.length)},adjusted:{total:measured.length,fulfilled,percent:pct(fulfilled,measured.length),required:Math.ceil(.98*measured.length),remaining:Math.max(0,Math.ceil(.98*measured.length)-fulfilled)},byZone:group('zone'),byPriority:group('priority'),byBlock:group('block'),gained,lost,unmet,regressions:cycle.regressions,newRecommendations:cycle.newRecommendations,completeCorpus:cycle.completeCorpus,numericalTargetsMet:cycle.numericalTargetsMet});
  previous=current;
 }
 const last=details.at(-1);
 const blockers=[];
 for(const [key,min] of Object.entries({keyTfidfScore:95,weightedCoverage:95,weightedDensity:90}))if(!finite(last.metrics[key]?.after)||last.metrics[key].after<min)blockers.push({code:'METRIC_BELOW_TARGET',key,value:last.metrics[key]?.after,min});
 if(last.adjusted.percent===null||last.adjusted.percent<98)blockers.push({code:'ADJUSTED_TZ_BELOW_TARGET',remaining:last.adjusted.remaining});
 if(last.regressions.length)blockers.push({code:'BASELINE_REGRESSIONS',count:last.regressions.length});
 if(last.newRecommendations.length)blockers.push({code:'NEW_RECOMMENDATIONS',count:last.newRecommendations.length});
 if(!last.completeCorpus)blockers.push({code:'INCOMPLETE_CORPUS'});
 if(last.unmet.some(r=>r.delta===null))blockers.push({code:'UNKNOWN_COUNTS'});
 return {format:'bar-editorial-diagnostics-v1',snapshotId:baseline.snapshotId,originalApplicable:originalApplicable.length,adjustmentIds:[...adjusted],cycles:details,blockers,iterationBudgetExhausted:cycles.length===2,numericalAuditPassed:blockers.length===0,publicationAuthorized:false,note:'Read-only audit of frozen BAR verification files; does not grant or validate new exclusions, change formulas or authorize further edits or publication.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [input,output,...rest]=process.argv.slice(2);ensure(input&&output&&!rest.length,'Usage: node bar-editorial-diagnostics.mjs input.json output.json');
 const data=JSON.parse(await readFile(input,'utf8'));const result=diagnoseEditorialCycles(data);await writeFile(output,JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify({snapshotId:result.snapshotId,blockers:result.blockers,iterationBudgetExhausted:result.iterationBudgetExhausted,publicationAuthorized:false}));
}
