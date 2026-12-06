import {createServer,request as httpRequest} from "node:http";
import {spawn} from "node:child_process";
import {readFile,rm,stat} from "node:fs/promises";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {timingSafeEqual} from "node:crypto";
import {createStoredJob,getStoredJob,listStoredJobs,requestCancel,jobPath,exists,updateJob} from "./bar-managed-job-store.mjs";
import {publicProjects} from "./bar-project-registry.mjs";
const here=fileURLToPath(new URL(".",import.meta.url));
const json=(res,status,value)=>{res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});res.end(JSON.stringify(value));};
async function body(req){
 if(!/^application\/json\b/i.test(req.headers["content-type"]??""))throw Error("JSON required");
 let size=0;const chunks=[];
 for await(const b of req){size+=b.length;if(size>55_000_000)throw Error("Input too large");chunks.push(b);}
 return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
const auth=(req,token)=>{const a=Buffer.from(req.headers.authorization??""),b=Buffer.from("Bearer "+token);return a.length===b.length&&timingSafeEqual(a,b);};
const downloads=new Map([["snapshot.json","baseline/snapshot.json"],["report.json","baseline/report.json"],["bar-brief.md","baseline/bar-brief.md"],["terms.csv","baseline/terms.csv"],["ngrams.csv","baseline/ngrams.csv"],["editorial-input.json","editorial-input.json"],["classification-review.json","classification/review.json"]]);
export function createJobGateway({root,token,upstreamPort=3002,launch}){
 if(!root||typeof token!=="string"||token.length<32)throw Error("Private storage and strong BAR_JOBS_TOKEN required");
 const active=new Map(),starting=new Set();
 const start=async id=>{
  if(active.has(id)||starting.has(id))throw Error("Job already active");
  starting.add(id);
  try{
   const dir=jobPath(root,id);if(await exists(join(dir,"worker.lock")))throw Error("Interrupted worker lock; no duplicate execution");
   const child=launch?launch(dir):spawn(process.execPath,["--experimental-strip-types",join(here,"bar-managed-job-worker.mjs"),dir],{stdio:"ignore",shell:false,windowsHide:true});
   active.set(id,child);
   child.once("error",async()=>{active.delete(id);try{await updateJob(dir,{status:"failed",stage:"launch",reason:"WORKER_LAUNCH_FAILED",pid:null});}catch{/* private storage error */}});
   child.once("exit",async()=>{active.delete(id);try{const s=await getStoredJob(root,id);if(["queued","running","interrupted"].includes(s.status))await updateJob(dir,{status:"interrupted",stage:"interrupted",reason:"WORKER_INTERRUPTED_NO_AUTOMATIC_RETRY",pid:null});}catch{/* private storage error */}});
  }finally{starting.delete(id);}
 };
 return createServer(async(req,res)=>{
  const url=new URL(req.url??"/","http://localhost");
  try{
   if(url.pathname==="/jobs"||url.pathname==="/jobs/client.js"){
    if(req.method!=="GET")return json(res,405,{error:"Method not allowed"});
    const script=url.pathname.endsWith(".js"),data=await readFile(join(here,script?"bar-jobs-client.js":"bar-jobs.html"));
    res.writeHead(200,{"Content-Type":script?"application/javascript; charset=utf-8":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"});return res.end(data);
   }
   if(url.pathname==="/api/jobs"||url.pathname.startsWith("/api/jobs/")){
    if(!auth(req,token))return json(res,401,{error:"Private job access required"});
    if(req.method==="GET"&&url.pathname==="/api/jobs/projects")return json(res,200,{projects:publicProjects()});
    if(req.method==="GET"&&url.pathname==="/api/jobs")return json(res,200,{jobs:await listStoredJobs(root)});
    if(req.method==="POST"&&url.pathname==="/api/jobs"){
     const out=await createStoredJob(root,await body(req));if(out.created)await start(out.job.id);
     return json(res,out.created?202:200,{job:await getStoredJob(root,out.job.id)});
    }
    const m=/^\/api\/jobs\/([a-f0-9]{32})(?:\/(cancel|resume|files\/[a-z.-]+))?$/.exec(url.pathname);
    if(!m)return json(res,404,{error:"Unknown route"});
    const [,id,action]=m,dir=jobPath(root,id),job=await getStoredJob(root,id);
    if(req.method==="GET"&&!action)return json(res,200,{job});
    if(req.method==="POST"&&action==="cancel")return json(res,202,{job:await requestCancel(root,id)});
    if(req.method==="POST"&&action==="resume"){
     if(!["blocked","cancelled"].includes(job.status)||active.has(id)||starting.has(id)||await exists(join(dir,"worker.lock")))return json(res,409,{error:"Job cannot safely resume"});
     if(!await exists(join(dir,"pipeline","ready.json"))&&!(job.status==="cancelled"&&!await exists(join(dir,"pipeline"))))return json(res,409,{error:"No complete checkpoint; no automatic repeat"});
     if(job.reason!=="AI_PROVIDER_NOT_CONFIGURED"&&job.status!=="cancelled"&&job.reason!=="classification-invocation-limit"&&job.reason!=="classification-editorial-review-required"&&job.reason!=="classification-editor-response-required")return json(res,409,{error:"Unresolved checkpoint requires review"});
     await rm(join(dir,"cancel-requested"),{force:true});await start(id);
     return json(res,202,{job:await getStoredJob(root,id)});
    }
    if(req.method==="GET"&&action?.startsWith("files/")){
     const name=action.slice(6);let file=downloads.get(name);
     const round=job.result?.reportRound;
     if(typeof round==="string"&&/^round-0[0-3]$/u.test(round)){
      const final=new Map([["final-verification.json","verification.json"],["final-report.json","report.json"],["final-html.txt","selected-html.txt"],["iterations.json","iterations.json"],["quantitative-plan.json","quantitative-plan.json"]]);
      if(final.has(name))file=join("session",round,final.get(name));
     }
     if(!file)return json(res,404,{error:"Unknown artifact"});
     const path=join(dir,"pipeline",file),meta=await stat(path);if(!meta.isFile()||meta.size>60_000_000)return json(res,404,{error:"Artifact unavailable"});
     res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Disposition":'attachment; filename="'+name+'"',"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});return res.end(await readFile(path));
    }
    return json(res,405,{error:"Method not allowed"});
   }
   // Existing analyzer and editor stay unchanged behind the same origin.
   const headers={...req.headers,host:"127.0.0.1:"+upstreamPort};
   if(headers.authorization==="Bearer "+token)delete headers.authorization;
   const upstream=httpRequest({hostname:"127.0.0.1",port:upstreamPort,path:req.url,method:req.method,headers},up=>{res.writeHead(up.statusCode??502,up.headers);up.pipe(res);});
   upstream.on("error",()=>{if(!res.headersSent)json(res,502,{error:"Analyzer unavailable"});else res.destroy();});req.pipe(upstream);
  }catch(e){if(res.headersSent){res.destroy();return;}const status=e.code==="ENOENT"?404:400;json(res,status,{error:status===404?"Not found":"Request rejected; verify project, snapshot, HTML or job state"});}
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const port=Number(process.env.PORT??3000),upstreamPort=Number(process.env.BAR_ANALYZER_PORT??3002);
 if(!Number.isInteger(port)||!Number.isInteger(upstreamPort)||port<1||upstreamPort<1||port===upstreamPort)throw Error("Valid distinct ports required");
 createJobGateway({root:process.env.BAR_JOBS_ROOT,token:process.env.BAR_JOBS_TOKEN,upstreamPort}).listen(port,"127.0.0.1",()=>console.log("BAR local gateway: http://localhost:"+port+"/jobs"));
}
