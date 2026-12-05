#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
case "$(node -v)" in v22.23.5|v24.13.0) ;; *) echo "Use Node 22.23.5 or 24.13.0"; exit 2;; esac
umask 077
mkdir -p "$HOME/.bar"
if command -v codex >/dev/null 2>&1; then
  exe="$(command -v codex)"
else
  npm install --prefix "$HOME/.bar/codex-cli" --no-save --no-package-lock --no-audit --no-fund @openai/codex@latest
  exe="$HOME/.bar/codex-cli/node_modules/.bin/codex"
fi
test -x "$exe"
# Do not use API-key credentials, even if the caller has them in the shell.
unset OPENAI_API_KEY CODEX_API_KEY CODEX_HOME
if ! "$exe" login status 2>&1 | grep -qi "logged in using chatgpt"; then
  "$exe" login --device-auth
fi
"$exe" login status 2>&1 | grep -qi "logged in using chatgpt"
export BAR_CODEX_EXECUTABLE="$exe" BAR_ALLOW_CHATGPT_USAGE=1 BAR_CLASSIFICATION_CALL_LIMIT=5 BAR_CONTENT_CALL_LIMIT=2
# Exactly one real structured inference via the existing production provider.
node --experimental-strip-types --input-type=module <<'JS'
import {randomUUID} from "node:crypto";
import {codexStructuredProvider} from "./scripts/bar-codex-provider.mjs";
const nonce=randomUUID();
const call=codexStructuredProvider({executable:process.env.BAR_CODEX_EXECUTABLE,allowChatgptUsage:true,maxCalls:1});
try {
 const result=await call({nonce,question:"19+23"},{type:"object",additionalProperties:false,required:["nonce","answer"],properties:{nonce:{type:"string"},answer:{type:"integer"}}},"Return the nonce exactly and solve the arithmetic. No tools.");
 if(result?.nonce!==nonce||result?.answer!==42) throw Error("Incorrect structured reply");
 console.log("BAR AI PROBE PASSED — real ChatGPT/Codex response validated.");
} catch(error) {console.error("BAR AI PROBE FAILED: "+error.message);process.exitCode=2;}
JS
# No search, page edits or publication during setup. Start the unified gateway.
export PORT=3000 BAR_ANALYZER_PORT=3002
exec bash scripts/bar-start-unified-linux.sh
