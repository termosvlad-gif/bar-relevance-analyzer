# BAR: Stage 1 browser recovery

Baseline: 99dacb617bbe28ef1872452d7147bf7adb90d05c. Separate recovery branch; analytics and locked dependency versions unchanged. Node 22.23.5 preferred, 24.13.0 also tested for installation/build.

Run: `bash scripts/bar-start-linux.sh`. It checks the dependency hashes, installs from lockfile, builds and starts the production server. It preserves an existing .env.production.local. Open /analyzer at port 3000; keep Codespaces forwarded port private. Do not enter credentials into source code or logs. No paid search is needed for the offline smoke test.

Evidence: run 47497968933 identified an undersized synthetic HTML and a TCP probe mismatch. Run 47498253987 Node 22 artifact proves form, snapshot import, HTML replay, and Markdown/CSV export in production without browser errors or paid searches. Editor route rendered; exact button selector missed its arrow. Dev route rendered, but the file-import action did not reach the API. This is not proof that the original Codespaces shim failure is fixed. Current browser gate separates production and dev evidence. No claim of a verified user Codespace until actual access is confirmed.

VC/agent code remains in stage3-russia and agent-on-working-baseline; these branches are not merged. Production acceptance uses synthetic offline corpus only.
