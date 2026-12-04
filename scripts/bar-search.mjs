import { open, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

function searchInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Expected search JSON");
  if ("credentials" in input || "snapshot" in input) throw new Error("Use runtime credentials and do not search from a snapshot");
  const { query, engine, region, device, count, ownUrl, language } = input;
  if (typeof query !== "string" || query.trim().length < 2 || query.length > 300) throw new Error("Invalid search query");
  if (!["yandex", "google"].includes(engine)) throw new Error("Choose yandex or google");
  if (!Number.isSafeInteger(count) || count < 1 || count > 50) throw new Error("Competitor count must be between 1 and 50");
  if (device !== undefined && !["desktop", "mobile", "tablet"].includes(device)) throw new Error("Invalid device");
  for (const value of [region, ownUrl, language]) if (value !== undefined && typeof value !== "string") throw new Error("Invalid search field");
  return { query, engine, region, device, count, ownUrl, language };
}

export async function searchWithBudget(input, maxRequests, fetchImpl = globalThis.fetch) {
  const payload = searchInput(input);
  if (!Number.isSafeInteger(maxRequests) || maxRequests < 1 || maxRequests > 5) throw new Error("Explicit XMLRiver budget must be between 1 and 5");
  const originalFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async (resource, options) => {
    const url = resource instanceof URL ? resource : new URL(typeof resource === "string" ? resource : resource.url);
    if (url.origin !== "https://xmlriver.com" || !["/search_yandex/xml", "/search/xml"].includes(url.pathname)) {
      throw new Error("Non-XMLRiver request blocked in search mode");
    }
    if (attempts >= maxRequests) throw new Error("Authorized XMLRiver request budget exhausted");
    attempts++;
    return fetchImpl(resource, { ...options, redirect: "manual" });
  };
  try {
    const worker = (await import("../dist/server/index.js")).default;
    const response = await worker.fetch(new Request("http://localhost/api/search-competitors", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, {
      waitUntil() {}, passThroughOnException() {},
    });
    const result = await response.json();
    return {
      format: "bar-search-v1", authorizedRequests: maxRequests, actualAttempts: attempts,
      httpStatus: response.status, complete: response.ok && !result.partial,
      input: payload, competitors: response.ok ? result.competitors : [],
      pagesFetched: response.ok ? result.pagesFetched : 0,
      stopReason: response.ok ? result.stopReason : "search_failed",
    };
  } finally { globalThis.fetch = originalFetch; }
}

async function main() {
  const [inputPath, outputPath, flag, budget, ...rest] = process.argv.slice(2);
  if (!inputPath || !outputPath || flag !== "--authorize-xmlriver-requests" || !/^[1-5]$/.test(budget ?? "") || rest.length) {
    throw new Error("Usage: node scripts/bar-search.mjs input.json search-result.json --authorize-xmlriver-requests 1");
  }
  const input = searchInput(JSON.parse((await readFile(inputPath, "utf8")).replace(/^\uFEFF/u, "")));
  // Reserve a new output file before any paid request. Never overwrite a saved search.
  const file = await open(outputPath, "wx");
  try {
    const result = await searchWithBudget(input, Number(budget));
    await file.writeFile(JSON.stringify(result, null, 2), "utf8");
    console.log("XMLRiver attempts: " + result.actualAttempts + "/" + result.authorizedRequests);
    if (!result.complete) process.exitCode = 2;
  } finally { await file.close(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); } catch { console.error("Search failed. Check input, explicit budget, runtime configuration and output path. Do not rerun automatically."); process.exitCode = 1; }
}
