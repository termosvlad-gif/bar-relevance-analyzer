import {readFile,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {createHash} from "node:crypto";
import {isDeepStrictEqual as eq} from "node:util";
import {checkedInput,createStoredJob,jobPath,getStoredJob,exists} from "./bar-managed-job-store.mjs";
import {executeStoredJob} from "./bar-managed-job-worker.mjs";
import {analyzeCommercialArchive,commercialContext} from "./bar-commercial-analysis.mjs";
import {scaffoldCitySource} from "./bar-restore-collection.mjs";
import {DIRECT_MODE} from "./bar-direct-editor.mjs";
const hash=s=>createHash("sha256").update(s).digest("hex");
const json=async p=>JSON.parse(await readFile(p,"utf8"));
const [oldId,archiveDir,...extra]=process.argv.slice(2);
const root=resolve(process.env.BAR_JOBS_ROOT??"");
if(!oldId||extra.length||!process.env.BAR_JOBS_ROOT||!process.env.BAR_CODEX_EXECUTABLE||process.env.BAR_ALLOW_CHATGPT_USAGE!=="1")throw Error("Usage: configured Codex; old-job-id [original-collection-directory]");
const oldDir=jobPath(root,oldId),old=await getStoredJob(root,oldId),input=await checkedInput(oldDir);
if(!["blocked","failed","completed_candidate"].includes(old.status)||await exists(join(oldDir,"worker.lock")))throw Error("Previous job must be finished and unlocked");
if(input.workflow===DIRECT_MODE)throw Error("Direct pilot cannot be repeated through migration");
if(input.corpus.format==="bar-corpus-v1")throw Error("Migration requires full saved report");
let context;
if(archiveDir){
 const d=resolve(archiveDir),original=await json(join(d,"report.json")),snapshot=original.snapshot;
 const geometry=x=>x.competitors.map(c=>[c.url,c.position,c.zones]);
 if(!eq(geometry(snapshot),geometry(input.corpus.snapshot))||!eq(snapshot.own.zones,input.corpus.snapshot.own.zones)||!eq(original.summary,input.corpus.summary)||snapshot.own.url!==input.targetUrl)throw Error("Original archive does not match restored report");
 const archive=await analyzeCommercialArchive(join(d,"html-archive"),snapshot,input.sourceHtml);
 const manifest=await json(join(d,"html-archive","manifest.json"));
 const own=manifest.entries.find(e=>e.role==="own");
 if(!own?.complete||!archive.complete||scaffoldCitySource(await readFile(join(d,"html-archive",own.file),"utf8"))!==input.sourceHtml)throw Error("Archive source mismatch");
 context={format:"bar-direct-competitor-context-v1",snapshotId:input.corpus.snapshot.id,ownHtmlSha256:hash(input.sourceHtml),originalSnapshotId:snapshot.id,observations:commercialContext(archive)};
}
const requestId=hash(JSON.stringify([oldId,DIRECT_MODE])).slice(0,32);
const out=await createStoredJob(root,{requestId,projectId:input.projectId,corpus:input.corpus,sourceHtml:input.sourceHtml,evidence:input.evidence,workflow:DIRECT_MODE,...(context?{competitorContext:context}:{})});
const dir=jobPath(root,requestId);
console.log("DIRECT BAR job ID: "+requestId+"; "+input.targetUrl+"; XMLRiver: 0");
if(!out.created){console.log(JSON.stringify(await getStoredJob(root,requestId),null,2));console.log("Existing direct pilot retained. No repeat model calls.");process.exit(0);}
await writeFile(join(dir,"parent-job.json"),JSON.stringify({oldId,oldStatus:old.status,oldModelUsage:old.modelUsage??null,snapshotId:old.snapshotId,workflow:DIRECT_MODE,publicationAuthorized:false},null,2),{flag:"wx",mode:0o600});
let last="";
const timer=setInterval(async()=>{try{const s=await getStoredJob(root,requestId),line=s.status+" · "+s.stage+" · "+JSON.stringify(s.modelUsage??{})+" · "+(s.reason??"");if(line!==last){console.log(line);last=line;}}catch{/* private storage */}},1000);
try{const result=await executeStoredJob(dir);console.log(JSON.stringify(result,null,2));console.log("RESULT DIRECTORY: "+dir);if(result.status!=="completed_candidate")process.exitCode=2;}finally{clearInterval(timer);}
