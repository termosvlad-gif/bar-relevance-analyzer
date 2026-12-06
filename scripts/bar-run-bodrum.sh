#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
case "$(node -v)" in v22.23.5|v24.13.0) ;; *) echo "Use Node 22.23.5 or 24.13.0"; exit 2;; esac
umask 077
export BAR_JOBS_ROOT="$HOME/.bar/jobs"
export BAR_ALLOW_CHATGPT_USAGE=1 BAR_CLASSIFICATION_CALL_LIMIT=5 BAR_CONTENT_CALL_LIMIT=2
unset OPENAI_API_KEY CODEX_API_KEY CODEX_HOME
if command -v codex >/dev/null 2>&1; then
 export BAR_CODEX_EXECUTABLE="$(command -v codex)"
else
 export BAR_CODEX_EXECUTABLE="$HOME/.bar/codex-cli/node_modules/.bin/codex"
fi
test -x "$BAR_CODEX_EXECUTABLE"
"$BAR_CODEX_EXECUTABLE" login status 2>&1 | grep -qi 'logged in using chatgpt' || { echo 'Codex ChatGPT login required'; exit 2; }
echo '6f715bb5f60eda863c730ca1ae1fca0659491858c70a75696dd073e276fd83b2  package-lock.json' | sha256sum -c -
echo 'd408c6cf085cce6058e4b131b80d11302477a0f54a352a0e9665cd6d9ce31cab  package.json' | sha256sum -c -
if [[ ! -d node_modules || ! -f dist/server/index.js ]]; then npm ci; npm run build; fi
base="$HOME/.bar/imports/bodrum-47626685696"
mkdir -p "$base"
if [[ -n "${1:-}" ]]; then
 prepared="$(realpath "$1")"
else
 prepared="$base/prepared"
 if [[ ! -f "$prepared/provenance.json" ]]; then
  if [[ -e "$prepared" ]]; then echo "Interrupted import: $prepared (not overwritten)"; exit 2; fi
  tmp="$(mktemp -d "$base/download.XXXXXX")"
  trap 'rm -rf -- "$tmp"' EXIT
  gh run download 47626685696 --repo termosvlad-gif/bar-xmlriver-private --name BAR-Bodrum-baseline --dir "$tmp/baseline"
  gh run download 47626685696 --repo termosvlad-gif/bar-xmlriver-private --name XMLRiver-Bodrum-sanitized-result --dir "$tmp/search"
  node --experimental-strip-types scripts/bar-restore-collection.mjs "$tmp/baseline" "$tmp/search/search-result.json" "$prepared"
 fi
fi
exec node --experimental-strip-types scripts/bar-run-restored-job.mjs "$prepared"
