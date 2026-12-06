import {readFile,writeFile,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {createStoredJob,getStoredJob,jobPath,exists} from './bar-managed-job-store.mjs';
import {executeStoredJob} from './bar-managed-job-worker.mjs';
import {scaffoldCitySource} from './bar-restore-collection.mjs';
import {isDeepStrictEqual as eq} from 'node:util';
import {verifySiteDraft} from './bar-verify.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const json=async p=>JSON.parse(await readFile(p,'utf8'));
const [inputPath,...extra]=process.argv.slice(2);
if(!inputPath||extra.length||!process.env.BAR_JOBS_ROOT||!process.env.BAR_CODEX_EXECUTABLE||process.env.BAR_ALLOW_CHATGPT_USAGE!=='1')throw Error('Use configured private job storage and authenticated Codex');
const input=resolve(inputPath),root=resolve(process.env.BAR_JOBS_ROOT);
const provenance=await json(join(input,'provenance.json')),report=await json(join(input,'baseline','report.json'));
const original=await readFile(join(input,'original.html'),'utf8'),sourceHtml=await readFile(join(input,'source.html'),'utf8');
if(provenance.format!=='bar-restored-collection-v1'||provenance.snapshotId!==report.snapshot.id||provenance.target!==report.snapshot.own.url||provenance.originalSha256!==hash(original)||provenance.sourceSha256!==hash(sourceHtml)||scaffoldCitySource(original)!==sourceHtml||!eq(provenance.summary,report.summary))throw Error('Restored archive mismatch');
const replay=await verifySiteDraft(report,sourceHtml);
if(!replay.verification.completeCorpus||!eq(replay.after.summary,report.summary)||!eq(replay.after.snapshot.own.zones,report.snapshot.own.zones))throw Error('Calibration failed');
const requestId=hash(JSON.stringify([provenance.originalSnapshotId,report.snapshot.id,provenance.sourceSha256,'automatic-pilot-v1'])).slice(0,32);
const out=await createStoredJob(root,{requestId,projectId:'autoturkey',corpus:report,sourceHtml});
const dir=jobPath(root,requestId);
if(out.created)await writeFile(join(dir,'import-provenance.json'),JSON.stringify(provenance,null,2),{flag:'wx',mode:0o600});
console.log('BAR job ID: '+requestId+'; '+provenance.target+'; XMLRiver: 0');
if(!out.created){console.log(JSON.stringify(await getStoredJob(root,requestId),null,2));console.log('Existing job retained. No duplicate model calls.');process.exit(0);}
let last='';
const timer=setInterval(async()=>{try{const s=await getStoredJob(root,requestId),line=s.status+' · '+s.stage+' · '+(s.reason??'')+' · '+JSON.stringify(s.modelUsage??{});if(line!==last){console.log(line);last=line;}}catch{/* private storage */}},1000);
try{const result=await executeStoredJob(dir);console.log(JSON.stringify(result,null,2));console.log('RESULT DIRECTORY: '+dir);if(result.status!=='completed_candidate')process.exitCode=2;}finally{clearInterval(timer);}
