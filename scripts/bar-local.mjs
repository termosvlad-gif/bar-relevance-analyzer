import { readFile, mkdir, mkdtemp } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeOffline, exportOffline } from "./bar-offline.mjs";

const [input, html, ...extra] = process.argv.slice(2);
if (!input || extra.length) throw new Error("Usage: START-BAR.bat snapshot.json [draft.html]");
const payload = JSON.parse((await readFile(input, "utf8")).replace(/^\uFEFF/u, ""));
if (html) payload.ownHtml = await readFile(html, "utf8");
const result = await analyzeOffline(payload);
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "reports");
await mkdir(root, { recursive: true });
const directory = await mkdtemp(join(root, "bar-"));
await exportOffline(result, directory);
console.log("Report saved: " + directory);
console.log("Snapshot: " + result.meta.snapshotId);
