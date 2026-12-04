import assert from "node:assert/strict";
import test from "node:test";
import { collectSavedSearch } from "../scripts/bar-collect.mjs";
import { analyzeOffline } from "../scripts/bar-offline.mjs";

const input = { format: "bar-search-v1", complete: true,
  input: { query: "аренда автомобилей", engine: "yandex", region: "213", count: 3, language: "ru" },
  competitors: [1,2,3].map(position => ({ name: "Конкурент " + position, url: "https://site-" + position + ".test/car", position })) };
const text = "Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги. Стоимость зависит от периода, категории автомобиля и условий договора. Путешественники сравнивают доступные предложения, проверяют размер залога, уточняют условия отмены бронирования и требования к водителям.";
const html = "<html lang='ru'><head><title>Аренда автомобилей</title></head><body><h1>Прокат машин</h1><h2>Условия аренды</h2><p>" + text + "</p><a href='/booking'>Выбрать автомобиль</a></body></html>";
const config = { queries: ["аренда автомобилей", "прокат машин"], ownPage: { url: "https://our-site.test/car" }, language: "ru" };

test("direct collector preserves HTML zones and reuses corpus without network", async () => {
  const calls = [];
  const { result, collection } = await collectSavedSearch(input, config, async (resource, options) => {
    calls.push(new URL(resource).hostname);
    assert.equal(options.redirect, "manual");
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  });
  assert.equal(collection.complete, true);
  assert.equal(collection.directAttempts, 4);
  assert.equal(calls.length, 4);
  assert.equal(result.snapshot.competitors.length, 3);
  assert.ok(result.snapshot.competitors.every(row => row.zones.title.available && row.zones.h1.available && row.zones.headings.available && row.zones.anchors.available));
  const archive = { snapshot: result.snapshot, queries: result.meta.queries, stopWords: result.meta.stopWords, stopPhrases: result.meta.stopPhrases };
  const restored = await analyzeOffline(archive);
  assert.deepEqual(restored.summary, result.summary);
  const revised = await analyzeOffline({ ...archive, ownHtml: html.replace("</p>", " " + text + "</p>") });
  assert.equal(revised.snapshot.id, result.snapshot.id);
  assert.deepEqual(revised.snapshot.competitors, result.snapshot.competitors);
  assert.notEqual(revised.summary.ownWords, result.summary.ownWords);
});
test("failed competitor does not trigger any paid API request even with configured fallback", async () => {
  process.env.FIRECRAWL = "synthetic-key";
  try {
    const { collection } = await collectSavedSearch(input, config, async resource => {
      const url = new URL(resource);
      assert.match(url.hostname, /^(site-\d|our-site)\.test$/);
      return url.hostname === "site-3.test" ? new Response("Denied", {status:403}) : new Response(html, {headers:{"content-type":"text/html"}});
    });
    assert.equal(collection.complete, false);
    assert.equal(collection.analyzed, 2);
    assert.ok(collection.blockedAttempts >= 1);
  } finally { delete process.env.FIRECRAWL; }
});
test("partial search and paid-service URLs are rejected before any request", async () => {
  const never = async () => assert.fail("must not fetch");
  await assert.rejects(() => collectSavedSearch({...input, complete:false}, config, never), /complete saved search/);
  await assert.rejects(() => collectSavedSearch({...input, competitors: [...input.competitors.slice(0,2), {url:"https://api.firecrawl.dev/v2/scrape", position:3}]}, config, never), /public website/);
});
test("redirect outside allowed origin is blocked without following", async () => {
  const { collection } = await collectSavedSearch(input, config, async resource => {
    const url = new URL(resource);
    assert.notEqual(url.hostname, "external.test");
    if (url.hostname === "site-3.test") return new Response(null, {status:302, headers:{location:"https://external.test/page"}});
    return new Response(html, {headers:{"content-type":"text/html"}});
  });
  assert.equal(collection.analyzed, 2);
  assert.equal(collection.complete, false);
  assert.ok(collection.blockedAttempts >= 1);
});
