import assert from "node:assert/strict";
import test from "node:test";
import { renderReportHtml } from "../scripts/bar-report-html.mjs";
import { analyzeOffline } from "../scripts/bar-offline.mjs";
const text = "Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги.";
test("printable report preserves metrics, zones and escapes untrusted text", async () => {
  const report = await analyzeOffline({queries:["аренда авто"],language:"ru",ownPage:{name:"<script>alert(1)</script>",text},competitors:[1,2,3].map(i=>({name:"Конкурент "+i,text:text+" Стоимость аренды зависит от срока."}))});
  const html = renderReportHtml(report);
  assert.ok(html.includes(report.snapshot.id));
  assert.match(html,/TF-IDF ключей/);
  assert.match(html,/Взвешенный охват/);
  assert.match(html,/Взвешенная плотность/);
  for(const label of ["Общее","Title","H1","Text","H2–H6","A"]) assert.ok(html.includes("<h2>"+label+" —"));
  assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html,/<script|<iframe|<img|<link\b/);
  assert.match(html,/Content-Security-Policy/);
});
