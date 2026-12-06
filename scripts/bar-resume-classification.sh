#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
id="${1:-}"
[[ "$id" =~ ^[a-f0-9]{32}$ ]] || { echo 'Job ID required'; exit 2; }
d="$HOME/.bar/jobs/$id"
node --input-type=module - "$d" <<'JS'
import {readFile,stat} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];
const state=JSON.parse(await readFile(join(dir,"state.json"),"utf8"));
if(state.status!=="blocked"||state.reason!=="classification-editor-response-required")throw Error("Expected blocked classification checkpoint");
await stat(join(dir,"pipeline","ready.json"));
for(const p of ["worker.lock","pipeline/.pipeline-lock","pipeline/classification/.classification-lock"]){
 try{await stat(join(dir,p));throw Error("Existing lock: "+p);}catch(e){if(e.code!=="ENOENT")throw e;}
}
if(state.pid){try{process.kill(state.pid,0);throw Error("Worker still active");}catch(e){if(e.code!=="ESRCH")throw e;}}
JS
unset OPENAI_API_KEY CODEX_API_KEY CODEX_HOME
export BAR_CODEX_EXECUTABLE="$(command -v codex)"
export BAR_ALLOW_CHATGPT_USAGE=1 BAR_CLASSIFICATION_CALL_LIMIT=5 BAR_CONTENT_CALL_LIMIT=2
"$BAR_CODEX_EXECUTABLE" login status 2>&1 | grep -qi 'logged in using chatgpt'
umask 077
setsid node --experimental-strip-types scripts/bar-managed-job-worker.mjs "$d" > "$d/resume-fallback.log" 2>&1 < /dev/null &
echo "BAR resumed. PID: $!"
echo "Original corpus retained, no new XMLRiver search. Missing AI classification will remain unverified."
