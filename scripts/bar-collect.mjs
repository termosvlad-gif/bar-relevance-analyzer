import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { callWorker } from "./bar-worker.mjs";
import { createHtmlCapture,exportHtmlArchive } from "./bar-html-archive.mjs";
import { isIP } from "node:net";
import { directPublicFetch } from "./bar-public-http.mjs";
import { stopTermPresetFor } from "../lib/default-stop-terms.ts";
import { exportOffline } from "./bar-offline.mjs";
import { exportNewCorpus } from "./bar-new-corpus.mjs";
import { publicationProfile } from "./bar-publication.mjs";

function allowedPage(raw) {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase().replace(/\.$/u, "");
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password ||
      (url.port && !["80", "443"].includes(url.port)) || isIP(host.replace(/^\[|\]$/gu, "")) ||
      !host.includes(".") || host.endsWith(".local") || host.endsWith(".localhost") ||
      ["xmlriver.com", "firecrawl.dev", "openai.com"].some(domain => host === domain || host.endsWith("." + domain))) {
    throw new Error("Only public website URLs are permitted in direct collection");
  }
  return url;
}

function prepare(search, config) {
  if (search?.format !== "bar-search-v1" || !search.complete || !Array.isArray(search.competitors) ||
      !search.competitors.length || search.competitors.length > 50 ||
      search.competitors.length !== search.input?.count) throw new Error("A complete saved search is required");
  if (!config || typeof config !== "object" || Array.isArray(config) ||
      "snapshot" in config || "ownHtml" in config || "credentials" in config) throw new Error("Invalid initial collection config");
  if (!Array.isArray(config.queries) || !config.queries.length || config.queries.length > 20 ||
      config.queries.some(query => typeof query !== "string" || !query.trim() || query.length > 160)) throw new Error("Supply 1–20 valid queries");
  if (typeof search.input.query !== "string" || !["google","yandex"].includes(search.input.engine)) throw new Error("Invalid search metadata");
  const language = config.language ?? search.input.language ?? "ru";
  if (typeof language !== "string") throw new Error("Invalid language");
  if (config.mode === "publication") publicationProfile(config.platform);
  const newPage = config.mode === "new-page" || config.mode === "publication";
  if (newPage && config.ownPage !== undefined) throw new Error("New page mode does not accept an existing own page");
  const own = newPage ? {text: "", url: ""} : config.ownPage;
  if (!own || typeof own !== "object" || (typeof own.text !== "string" && typeof own.url !== "string")) throw new Error("Supply own URL or own text");
  const ownPage = { name: typeof own.name === "string" ? own.name : "Наша страница" };
  if (typeof own.text === "string" && own.text.trim()) ownPage.text = own.text;
  if (typeof own.url === "string" && own.url.trim()) ownPage.url = allowedPage(own.url).href;
  if (!newPage && !ownPage.text && !ownPage.url) throw new Error("Supply own URL or own text");
  if (search.input.ownUrl && ownPage.url && allowedPage(search.input.ownUrl).hostname.replace(/^www\./u, "") !== allowedPage(ownPage.url).hostname.replace(/^www\./u, "")) throw new Error("Own page domain differs from the saved search");
  const seen = new Set();
  const competitors = search.competitors.map(row => {
    const url = allowedPage(row.url);
    url.hash = "";
    if (seen.has(url.href)) throw new Error("Duplicate competitor URL");
    seen.add(url.href);
    if (!Number.isSafeInteger(row.position) || row.position < 1) throw new Error("Invalid competitor position");
    return { url: url.href, position: row.position, name: typeof row.name === "string" ? row.name : url.hostname };
  });
  const preset = stopTermPresetFor(language);
  const stopWords = config.stopWords ?? preset.words;
  const stopPhrases = config.stopPhrases ?? preset.phrases;
  for (const entries of [stopWords, stopPhrases]) {
    if (!(typeof entries === "string" || (Array.isArray(entries) && entries.every(x => typeof x === "string")))) throw new Error("Invalid stop terms");
  }
  const payload = { queries: config.queries, serpQuery: search.input.query, language, ...(newPage ? {newPage:true} : {ownPage}), competitors,
    stopWords, stopPhrases, search: { engine: search.input.engine, region: search.input.region, device: search.input.device, found: competitors.length } };
  return payload;
}

export async function collectSavedSearch(search, config, fetchImpl = directPublicFetch) {
  const payload = prepare(search, config);
  const origins = new Set([...payload.competitors, payload.ownPage].filter(row => row?.url && !row.text).map(row => allowedPage(row.url).origin));
  const budget = 4 * (payload.competitors.length + (payload.newPage || payload.ownPage?.text ? 0 : 1));
  let directAttempts = 0, blockedAttempts = 0;
  const capture = createHtmlCapture();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (resource, options = {}) => {
    let url;
    try { url = allowedPage(resource instanceof URL ? resource.href : typeof resource === "string" ? resource : resource.url); }
    catch { blockedAttempts++; throw new Error("External service or invalid URL blocked"); }
    if (!origins.has(url.origin) || (options.method ?? "GET").toUpperCase() !== "GET" ||
        options.redirect !== "manual" || directAttempts >= budget) {
      blockedAttempts++;
      throw new Error("Request outside the direct collection allowlist or budget");
    }
    directAttempts++;
    return capture.wrap(url.href, await fetchImpl(resource, { ...options, redirect: "manual" }));
  };
  try {
    const { response, result } = await callWorker("/api/analyze-run", payload, () => directAttempts + blockedAttempts);
    if (!response.ok) throw new Error("Collection failed; saved search remains available");
    const complete = result.meta.competitorsAnalyzed === payload.competitors.length &&
      !result.snapshot.competitors.some(row => row.truncated) && !result.snapshot.own.truncated;
    return { result, htmlArchive: capture.records, collection: { format: "bar-collection-v1", complete, expected: payload.competitors.length,
      analyzed: result.meta.competitorsAnalyzed, directAttempts, blockedAttempts, snapshotId: result.snapshot.id } };
  } finally { globalThis.fetch = originalFetch; }
}

async function main() {
  const [searchPath, configPath, output, flag, ...rest] = process.argv.slice(2);
  if (!searchPath || !configPath || !output || flag !== "--allow-direct-http" || rest.length) {
    throw new Error("Usage: node --experimental-strip-types scripts/bar-collect.mjs search-result.json config.json new-output-dir --allow-direct-http");
  }
  const json = async path => JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/u, ""));
  const search = await json(searchPath), config = await json(configPath);
  prepare(search, config);
  await mkdir(output); // New directory only: never overwrite existing reports.
  const { result, collection, htmlArchive } = await collectSavedSearch(search, config);
  await exportHtmlArchive(result, htmlArchive, join(output,"html-archive"));
  if (config.mode === "new-page" || config.mode === "publication") await exportNewCorpus(result, output, config.mode === "publication" ? publicationProfile(config.platform) : undefined);
  else await exportOffline(result, output);
  await writeFile(join(output, "collection.json"), JSON.stringify(collection, null, 2), "utf8");
  console.log("Collected " + collection.analyzed + "/" + collection.expected + "; direct requests: " + collection.directAttempts);
  if (!collection.complete) process.exitCode = 2;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); } catch { console.error("Collection failed. Check saved search, config, output and trusted page URLs. No automatic retry."); process.exitCode = 1; }
}
