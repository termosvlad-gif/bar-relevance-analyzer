// Local in-process worker calls. Retry a framework failure only before any
// outbound fetch attempt, never after a potentially billable request.
export async function callWorker(path, payload, requestCount, load = async () => (await import("../dist/server/index.js")).default) {
  const worker = await load();
  const body = JSON.stringify(payload);
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await worker.fetch(new Request("http://localhost" + path, {
      method: "POST", headers: { "content-type": "application/json" }, body,
    }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, {
      waitUntil() {}, passThroughOnException() {},
    });
    const raw = await response.text();
    let result;
    try { result = JSON.parse(raw); }
    catch {
      if (attempt === 0 && response.status >= 500 && requestCount() === 0) continue;
      throw new Error("Local worker returned non-JSON HTTP " + response.status + "; no further retry");
    }
    return { response, result };
  }
  throw new Error("Local worker failed");
}
