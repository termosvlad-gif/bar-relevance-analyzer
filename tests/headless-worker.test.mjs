import assert from "node:assert/strict";
import test from "node:test";
import { callWorker } from "../scripts/bar-worker.mjs";

test("local worker retries empty framework failure with fresh body only before outbound calls", async () => {
  let calls = 0;
  const load = async () => ({fetch: async request => {
    assert.deepEqual(await request.json(), {query:"synthetic"});
    return ++calls === 1 ? new Response(null,{status:500}) : Response.json({ok:true});
  }});
  const { result } = await callWorker("/api/analyze-run", {query:"synthetic"}, () => 0, load);
  assert.equal(calls,2);
  assert.deepEqual(result,{ok:true});
});
test("local worker never retries after an outbound attempt", async () => {
  let calls = 0;
  const load = async () => ({fetch: async request => {
    await request.json(); calls++; return new Response(null,{status:500});
  }});
  await assert.rejects(() => callWorker("/api/search-competitors",{},()=>calls,load), /no further retry/);
  assert.equal(calls,1);
});
