#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
case "$(node -v)" in
  v22.23.5|v24.13.0) ;;
  *) printf '%s\n' 'Use Node 22.23.5 (recommended) or 24.13.0; no dependency changes were made.' >&2; exit 2 ;;
esac
mode="${1:-all}"
case "$mode" in all|--build|--serve) ;; *) echo "Usage: bash scripts/bar-start-linux.sh [--build|--serve]" >&2; exit 2;; esac
printf '%s\n' '6f715bb5f60eda863c730ca1ae1fca0659491858c70a75696dd073e276fd83b2  package-lock.json' 'd408c6cf085cce6058e4b131b80d11302477a0f54a352a0e9665cd6d9ce31cab  package.json' | sha256sum -c -
if [[ ! -e .env.production.local ]]; then
  (umask 077; cp -n env.example .env.production.local)
fi
if [[ "$mode" == all ]]; then npm ci; fi
if [[ "$mode" != --serve ]]; then npm run build; fi
if [[ "$mode" != --build ]]; then
  test -f dist/server/index.js
  exec npm start
fi
