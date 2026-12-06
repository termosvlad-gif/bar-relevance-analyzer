#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
case "$(node -v)" in v22.23.5|v24.13.0) ;; *) echo "Use Node 22.23.5 or 24.13.0"; exit 2;; esac
umask 077
export BAR_JOBS_ROOT="$HOME/.bar/jobs"
export BAR_ALLOW_CHATGPT_USAGE=1 BAR_CLASSIFICATION_CALL_LIMIT=1 BAR_CONTENT_CALL_LIMIT=2
unset OPENAI_API_KEY CODEX_API_KEY CODEX_HOME
export BAR_CODEX_EXECUTABLE="$(command -v codex)"
"$BAR_CODEX_EXECUTABLE" login status 2>&1 | grep -qi 'logged in using chatgpt' || { echo 'Codex ChatGPT login required'; exit 2; }
test -f dist/server/index.js
exec node --experimental-strip-types scripts/bar-run-direct-from-job.mjs "$@"
