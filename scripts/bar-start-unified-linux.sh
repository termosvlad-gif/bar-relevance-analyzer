#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
case "$(node -v)" in v22.23.5|v24.13.0) ;; *) echo 'Use Node 22.23.5 or 24.13.0'; exit 2;; esac
if [[ ! -v BAR_JOBS_ROOT || -z "$BAR_JOBS_ROOT" ]]; then export BAR_JOBS_ROOT="$HOME/.bar/jobs"; fi
if [[ ! -v BAR_ANALYZER_PORT || -z "$BAR_ANALYZER_PORT" ]]; then export BAR_ANALYZER_PORT=3002; fi
if [[ ! -v PORT || -z "$PORT" ]]; then export PORT=3000; fi
if [[ ! -v BAR_JOBS_TOKEN || -z "$BAR_JOBS_TOKEN" ]]; then
 (umask 077; mkdir -p "$HOME/.bar"; chmod 700 "$HOME/.bar"; if [[ ! -f "$HOME/.bar/jobs-token" ]]; then node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))' > "$HOME/.bar/jobs-token"; fi)
 export BAR_JOBS_TOKEN="$(cat "$HOME/.bar/jobs-token")"
 echo "Private job token stored at $HOME/.bar/jobs-token (do not publish)."
fi
npm ci
bash scripts/bar-start-linux.sh --build
PORT="$BAR_ANALYZER_PORT" npm start -- --port "$BAR_ANALYZER_PORT" &
upstream=$!
trap 'kill "$upstream" 2>/dev/null || true' EXIT
node --experimental-strip-types scripts/bar-job-gateway.mjs
