import assert from "node:assert/strict";
import test from "node:test";
import { searchWithBudget } from "../scripts/bar-search.mjs";

// Synthetic credentials are used only by this isolated test process.
process.env.XMLRIVER_USER = "synthetic-user";
process.env.XMLRIVER_KEY = "synthetic-key";
const input = { query: "аренда автомобилей", engine: "yandex", region: "213", language: "ru", count: 3 };
function mockXml(count) {
  return new Response("<response><results><grouping>" + Array.from({length: count}, (_, index) => "<doc><url>https://example-" + index + ".invalid/car</url><title>Car " + index + "</title></doc>").join("") + "</grouping></results></response>", { headers: { "content-type": "application/xml" } });
}
test("headless search uses an explicit request budget and returns reusable competitor list", async () => {
  let requests = 0;
  const result = await searchWithBudget(input, 1, async (resource, options) => {
    requests++;
    const url = new URL(resource);
    assert.equal(url.origin, "https://xmlriver.com");
    assert.equal(url.searchParams.get("lr"), "213");
    assert.equal(options.redirect, "manual");
    return mockXml(3);
  });
  assert.equal(requests, 1);
  assert.equal(result.complete, true);
  assert.equal(result.actualAttempts, 1);
  assert.equal(result.competitors.length, 3);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-key|synthetic-user/);
});
test("headless search cannot exceed its explicit paid request budget", async () => {
  let requests = 0;
  const result = await searchWithBudget({...input, count: 12}, 1, async () => {
    requests++;
    return mockXml(10);
  });
  assert.equal(requests, 1);
  assert.equal(result.actualAttempts, 1);
  assert.equal(result.complete, false);
  assert.equal(result.competitors.length, 10);
});
test("headless search rejects missing budget, snapshot or embedded credentials before fetch", async () => {
  const never = async () => { assert.fail("must not fetch"); };
  await assert.rejects(() => searchWithBudget(input, undefined, never), /budget/);
  await assert.rejects(() => searchWithBudget({...input, snapshot: {}}, 1, never), /snapshot/);
  await assert.rejects(() => searchWithBudget({...input, credentials: {}}, 1, never), /credentials/);
});
