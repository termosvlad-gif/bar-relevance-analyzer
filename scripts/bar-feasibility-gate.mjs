// Separate acceptance accounting. Never alters the original BAR verification.
import {readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {isDeepStrictEqual as equal} from "node:util";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
const check=(ok,message)=>{if(!ok)throw new Error(message);};
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const percent=(n,d)=>d?Math.round(10000*n/d)/100:null;
const fixed=r=>[r.id,r.zone,r.kind,r.key,r.initial,r.min,r.max,r.target,r.excludedReason??null];
function rows(v){
  check(v?.format==="bar-site-verification-v1"&&Array.isArray(v.compliance?.rows),"Expected BAR verification");
  const by=new Map();
  for(const r of v.compliance.rows){
    check(r.id===JSON.stringify([r.zone,r.kind,r.key])&&!by.has(r.id)&&Number.isInteger(r.min)&&Number.isInteger(r.max)&&r.min>=0&&r.max>=r.min,"Invalid fixed row");
    check(r.current===null||Number.isInteger(r.current)&&r.current>=0,"Invalid measured count");
    check(r.fulfilled===(r.current!==null&&r.current>=r.min&&r.current<=r.max),"Inconsistent fulfillment");
    by.set(r.id,r);
  }
  return by;
}
export function feasibilityGate(referenceBytes,after,plan){
  const before=JSON.parse(referenceBytes.toString("utf8"));
  const base=rows(before), next=rows(after);
  check(plan?.format==="bar-feasibility-plan-v1"&&plan.targetPercent===98&&hash(referenceBytes)===plan.referenceVerificationSha256,"Frozen reference mismatch");
  for(const k of ["snapshotId","baselineSha256","corpusSha256"])check(plan[k]===before[k]&&before[k]===after[k],"Corpus or baseline changed");
  check(plan.referenceDraftSha256===before.draftSha256,"Reference draft changed");
  check(equal([...base.values()].map(fixed),[...next.values()].map(fixed)),"Fixed requirements or classification changed");
  const applicable=[...base.values()].filter(r=>!r.excludedReason);
  check(applicable.length===plan.originalApplicable&&base.size-applicable.length===plan.originalExcluded,"Classification counts changed");
  const exceptions=new Map();
  for(const e of plan.exceptions){
    check(base.has(e.id)&&!base.get(e.id).excludedReason&&!exceptions.has(e.id)&&typeof e.reason==="string"&&e.reason.trim()&&["numeric_conflict","anchor_lock"].includes(e.category),"Invalid exception");
    exceptions.set(e.id,e);
  }
  const used=new Set(),certified=new Set();
  for(const c of plan.numericCertificates){
    check(Array.isArray(c.ids)&&c.ids.length>=3&&c.ids.includes(c.exceptionId)&&exceptions.get(c.exceptionId)?.category==="numeric_conflict","Invalid certificate exception");
    const group=c.ids.map(id=>{
      check(base.has(id)&&!base.get(id).excludedReason&&!used.has(id),"Certificates must be disjoint applicable rows");
      used.add(id);return base.get(id);
    });
    const [cap,...children]=group;
    check(cap.kind==="lemma","Expected lemma cap");
    if(c.type==="TERM_VIA_DISJOINT_ZONES"){
      check(cap.zone==="all"&&children.every(r=>r.kind==="lemma"&&r.key===cap.key&&["title","h1","headings","text","anchors"].includes(r.zone))&&new Set(children.map(r=>r.zone)).size===children.length,"Invalid zone budget");
      // This certificate is conditional on the reviewed nonoverlapping template.
    }else if(c.type==="SAME_SIDE_PARENT_SUM"){
      const tokens=children.map(r=>r.key.split(" "));
      check(children.every((r,i)=>r.kind==="phrase"&&r.zone===cap.zone&&tokens[i].length===2),"Expected same-zone bigrams");
      check([0,1].some(side=>tokens.every(t=>t[side]===cap.key)&&new Set(tokens.map(t=>t[1-side])).size===tokens.length),"Bigrams may overlap");
    }else throw new Error("Unknown certificate type");
    check(children.reduce((n,r)=>n+r.min,0)>cap.max,"No numerical contradiction");
    certified.add(c.exceptionId);
  }
  for(const e of exceptions.values()){
    check(e.category==="numeric_conflict"?certified.has(e.id):base.get(e.id).zone==="anchors"&&base.get(e.id).min>0&&!used.has(e.id),"Exception not supported by declared certificate or anchor lock");
  }
  const raw=[...next.values()].filter(r=>!r.excludedReason), adjusted=raw.filter(r=>!exceptions.has(r.id));
  const tally=rs=>({applicable:rs.length,fulfilled:rs.filter(r=>r.fulfilled).length,unknown:rs.filter(r=>r.current===null).length,percent:percent(rs.filter(r=>r.fulfilled).length,rs.length)});
  const original=tally(raw), result=tally(adjusted);
  check(original.applicable===after.compliance.applicable&&original.fulfilled===after.compliance.fulfilled&&original.unknown===after.compliance.unknown&&original.percent===after.compliance.percent,"Original verification tally mismatch");
  const needed=Math.ceil(adjusted.length*98/100);
  const metrics=Object.fromEntries(Object.entries({keyTfidfScore:95,weightedCoverage:95,weightedDensity:90}).map(([k,min])=>[k,{value:after.metrics[k].after,min,passed:Number.isFinite(after.metrics[k].after)&&after.metrics[k].after>=min&&after.metrics[k].after<=100}]));
  return {format:"bar-feasibility-gate-v1",snapshotId:after.snapshotId,baselineSha256:after.baselineSha256,referenceVerificationSha256:plan.referenceVerificationSha256,original,adjusted:{...result,needed,remaining:Math.max(0,needed-result.fulfilled)},exceptions:[...exceptions.values()],metrics,
    adjustedThresholdMet:result.applicable>0&&result.unknown===0&&result.fulfilled>=needed,regressions:after.regressions.length,newRecommendations:after.newRecommendations.length,completeCorpus:after.completeCorpus===true,
    conditionalEvidenceReviewRequired:true,publicationAuthorized:false,note:"Separate accounting only. Numeric zone partitions, anchor locks and keyword protection require editorial evidence; original BAR report, regressions and publication gate remain unchanged."};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [reference,after,plan,output,...rest]=process.argv.slice(2);
  if(!reference||!after||!plan||!output||rest.length)throw new Error("Usage: bar-feasibility-gate.mjs reference-verification.json final-verification.json frozen-plan.json output.json");
  const result=feasibilityGate(await readFile(reference),JSON.parse(await readFile(after,"utf8")),JSON.parse(await readFile(plan,"utf8")));
  await writeFile(output,JSON.stringify(result,null,2),{flag:"wx",mode:0o600});
  console.log(JSON.stringify({original:result.original,adjusted:result.adjusted,metrics:result.metrics,regressions:result.regressions,publicationAuthorized:false},null,2));
}
