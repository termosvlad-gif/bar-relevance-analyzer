import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ZONES, countUp, ngramKeyMark, termsForZone, ngramsForZone, buildPageBrief } from "../lib/report-view.ts";
import { renderReportHtml } from "./bar-report-html.mjs";
import { reportCsv, TERM_CSV_COLUMNS, NGRAM_CSV_COLUMNS } from "../lib/report-csv.ts";

export async function analyzeOffline(payload) {
  if (!payload || typeof payload !== "object") throw new Error("Expected JSON object");
  if (!payload.snapshot && (![payload.ownPage, ...(payload.competitors ?? [])].every(page => typeof page?.text === "string" && page.text.trim()) || !payload.competitors?.length)) {
    throw new Error("Offline mode requires a snapshot or supplied texts for all pages; URL fetching is not supported");
  }
  const originalFetch = globalThis.fetch;
  let blocked = 0;
  globalThis.fetch = async () => { blocked++; throw new Error("Network disabled during offline analysis"); };
  try {
    const worker = (await import("../dist/server/index.js")).default;
    const response = await worker.fetch(new Request("http://localhost/api/analyze-run", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, {
      waitUntil() {}, passThroughOnException() {},
    });
    const result = await response.json();
    if (blocked) throw new Error("Offline analysis attempted a network request");
    if (!response.ok) throw new Error(result.error || "Analysis failed");
    return result;
  } finally { globalThis.fetch = originalFetch; }
}

export async function exportOffline(result, directory) {
  await mkdir(directory, { recursive: true });
  const save = (name, value) => writeFile(join(directory, name), value, "utf8");
  const snapshot = { format: "bar-corpus-v1", snapshot: result.snapshot, queries: result.meta.queries, stopWords: result.meta.stopWords ?? [], stopPhrases: result.meta.stopPhrases ?? [] };
  await save("snapshot.json", JSON.stringify(snapshot));
  await save("report.json", JSON.stringify(result));
  await save("summary.json", JSON.stringify({ snapshotId: result.meta.snapshotId, competitors: result.meta.competitorsAnalyzed, summary: result.summary }, null, 2));
  await save("bar-brief.md", buildPageBrief(result));
  await save("report.html", renderReportHtml(result));
  for (const zone of ZONES) {
    const suffix = zone.key === "all" ? "" : "-" + zone.key;
    await save("terms" + suffix + ".csv", reportCsv(TERM_CSV_COLUMNS, termsForZone(result, zone.key).map(row => ({
      Лемма: row.term, Словоформы: row.forms.join(", "), Зона: zone.label, "Входит в ключ": row.keywordHit ? "Да" : "Нет", Документы: countUp(row.sites), "У нас": countUp(row.ownCount), Ориентир: countUp(row.medianCount), Q25: countUp(row.q25), Q75: countUp(row.q75), Важность: row.importance, Действие: row.status,
    }))));
    await save("ngrams" + suffix + ".csv", reportCsv(NGRAM_CSV_COLUMNS, ngramsForZone(result, zone.key).map(row => ({
      Фраза: row.phrase, Варианты: row.forms.join(", "), "Вложенные фразы": (row.nestedChildren ?? []).map(child => child.phrase).join(", "), Зона: zone.label, "Попадание в ключ": ngramKeyMark(row, result.meta.queries) || "—", Документы: countUp(row.sites), "У нас": countUp(row.ownCount), Ориентир: countUp(row.medianCount), Q25: countUp(row.q25), Q75: countUp(row.q75), Важность: row.importance, Действие: row.status,
    }))));
  }
}

async function main() {
  const [input, output, html] = process.argv.slice(2);
  if (!input || !output) throw new Error("Usage: node --experimental-strip-types scripts/bar-offline.mjs input.json output-dir [draft.html]");
  const payload = JSON.parse((await readFile(input, "utf8")).replace(/^\uFEFF/u, ""));
  if (html) payload.ownHtml = await readFile(html, "utf8");
  const result = await analyzeOffline(payload);
  await exportOffline(result, output);
  console.log("Offline BAR report saved; no external requests.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
