import {mkdir,readFile,writeFile,rename,readdir,stat} from "node:fs/promises";
import {join,resolve} from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {resolveProject} from "./bar-project-registry.mjs";
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
export const readJson=async p=>JSON.parse(await readFile(p,"utf8"));
export const exists=async p=>{try{await stat(p);return true;}catch(e){if(e.code==="ENOENT")return false;throw e;}};
export async function atomicJson(path,value){
 const tmp=path+"."+randomUUID()+".tmp";
 await writeFile(tmp,JSON.stringify(value),{flag:"wx",mode:0o600});await rename(tmp,path);
}
export const validId=id=>typeof id==="string"&&/^[a-f0-9]{32}$/.test(id);
export function jobPath(root,id){if(!validId(id))throw Error("Invalid job ID");return join(resolve(root),id);}
export function validateJobInput(data){
 if(!data||!validId(data.requestId)||typeof data.sourceHtml!=="string"||!data.sourceHtml.trim()||data.sourceHtml.length>2_000_000||!data.corpus||typeof data.corpus!=="object")throw Error("Saved corpus and matching HTML required");
 const archive=data.corpus,snap=archive.snapshot,report=archive.format!=="bar-corpus-v1";
 if(snap?.version!==5||!snap.id||!snap.own?.url||!Array.isArray(snap.competitors)||!snap.competitors.length)throw Error("Snapshot v5 required");
 if(report&&(!archive.meta||archive.meta.snapshotId!==snap.id||!archive.summary))throw Error("Complete BAR report required");
 const queries=report?archive.meta.queries:archive.queries;
 if(!Array.isArray(queries)||!queries.length||queries.length>20||queries.some(q=>typeof q!=="string"||!q.trim()||q.length>160))throw Error("Invalid queries");
 const target=resolveProject(data.projectId,snap.own.url);
 if(data.targetUrl&&data.targetUrl!==target.target)throw Error("Target mismatch");
 const evidence=data.evidence??[];
 if(data.workflow!==undefined&&data.workflow!=="direct-block-v1")throw Error("Unsupported workflow");
 const context=data.competitorContext;
 if(context!==undefined&&(data.workflow!=="direct-block-v1"||context?.format!=="bar-direct-competitor-context-v1"||context.snapshotId!==snap.id||typeof context.ownHtmlSha256!=="string"||JSON.stringify(context).length>120000))throw Error("Invalid optional commercial context");
 if(!Array.isArray(evidence)||evidence.length>30||evidence.some(e=>typeof e?.fact!=="string"||!e.fact.trim()||e.fact.length>2000||typeof e.source!=="string"||!e.source.trim()||e.source.length>1000))throw Error("Invalid evidence");
 return {requestId:data.requestId,projectId:target.id,targetUrl:target.target,corpus:archive,sourceHtml:data.sourceHtml,evidence,...(data.workflow?{workflow:data.workflow}:{}),...(context!==undefined?{competitorContext:context}:{})};
}
export async function createStoredJob(root,raw){
 const input=validateJobInput(raw),digest=hash(input),id=input.requestId,dir=jobPath(root,id);
 await mkdir(root,{recursive:true,mode:0o700});
 try{await mkdir(dir,{mode:0o700});}catch(e){
  if(e.code!=="EEXIST")throw e;
  const existing=await readJson(join(dir,"state.json"));
  if(existing.inputSha256!==digest)throw Error("Request ID already used for different input");
  return {job:existing,created:false};
 }
 const now=new Date().toISOString(),archive=input.corpus;
 const state={id,projectId:input.projectId,targetUrl:input.targetUrl,snapshotId:archive.snapshot.id,queries:archive.meta?.queries??archive.queries,searchQuery:archive.meta?.serpQuery??archive.snapshot.serpQuery??null,status:"queued",stage:"queued",...(input.workflow?{workflow:input.workflow}:{}),createdAt:now,updatedAt:now,events:[{at:now,stage:"queued"}],inputSha256:digest,publicationAuthorized:false};
 await writeFile(join(dir,"input.json"),JSON.stringify(input),{flag:"wx",mode:0o600});await atomicJson(join(dir,"state.json"),state);
 return {job:state,created:true};
}
export async function updateJob(dir,patch){
 const s=await readJson(join(dir,"state.json")),now=new Date().toISOString();
 const next={...s,...patch,updatedAt:now,events:[...s.events,{at:now,stage:patch.stage??s.stage,status:patch.status??s.status}],publicationAuthorized:false};
 await atomicJson(join(dir,"state.json"),next);return next;
}
function alive(pid){if(!Number.isInteger(pid)||pid<2)return false;try{process.kill(pid,0);return true;}catch(e){return e.code==="EPERM";}}
export async function getStoredJob(root,id){
 const dir=jobPath(root,id),s=await readJson(join(dir,"state.json"));
 const {pid,...rest}=s;delete rest.inputSha256;
 const interrupted=s.status==="running"&&!alive(pid);
 return {...rest,...(interrupted?{status:"interrupted",reason:"WORKER_INTERRUPTED_NO_AUTOMATIC_RETRY"}:{}),cancelRequested:await exists(join(dir,"cancel-requested"))};
}
export async function listStoredJobs(root){
 await mkdir(root,{recursive:true,mode:0o700});
 const ids=(await readdir(root,{withFileTypes:true})).filter(x=>x.isDirectory()&&validId(x.name)).map(x=>x.name);
 const jobs=[];for(const id of ids){try{jobs.push(await getStoredJob(root,id));}catch(e){if(e.code!=="ENOENT")throw e;}}
 return jobs.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
export async function requestCancel(root,id){
 const dir=jobPath(root,id),s=await getStoredJob(root,id);
 if(!["queued","running"].includes(s.status))throw Error("Only an active job can be cancelled");
 await writeFile(join(dir,"cancel-requested"),"",{mode:0o600,flag:"a"});
 return getStoredJob(root,id);
}
export async function checkedInput(dir){
 const state=await readJson(join(dir,"state.json")),input=await readJson(join(dir,"input.json"));
 if(hash(input)!==state.inputSha256)throw Error("Stored job input changed");
 return validateJobInput(input);
}
