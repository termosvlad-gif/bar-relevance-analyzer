# Main operating mode: Codex + BAR Headless (Linux)

Windows is a backup only. No Timeweb, browser server, Firecrawl, or automatic WordPress publication.

## Preparation

Use the Linux workspace with Node 22.23.5. The exact audited v3 package.json and package-lock.json are now pinned in this branch (commit 6664007). The SHA-256 values are verified by .github/workflows/bar-codex-linux.yml. No temporary artifact is required. Run npm ci, npm run typecheck, npm run lint, npm run build, and the new fixture test. Do not call real search from CI.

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

Synthetic integration tests are not evidence of live XMLRiver, actual Codex authentication or production-page readiness. The audited lock is pinned; a successful real end-to-end run and final regression checks are still required before release.

## Dot / managed cloud with no direct DNS

Do not weaken the direct network security controls or work around environment restrictions. Use the platform's supported public HTTPS/file acquisition mechanism, if allowed, and review actual complete UTF-8 HTML documents before import. Save them privately, not in GitHub.

For a free pilot, prepare a manifest in the same private directory as the HTML files:
```json
{"format":"bar-local-html-v1","selection":"manual","queries":["аренда авто в анталии"],"own":{"url":"https://arenda-avto-turciya.ru/city/antalya/","name":"АвтоТурция","file":"own.html"},"competitors":[{"url":"https://competitor-1.example/page","name":"Example 1","file":"competitor-1.html"},{"url":"https://competitor-2.example/page","name":"Example 2","file":"competitor-2.html"},{"url":"https://competitor-3.example/page","name":"Example 3","file":"competitor-3.html"}]}
```
Replace example URLs with actual reviewed commercial pages. Use 3–10 competitors, full documents, UTF-8, no symlinks, no fragments or snippets. URLs are identifiers, never fetched by the importer.

```sh
node --experimental-strip-types scripts/bar-import-html.mjs /private/manifest.json /private/new-output
```

Check provenance.json, baseline/snapshot.json, baseline/summary.json, baseline/bar-brief.md and html-archive. Keep provenance.json with all subsequent reports. Manual corpus does not establish actual Yandex ranks; legacy report engine may default to yandex, while region is explicitly marked as manual. Do not claim a validated SERP baseline or authorize publication from this pilot. No XMLRiver/Firecrawl requests or model API calls are made by import. Only after a free real-page pilot and safe credential mechanism are verified, review separately whether a genuine XMLRiver analysis is feasible.

## Fixed feasibility acceptance (editorial, separate from BAR)

Before editing, classify all original requirements, check joint feasibility and freeze an explicitly approved conflict plan. Keep the original verification JSON and the plan privately with hashes. A numeric certificate must prove an actual incompatibility, with disjoint rows; same-side bigrams must have distinct immediate neighbors. Zone sum certificates require a demonstrated nonoverlapping template partition. Anchor locks require actual href/destination and zone evidence, not merely low scores. Exact target keywords must not be excluded. Choose one relaxation per independent conflict using commercial priority and readability, not current fulfillment. Preserve original classification and original BAR verification including regressions.

Run standard bar-verify.mjs with the ORIGINAL baseline and original editorial exclusions for every draft, then:
```sh
node scripts/bar-feasibility-gate.mjs reference-verification.json final-verification.json frozen-plan.json acceptance.json
```
Use format bar-feasibility-plan-v1 with referenceVerificationSha256 (SHA256 of exact reference verification bytes), snapshotId, baselineSha256, corpusSha256, referenceDraftSha256, originalApplicable, originalExcluded, targetPercent=98, exceptions [{id,category:numeric_conflict|anchor_lock,reason}], numericCertificates [{type,ids,exceptionId}]. Cap row must be first, children follow. Supported certificate types TERM_VIA_DISJOINT_ZONES and SAME_SIDE_PARENT_SUM. Reference is the verified pre-adjustment checkpoint, not a new corpus. The gate checks fixed ranges and classifications, numeric certificate arithmetic and disjointness; it does not independently prove HTML geometry, anchor destination or editorial validity. Keep the approved plan unchanged across drafts. Report original and adjusted percentages separately; do not silently waive regressions or new requirements. Keep TF-IDF and coverage 95–100%, density 90–100%. Restore feasible regressions and document any proven impossible regression separately before editing. No automatic publication, no changes to formulas.
