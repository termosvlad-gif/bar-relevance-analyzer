import { mkdir,readFile,writeFile,rename,rm,stat } from "node:fs/promises";
import { resolve,join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { codexProvider } from "./bar-codex-provider.mjs";
import { initChatSession,getChatSession,submitChatResponse,validateChatResponse } from "./bar-chat-session.mjs";

const json=async path=>JSON.parse((await readFile(path,"utf8")).replace(/^\uFEFF/u,""));
const save=(path,value)=>writeFile(path,JSON.stringify(value,null,2),{encoding:"utf8",flag:"wx"});
const missing=error=>error?.code==="ENOENT";
const exists=async path=>{try{await stat(path);return true;}catch(error){if(missing(error))return false;throw error;}};

// An explicitly chosen local provider is trusted executable code, not a sandbox.
// No provider path or arguments are ever taken from an article or model response.
export function localProvider(script){
  const path=resolve(script);
  return request=>{
    const env={};
    for(const key of ["PATH","Path","SYSTEMROOT","SystemRoot","WINDIR","TEMP","TMP","TMPDIR","HOME","USERPROFILE","APPDATA","LOCALAPPDATA","LANG","LC_ALL"]){
      if(process.env[key]!==undefined)env[key]=process.env[key];
    }
    const input=JSON.stringify(request);
    if(Buffer.byteLength(input,"utf8")>32_000_000)throw new Error("Provider input exceeds limit");
    const child=spawnSync(process.execPath,[path],{input,encoding:"utf8",shell:false,windowsHide:true,env,timeout:180000,maxBuffer:16_000_000});
    if(child.error||child.status!==0)throw new Error("Local editor failed or timed out; no automatic retry");
    try{return JSON.parse(child.stdout);}catch{throw new Error("Editor returned invalid JSON; no automatic retry");}
  };
}

export async function runJob(root,provider){
  if(typeof provider!=="function")throw new Error("Explicit editor provider required");
  const lock=join(root,".job-lock");
  await mkdir(lock);
  try{
    const exchange=join(root,"provider-exchange");
    await mkdir(exchange,{recursive:true});
    for(;;){
      const current=await getChatSession(root);
      if(current.status.done)return {state:current.status.quantitativePlanBlocked?"quantitative-plan-blocked":"completed",...current.status,reportDirectory:current.dir};
      const request=current.request;
      const dir=join(exchange,"request-"+request.requestId);
      const responsePath=join(dir,"response.json");
      if(await exists(dir)){
        if(!await exists(responsePath))return {state:"editor-response-required",taskId:request.taskId,requestId:request.requestId,round:request.round,requestFile:join(dir,"request.json"),responseFile:responsePath,publicationAuthorized:false};
      }else{
        // Reserve before calling the editor. A crash or failure never triggers an
        // automatic duplicate call on resume; operator may supply a response file.
        await mkdir(dir);
        await save(join(dir,"request.json"),request);
        let response;
        try{response=await provider(structuredClone(request));validateChatResponse(request,response);}
        catch(error){
          const code=["CODEX_TIMEOUT","CODEX_PROCESS_FAILED","CODEX_OUTPUT_INVALID"].includes(error?.code)?error.code:"EDITOR_PROVIDER_OR_VALIDATION_FAILED";
          await save(join(dir,"diagnostic.json"),{code,retryAuthorized:false});
          return {state:"editor-response-required",taskId:request.taskId,requestId:request.requestId,round:request.round,requestFile:join(dir,"request.json"),responseFile:responsePath,diagnosticCode:code,publicationAuthorized:false};
        }
        await save(join(dir,"response.tmp.json"),response);
        await rename(join(dir,"response.tmp.json"),responsePath);
      }
      const response=await json(responsePath);
      validateChatResponse(request,response);
      await submitChatResponse(root,response);
    }
  }finally{await rm(lock,{recursive:true,force:true});}
}

async function main(){
  const [mode,root,...args]=process.argv.slice(2);
  if(!root||!["run","resume","status"].includes(mode))throw new Error("Usage: bar-job.mjs run session-dir baseline-report.json source.html policy.json --provider trusted-editor.mjs | resume session-dir --provider trusted-editor.mjs | status session-dir");
  const dir=resolve(root);
  if(mode==="status"&&!args.length){
    const current=await getChatSession(dir);
    console.log(JSON.stringify({status:current.status,reportDirectory:current.dir},null,2));return;
  }
  const providerArgs=mode==="run"?args.slice(3):args;
  let provider;
  if(providerArgs.length===2&&providerArgs[0]==="--provider"){
    if(!await exists(resolve(providerArgs[1])))throw new Error("Editor script not found");
    provider=localProvider(providerArgs[1]);
  }else if(providerArgs.length===5&&providerArgs[0]==="--codex"&&providerArgs[2]==="--allow-chatgpt-usage"&&providerArgs[3]==="--max-editor-calls"){
    provider=codexProvider({executable:providerArgs[1],allowChatgptUsage:true,maxCalls:Number(providerArgs[4])});
    if(!await exists(providerArgs[1]))throw new Error("Codex executable not found");
  }else throw new Error("Choose --provider trusted-editor.mjs or --codex ABSOLUTE_EXECUTABLE --allow-chatgpt-usage --max-editor-calls 1");
  if(mode==="run"){
    const [base,source,policy]=args;
    await initChatSession(dir,await json(base),await readFile(source,"utf8"),await json(policy));
  }
  const result=await runJob(dir,provider);
  console.log(JSON.stringify(result,null,2));
  if(result.state!=="completed")process.exitCode=2;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
