#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
case "$(node -v)" in v22.23.5|v24.13.0) ;; *) echo "Use Node 22.23.5 or 24.13.0"; exit 2;; esac
id="${1:-}"
[[ "$id" =~ ^[a-f0-9]{32}$ ]] || { echo 'Job ID required'; exit 2; }
d="$HOME/.bar/jobs/$id"
node --input-type=module - "$d" <<'JS'
import {readFile,writeFile,rename,mkdir,readdir,stat} from "node:fs/promises";
import {join,basename} from "node:path";
const d=process.argv[2],read=async p=>JSON.parse(await readFile(p,"utf8"));
const has=async p=>{try{await stat(p);return true}catch(e){if(e.code==="ENOENT")return false;throw e}};
const state=await read(join(d,"state.json"));
if(state.status!=="blocked"||!String(state.reason??"").startsWith("editor-stop:"))throw Error("Expected the current editor-stop checkpoint");
const usage=await read(join(d,"model-usage.json"));
if(usage.editor!==1||usage.editor>=2)throw Error("Expected exactly one of two editor calls to have been used");
for(const p of [join(d,"worker.lock"),join(d,"pipeline",".pipeline-lock"),join(d,"pipeline","classification",".classification-lock"),join(d,"pipeline","session",".job-lock"),join(d,"pipeline","session",".submit-lock")]){
 if(await has(p))throw Error("Active lock exists: "+p);
}
const sessionDir=join(d,"pipeline","session"),session=await read(join(sessionDir,"session.json"));
if(session.policy?.bestEffort!==true||!String(session.stopReason??"").startsWith("editor-stop:")||(session.retryAttempt??0)!==0)throw Error("Session is not an eligible best-effort stop checkpoint");
const exchange=join(sessionDir,"provider-exchange"),entries=await readdir(exchange,{withFileTypes:true});
const stopped=[];
for(const entry of entries.filter(x=>x.isDirectory()&&x.name.startsWith("request-"))){
 const dir=join(exchange,entry.name);
 if(await has(join(dir,"response.json"))){const response=await read(join(dir,"response.json"));if(response.action==="stop")stopped.push(dir);}
}
if(stopped.length!==1)throw Error("Expected exactly one saved stop response; found "+stopped.length);
const roundDir=join(sessionDir,"round-01");
if(!(await has(roundDir)))throw Error("Expected the first stopped round checkpoint");
const archive=join(sessionDir,"archived-stop-attempt-0");
if(await has(archive))throw Error("Stop checkpoint already archived; refusing duplicate retry");
await mkdir(archive,{mode:0o700});
await rename(stopped[0],join(archive,basename(stopped[0])));
await rename(roundDir,join(archive,"round-01"));
session.stopReason=null;session.retryAttempt=1;
const tmp=join(sessionDir,"session.retry.tmp");
await writeFile(tmp,JSON.stringify(session,null,2),{flag:"wx",mode:0o600});
await rename(tmp,join(sessionDir,"session.json"));
JS
unset OPENAI_API_KEY CODEX_API_KEY CODEX_HOME
export BAR_JOBS_ROOT="$HOME/.bar/jobs"
export BAR_ALLOW_CHATGPT_USAGE=1 BAR_CLASSIFICATION_CALL_LIMIT=5 BAR_CONTENT_CALL_LIMIT=2
export BAR_CODEX_EXECUTABLE="$(command -v codex)"
"$BAR_CODEX_EXECUTABLE" login status 2>&1 | grep -qi 'logged in using chatgpt'
umask 077
setsid node --experimental-strip-types scripts/bar-managed-job-worker.mjs "$d" > "$d/resume-best-effort.log" 2>&1 < /dev/null &
echo "Best-effort retry launched. PID: $!"
echo "Previous stop response and round-01 are archived; one remaining editor call will be used."
