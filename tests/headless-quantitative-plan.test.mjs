import assert from 'node:assert/strict';
import test from 'node:test';
import {prepareQuantitativePlan, validateBlockManifest, immutableSlicesIntact, lostRequirementIds} from '../scripts/bar-quantitative-plan.mjs';
const source='<title>title</title><body><p>fixed</p><section id="a"><h2>alpha</h2><p>beta</p></section><section id="b"><p>beta</p></section></body>';
const a='<section id="a"><h2>alpha</h2><p>beta</p></section>', b='<section id="b"><p>beta</p></section>';
const blocks=[{id:'a',label:'A',fragment:a,zones:['headings','text'],additionBudget:{headings:3,text:3},approvedKeys:['gamma']},{id:'b',label:'B',fragment:b,zones:['text'],additionBudget:{text:3}}];
const row=(zone,key,min,max,kind='lemma')=>({id:JSON.stringify([zone,kind,key]),zone,kind,key,min,max,importance:50});
function report(html,nonAdditive=false){
 const matches=(key,text)=>Array.from(text.matchAll(new RegExp('\\b'+key+'\\b','g'))).length;
 const h=html.match(/<h2>(.*?)<\/h2>/g)?.join(' ')??'', title=html.match(/<title>(.*?)<\/title>/)?.[1]??'', txt=Array.from(html.matchAll(/<p>(.*?)<\/p>/g),m=>m[1]).join(' ');
 const plain=x=>x.replace(/<[^>]+>/g,' ');
 const terms=text=>['alpha','beta','gamma','fixed','title'].map(k=>[k,matches(k,plain(text))]).filter(x=>x[1]);
 const all=title+' '+h+' '+txt+(nonAdditive&&html.includes(a)&&html.includes(b)?' beta':'');
 const zones=Object.fromEntries(Object.entries({all,title,h1:'',headings:h,text:txt,anchors:''}).map(([z,text])=>[z,{termCounts:terms(text),ngramCounts:[]}]));
 return {meta:{queries:['alpha beta']},snapshot:{id:'same',language:'en',competitors:[{id:1}],own:{zones,truncated:false}}};
}
const build=(rows,overrides={},measure=async html=>report(html))=>prepareQuantitativePlan({baseline:report(source),html:source,blocks,rows,...overrides},measure);
test('measures fixed contributions and reconciles local/global delta once',async()=>{
 const rows=[row('all','beta',3,3),row('text','beta',3,3),row('all','fixed',1,1)];
 const plan=await build(rows);const text=plan.rows.find(r=>r.zone==='text'), all=plan.rows.find(r=>r.zone==='all'&&r.key==='beta');
 assert.equal(text.current,2);assert.equal(text.target,3);assert.equal(all.target,3);assert.equal(all.blocks.reduce((n,x)=>n+x.allocations.reduce((s,a)=>s+a.delta,0),0),1);
 assert.equal(plan.rows.find(r=>r.key==='fixed').immutable,1);assert.equal(plan.probeCount,4);assert.equal(plan.blockers.length,0);assert.equal(plan.publicationAuthorized,false);
});
test('rejects unreviewed new placement and reports fixed conflict and conditional minima',async()=>{
 const plan=await build([row('headings','unknown',1,1),row('all','fixed',0,0),row('all','alpha',0,0),row('headings','alpha',1,1)]);
 assert.ok(plan.blockers.some(x=>x.code==='INSUFFICIENT_REVIEWED_PLACEMENT'));assert.ok(plan.blockers.some(x=>x.code==='IMMUTABLE_ABOVE_MAX'));assert.ok(plan.blockers.some(x=>x.code==='CONDITIONAL_ZONE_MINIMA_EXCEED_GLOBAL_MAX'));assert.equal(plan.readyForEditorialReview,false);
});
test('proposes absent term only in approved block within declared budget',async()=>{
 const plan=await build([row('text','gamma',4,4)]);const r=plan.rows[0];assert.equal(r.target,3);assert.equal(r.remaining,1);assert.equal(r.blocks.find(x=>x.id==='b').target,0);
});
test('fails closed on nonadditive or changed corpus, duplicate/overlapping/protected blocks',async()=>{
 const plan=await build([row('all','beta',2,3)],{baseline:report(source,true)},async h=>report(h,true));assert.equal(plan.rows[0].status,'unmeasured');
 await assert.rejects(()=>build([row('all','beta',1,3)],{},async h=>({...report(h),snapshot:{...report(h).snapshot,id:'other'}})),/corpus changed/);
 assert.throws(()=>validateBlockManifest(source,[...blocks,{...blocks[0],id:'c'}]),/overlap/i);
 assert.throws(()=>validateBlockManifest(source,blocks,['<h2>alpha</h2>']),/protected/);
});
test('fixed HTML bytes and fulfilled original row IDs are preserved',()=>{
 assert.equal(immutableSlicesIntact(source,source.replace('beta','beta gamma'),blocks),true);
 assert.equal(immutableSlicesIntact(source,source.replace('fixed','changed'),blocks),false);
 const v=(rows)=>({compliance:{rows}});assert.deepEqual(lostRequirementIds(v([{id:'a',fulfilled:true},{id:'b',fulfilled:false}]),v([{id:'a',fulfilled:false},{id:'b',fulfilled:true}])),['a']);
});
