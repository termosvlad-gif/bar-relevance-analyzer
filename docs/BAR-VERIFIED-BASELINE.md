# BAR Headless — verified Linux baseline, 2026-12-04

Frozen source baseline: [ada895871617738fa52177a2bc7ec8613c5edb5d](https://github.com/termosvlad-gif/bar-relevance-analyzer/commit/ada895871617738fa52177a2bc7ec8613c5edb5d).
Backup reference: bar-headless-linux-verified-baseline. Do not advance this reference during routine development.

Evidence:
- [Linux CI](https://github.com/termosvlad-gif/bar-relevance-analyzer/actions/runs/47407343771): successful; four integration tests and 116 existing JS tests passed; both audit totals zero; pinned dependency checks, static checks, build and offline synthetic smoke passed.
- [Standard CI](https://github.com/termosvlad-gif/bar-relevance-analyzer/actions/runs/47407343768): successful.
- Operator-reported real pilot in Dot managed Linux confirmed installation, complete HTML import, snapshot preservation, offline SEO edits and repeat analysis on a manually selected corpus. All three target metrics were achieved in the pilot, but original/adjusted recommendation compliance and regression gates were not satisfied. The pilot is closed, NOT accepted for publication.

Operating policy:
- Primary environment: Dot managed Linux; Windows is backup only. Do not depend on Timeweb or Firecrawl.
- Preserve the pinned source baseline and original BAR formulas. Keep actual corpora, reports, HTML and credentials private, outside GitHub.
- Keep TF-IDF and coverage 95–100%, density 90–100%, and adjusted applicable recommendation compliance >=98% as acceptance targets. Record original and adjusted compliance independently, pre-approve proven exceptions and report regressions. Do not waive failed criteria or claim automatic publication readiness.
- Next milestone: safely obtain an actual search result via XMLRiver once explicitly authorized; validate permitted HTTPS transport and secure runtime secret delivery first. The direct DNS/IP collector previously failed in the managed environment; do not relax SSRF protections or mislabel manual selection as verified search results. Confirm a safe full-HTML acquisition path and genuine SERP provenance before spending a paid request.
- No paid request, automatic publication, or production-site change is authorized by this checkpoint.

See [Linux guide](BAR-CODEX-LINUX.md). This checkpoint freezes working analysis infrastructure, not a fully accepted production release or a proven general-purpose optimizer.
