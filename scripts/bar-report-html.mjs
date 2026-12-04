import { ZONES, countUp, ngramKeyMark, termsForZone, ngramsForZone } from "../lib/report-view.ts";

const esc = value => String(value ?? "").replace(/[&<>"']/gu, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
const pct = value => Number.isFinite(value) ? value.toLocaleString("ru-RU", {maximumFractionDigits: 1}) + "%" : "—";
const table = (headers, rows) => "<table><thead><tr>" + headers.map(x => "<th>" + esc(x) + "</th>").join("") + "</tr></thead><tbody>" + rows.map(row => "<tr>" + row.map(x => "<td>" + esc(x) + "</td>").join("") + "</tr>").join("") + "</tbody></table>";
const metrics = row => [countUp(row.sites), countUp(row.ownCount), countUp(row.medianCount), countUp(row.q25) + "–" + countUp(row.q75), row.importance, row.status];

export function renderReportHtml(result) {
  if (!result?.meta?.snapshotId || !result.summary || !Array.isArray(result.documents) || !Array.isArray(result.terms) || !Array.isArray(result.ngrams)) throw new Error("Expected a complete BAR report.json");
  const { meta, summary } = result;
  const zones = ZONES.map(zone => {
    const terms = termsForZone(result, zone.key), ngrams = ngramsForZone(result, zone.key);
    return "<section><h2>" + esc(zone.label) + " — " + esc(zone.hint) + "</h2><h3>Леммы (" + terms.length + ")</h3>" +
      table(["Лемма","Словоформы","Ключ","Док.","У нас","Ориентир","Q25–Q75","Важность","Действие"], terms.map(row => [row.term,row.forms.join(", "),row.keywordHit ? "Да" : "Нет",...metrics(row)])) +
      "<h3>N-граммы (" + ngrams.length + ")</h3>" +
      table(["Фраза","Варианты","Вложенные","Ключ","Док.","У нас","Ориентир","Q25–Q75","Важность","Действие"], ngrams.map(row => [row.phrase,row.forms.join(", "),(row.nestedChildren ?? []).map(child=>child.phrase).join(", "),ngramKeyMark(row,meta.queries)||"—",...metrics(row)])) + "</section>";
  }).join("");
  return '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;; form-action &apos;none&apos;"><title>БАР — автономный отчёт</title><style>' +
    '@page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#202b37;margin:0;background:white}h1{font-size:25px;color:#123453}h2{font-size:18px;color:#123453;margin-top:25px}h3{font-size:14px}p{line-height:1.5;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;font-size:10px;margin-bottom:14px;table-layout:auto}th,td{border:1px solid #c9d3dc;padding:5px;text-align:left;vertical-align:top;overflow-wrap:anywhere;max-width:190px}th{background:#e8eff6}thead{display:table-header-group}tr{break-inside:avoid}h2,h3{break-after:avoid}.metric{font-size:17px;font-weight:bold}.note{color:#425569}section{break-before:page}@media screen{body{max-width:1200px;margin:24px auto;padding:16px}}</style></head><body>' +
    '<h1>БАР — автономный отчёт</h1><p><b>Запрос:</b> ' + esc(meta.serpQuery) + '<br><b>Ключи:</b> ' + esc(meta.queries.join("; ")) + '<br><b>Корпус:</b> ' + esc(meta.snapshotId) + '<br><b>Дата:</b> ' + esc(meta.analyzedAt) + '<br><b>Язык:</b> ' + esc(meta.languageLabel) + '<br><b>Конкуренты:</b> ' + esc(meta.competitorsAnalyzed) + ' / ' + esc(meta.competitorsRequested) + '</p>' +
    '<p class="metric">TF-IDF ключей: ' + esc(pct(summary.keyTfidfScore)) + ' · Взвешенный охват: ' + esc(pct(summary.weightedCoverage)) + ' · Взвешенная плотность: ' + esc(pct(summary.weightedDensity)) + '</p>' +
    '<p>Слов: ' + esc(summary.ownWords) + ' · Медиана: ' + esc(summary.medianWords) + ' · Рекомендуемый диапазон: ' + esc(summary.recommendedMin) + '–' + esc(summary.recommendedMax) + '</p><p>' + esc(summary.recommendation) + '</p>' +
    '<h2>Сравнение документов</h2>' + table(["Страница","URL","Слов","TF-IDF ключей","Охват","Плотность","Усечено"], result.documents.map(row=>[row.name,row.url,row.words,pct(row.keyTfidfScore),pct(row.weightedCoverage),pct(row.weightedDensity),row.truncated?"Да":"Нет"])) +
    '<h2>Предупреждения</h2>' + (result.warnings?.length ? table(["Страница","Сообщение"],result.warnings.map(row=>[row.name,row.error])) : "<p>Нет предупреждений.</p>") +
    '<h2>Стоп-термы</h2><p>Слова: ' + esc((meta.stopWords??[]).join(", ")) + '<br>Фразы: ' + esc((meta.stopPhrases??[]).join(", ")) + '</p>' +
    '<h2>Методика</h2>' + table(["Показатель","Описание"],Object.entries(result.methodology??{})) +
    '<p class="note">Таблицы используют штатные зональные данные и правила группировки вложенных N-грамм. Графики и облака слов доступны в JSON; этот печатный отчёт не является копией веб-интерфейса.</p>' + zones + '</body></html>';
}
