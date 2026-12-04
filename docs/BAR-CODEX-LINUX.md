# Main operating mode: Codex + BAR Headless (Linux)

Windows is a backup only. No Timeweb, browser server, Firecrawl, or automatic WordPress publication.

## Preparation

Use the Linux workspace with Node 22.23.5. The approved v3 dependency candidate is the exact package.json and package-lock.json in artifact BAR-dependency-candidate, GitHub Actions run 47342054425. Verify the SHA-256 values in .github/workflows/bar-codex-linux.yml before applying them locally. The existing source branch lock is not the audited candidate lock. The artifact expires; permanent promotion of the verified lock is a separate release prerequisite. Run npm ci, npm run build, and the new fixture test. Do not call real search from CI.

## First analysis

Use an operator-controlled private directory outside the public repository. Provide XMLRIVER_USER and XMLRIVER_KEY through a trusted runtime secret mechanism, never in chat, JSON, commands, source, logs or GitHub commits. Do not transfer the credentials to an editor/model. Use only after separate authorization of the exact request and after checking the previous timed-out search did not consume its authorization.

Example config (local file):
```json
{"ownUrl":"https://arenda-avto-turciya.ru/city/antalya/","query":"аренда авто в анталии","queries":["аренда авто в анталии","прокат авто в анталии","аренда машины в анталии"],"region":"213","count":5}
```

```sh
node --experimental-strip-types scripts/bar-first-run.mjs start /private/new-job /private/input.json --authorize-xmlriver-requests 1
```

The job must be new. Search is reserved before execution and saved before collection. If interrupted before search-result.json, do not launch a new search automatically. If a complete search-result.json exists but collection has not started, use:

```sh
node --experimental-strip-types scripts/bar-first-run.mjs collect-saved /private/new-job
```

This command makes no XMLRiver or Firecrawl calls. If collection already exists, preserve it for diagnostics, no automatic retry. Use collection/status.json; only baseline-ready is calibrated. The original source and corpus are saved in collection/original.html.txt and collection/baseline/snapshot.json, with complete archived competitor HTML in collection/html-archive if available.

## SEO editor and verification

Use the actual competitor HTML for commercial review and the saved baseline for semantic recommendations. Prepare editorial.json from verified facts and exact protected HTML fragments. Run bar-real-page-preflight.mjs with the saved snapshot and original full HTML. Use the existing local file exchange or explicitly authorized Codex adapter (no separate OpenAI API key required in ChatGPT-authenticated mode; actual compatibility must be tested). All subsequent analysis must use the same snapshot. Never publish automatically, never commit actual jobs or corpora. Audit the final HTML, metrics and applicable recommendations; WordPress ZIP packaging is not yet integrated.

## Gates

Synthetic integration tests are not evidence of live XMLRiver, actual Codex authentication or production-page readiness. A successful real end-to-end run and permanent audited lock are required before final release.
