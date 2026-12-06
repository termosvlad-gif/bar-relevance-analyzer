import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as eq} from 'node:util';
import {pathToFileURL} from 'node:url';
import {callWorker} from './bar-worker.mjs';
import {analyzeOffline,exportOffline} from './bar-offline.mjs';
import {verifyHtmlArchive} from './bar-html-archive.mjs';
const check=(ok,message)=>{if(!ok)throw Error(message);};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=async path=>JSON.parse(await readFile(path,'utf8'));
export const SEO_SCAFFOLD='<section class="section" id="seo-text"><div class="section-head"><div><div class="subtle-label"></div><h2></h2></div></div><div class="seo-box"><article class="seo-content"><p></p><p></p><h3></h3><p></p><p></p><h3></h3><p></p><p></p><p></p></article></div></section>\n';
export function scaffoldCitySource(original){
 const marker='<section class="section" id="faq">';
 if(/<section\b[^>]*\bid=["']seo-text["']/iu.test(original))return original;
 check(original.includes('at-city-master-v5')&&original.split(marker).length===2,'Unsupported city SEO insertion point');
 return original.replace(marker,SEO_SCAFFOLD+marker);
}
export async function restoreCollection(input,searchFile,output){
 const report=await json(join(input,'report.json')),collection=await json(join(input,'collection.json')),search=await json(searchFile);
 const archive=await verifyHtmlArchive(join(input,'html-archive'),report.snapshot);
 const target=report.snapshot.own.url;
 check(/^https:\/\/arenda-avto-turciya\.ru\/city\/[a-z0-9-]+\/$/u.test(target),'Exact AutoTurkey city required');
 check(search.format==='bar-search-v1'&&search.complete&&search.input.ownUrl===target&&search.input.query===report.meta.serpQuery&&search.actualAttempts===1,'Search provenance mismatch');
 check(search.competitors.length===collection.expected&&collection.snapshotId===report.snapshot.id&&collection.analyzed===report.snapshot.competitors.length&&report.meta.competitorsAnalyzed===collection.analyzed,'Collection provenance mismatch');
 check(archive.completeCompetitors&&archive.entries.every(e=>e.complete&&!e.analysisTruncated)&&report.snapshot.competitors.length>=3,'At least 3 complete competitor HTMLs required');
 const selected=archive.entries.filter(e=>e.role==='competitor');
 const match=(a,b)=>a.url===b.url&&a.position===b.position;
 check(selected.every(e=>search.competitors.some(x=>match(e,x))),'Selected URLs or positions differ from saved SERP');
 const missing=search.competitors.filter(x=>!selected.some(e=>match(e,x)));
 check(missing.length===collection.expected-collection.analyzed,'Missing competitors mismatch');
 const excluded=missing.map(x=>{const warning=(report.warnings??[]).find(w=>w.url===x.url&&w.position===x.position&&w.code==='fetch_failed');check(warning,'Missing document must have archived fetch failure');return {...x,reason:warning.error};});
 const pages=new Map();for(const e of archive.entries){const bytes=await readFile(join(input,'html-archive',e.file));check(hash(bytes)===e.sha256,'Archive hash mismatch');pages.set(e.url,{e,bytes});}
 const opts={queries:report.meta.queries,serpQuery:report.meta.serpQuery,language:report.snapshot.language,ownPage:{url:target,name:'АвтоТурция'},competitors:selected.map(e=>({url:e.url,position:e.position,name:new URL(e.url).hostname})),stopWords:report.meta.stopWords,stopPhrases:report.meta.stopPhrases,search:report.snapshot.search};
 const prior=globalThis.fetch;let reads=0,blocked=0,result;
 globalThis.fetch=async(resource,options={})=>{const url=resource instanceof URL?resource.href:typeof resource==='string'?resource:resource.url,p=pages.get(url);if(!p||(options.method??'GET').toUpperCase()!=='GET'||options.redirect!=='manual'||reads>=4*pages.size){blocked++;throw Error('Offline archive only');}reads++;return new Response(p.bytes,{status:200,headers:{'content-type':p.e.contentType}});};
 try{const r=await callWorker('/api/analyze-run',opts,()=>reads+blocked);check(r.response.ok&&!blocked,'Offline replay failed');result=r.result;}finally{globalThis.fetch=prior;}
 check(result.meta.competitorsAnalyzed===selected.length&&result.meta.competitorsRequested===selected.length&&result.meta.competitorsFound===search.competitors.length&&eq(result.summary,report.summary)&&eq(result.snapshot.own.zones,report.snapshot.own.zones)&&eq(result.snapshot.competitors.map(d=>[d.url,d.position,d.zones]),report.snapshot.competitors.map(d=>[d.url,d.position,d.zones])),'Original corpus replay mismatch');
 const original=new TextDecoder('utf-8',{fatal:true}).decode(pages.get(target).bytes),source=scaffoldCitySource(original);
 const replay=await analyzeOffline({snapshot:result.snapshot,queries:result.meta.queries,stopWords:result.meta.stopWords,stopPhrases:result.meta.stopPhrases,ownHtml:source});
 check(eq(replay.summary,result.summary)&&eq(replay.snapshot.own.zones,result.snapshot.own.zones),'Empty scaffold changed measurements');
 await mkdir(output,{mode:0o700});await exportOffline(result,join(output,'baseline'));
 await writeFile(join(output,'original.html'),original,{flag:'wx'});await writeFile(join(output,'source.html'),source,{flag:'wx'});
 const provenance={format:'bar-restored-collection-v1',originalSnapshotId:report.snapshot.id,snapshotId:result.snapshot.id,target,queries:result.meta.queries,selected:opts.competitors,excluded,originalSha256:hash(original),sourceSha256:hash(source),scaffoldAdded:source!==original,localReads:reads,networkRequests:0,paidRequests:0,summary:result.summary,publicationAuthorized:false};
 await writeFile(join(output,'provenance.json'),JSON.stringify(provenance,null,2),{flag:'wx'});return provenance;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){const [input,search,output,...extra]=process.argv.slice(2);check(input&&search&&output&&!extra.length,'Usage: bar-restore-collection.mjs COLLECTION SEARCH_JSON NEW_OUTPUT');console.log(JSON.stringify(await restoreCollection(resolve(input),resolve(search),resolve(output)),null,2));}
