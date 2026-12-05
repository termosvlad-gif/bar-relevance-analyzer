import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseEditorialCycles} from '../scripts/bar-editorial-diagnostics.mjs';
const row=(id,current,zone='text')=>({id,zone,kind:'lemma',key:id,term:id,initial:0,min:1,max:2,target:1,importance:20,current,excludedReason:null});
const report=(rows,metrics={})=>({format:'bar-site-verification-v1',snapshotId:'frozen',corpusSha256:'corpus',baselineSha256:'baseline',compliance:{rows},metrics:Object.fromEntries(Object.entries({keyTfidfScore:100,weightedCoverage:100,weightedDensity:100,...metrics}).map(([key,after])=>[key,{before:50,after}])),regressions:[],newRecommendations:[],completeCorpus:true,numericalTargetsMet:false});
const baseline=report([row('a',0),row('b',0,'anchors')]);
test('reports gains and losses across two fixed cycles without granting publication',()=>{
 const out=diagnoseEditorialCycles({baseline,cycles:[report([row('a',1),row('b',0,'anchors')]),report([row('a',0),row('b',1,'anchors')])],plan:[{id:'a',block:'FAQ',priority:'P1'}]});
 assert.deepEqual(out.cycles[1].gained,['b']);assert.deepEqual(out.cycles[1].lost,['a']);assert.equal(out.cycles[1].byPriority.P1.fulfilled,0);assert.equal(out.cycles[1].adjusted.remaining,1);assert.equal(out.iterationBudgetExhausted,true);assert.equal(out.publicationAuthorized,false);
});
test('rejects changed corpus, requirements and more than two cycles',()=>{
 const c=report([row('a',1),row('b',1,'anchors')]);
 assert.throws(()=>diagnoseEditorialCycles({baseline,cycles:[{...c,corpusSha256:'other'}]}),/Frozen baseline/);
 const changed=structuredClone(c);changed.compliance.rows[0].max=3;
 assert.throws(()=>diagnoseEditorialCycles({baseline,cycles:[changed]}),/Original requirement changed/);
 assert.throws(()=>diagnoseEditorialCycles({baseline,cycles:[c,c,c]}),/one or two/);
});
test('separates preapproved adjustments from original compliance',()=>{
 const out=diagnoseEditorialCycles({baseline,cycles:[report([row('a',1),row('b',0,'anchors')])],adjustmentIds:['b']});
 assert.equal(out.cycles[0].original.percent,50);assert.equal(out.cycles[0].adjusted.percent,100);assert.equal(out.numericalAuditPassed,true);assert.equal(out.publicationAuthorized,false);
 assert.throws(()=>diagnoseEditorialCycles({baseline,cycles:[baseline],adjustmentIds:['nonexistent']}),/Invalid preapproved/);
});
test('unknown counts and regressions remain blockers',()=>{
 const c=report([row('a',null),row('b',1,'anchors')],{weightedDensity:70});c.regressions=[{id:'retained'}];
 const out=diagnoseEditorialCycles({baseline,cycles:[c]});
 assert.deepEqual(out.blockers.map(x=>x.code),['METRIC_BELOW_TARGET','ADJUSTED_TZ_BELOW_TARGET','BASELINE_REGRESSIONS','UNKNOWN_COUNTS']);
});
