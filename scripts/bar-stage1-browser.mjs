import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createConnection } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
const mode = process.env.BROWSER_MODE;
assert.ok(["dev", "prod"].includes(mode));
const origin = "http://localhost:3000";
const evidence = (name) => join("evidence", mode + "-" + name);
const fixture = join(process.env.RUNNER_TEMP, "bar-fixture", "before", "snapshot.json");
const archive = JSON.parse(await readFile(fixture, "utf8"));
const { chromium } = await import(pathToFileURL(join(process.env.RUNNER_TEMP,"bar-browser","node_modules","playwright-core","index.mjs")).href);
const ready = () => new Promise(resolve => {
  const socket = createConnection({host:"localhost",port:3000});
  socket.setTimeout(1000);
  socket.once("connect",()=>{socket.destroy();resolve(true);});
  socket.once("error",()=>{socket.destroy();resolve(false);});
  socket.once("timeout",()=>{socket.destroy();resolve(false);});
});
let listening = false;
for(let i=0;i<120;i++){if(await ready()){listening=true;break;}await sleep(1000);}
assert.ok(listening, "server did not listen on port 3000");
const browser = await chromium.launch({executablePath:"/usr/bin/google-chrome",headless:true,args:["--no-sandbox"]});
const page = await browser.newPage({acceptDownloads:true});
page.setDefaultTimeout(45000);
const errors=[], requests=[], checkpoints=[];
let forbidden=0;
page.on("pageerror",e=>errors.push(e.message));
page.on("console",m=>{if(m.type()==="error")errors.push(m.text());});
page.on("response",r=>{if(r.status()>=400 && new URL(r.url()).origin===origin)errors.push("HTTP "+r.status()+" "+new URL(r.url()).pathname);});
page.on("request",r=>{const u=new URL(r.url());if(u.origin===origin&&u.pathname.startsWith("/api/"))requests.push(r.method()+" "+u.pathname);});
await page.route("**/api/search-competitors**",async route=>{if(route.request().method()==="GET"){await route.continue();return;}forbidden++;await route.abort();});
async function reportResponse(action){
  const responsePromise = page.waitForResponse(r=>new URL(r.url()).pathname==="/api/analyze-run"&&r.request().method()==="POST");
  await action();
  const response=await responsePromise;
  assert.ok(response.ok(),"analyze-run HTTP "+response.status()+" "+(await response.text()).slice(0,600));
  return response.json();
}
async function download(name, locator, expected){
  const promise=page.waitForEvent("download");
  await locator.click();
  const file=await promise;
  const path=evidence(name);
  await file.saveAs(path);
  assert.match(await readFile(path,"utf8"),expected);
}
try{
  const response=await page.goto(origin+"/analyzer",{waitUntil:"domcontentloaded",timeout:120000});
  assert.ok(response?.ok(),"analyzer HTTP "+response?.status());
  const query=page.getByPlaceholder("Например: seo курсы",{exact:true});
  await query.waitFor({state:"visible"});
  await page.getByText("Не подключён — введите ID и ключ ниже",{exact:true}).waitFor();
  await page.waitForLoadState("networkidle");
  await query.fill("аренда автомобилей");
  await page.getByPlaceholder("https://example.com/page",{exact:true}).first().fill("https://example.com/test");
  await page.getByText("Ключи для анализа",{exact:true}).locator("..").locator("textarea").fill("аренда автомобилей\nпрокат машин");
  await page.getByTestId("workspace-status").getByText("Рабочее состояние сохранено в этом браузере",{exact:true}).waitFor();
  await page.waitForFunction(async () => {
    const db = await new Promise((resolve,reject)=>{const r=indexedDB.open("bar-analyzer-workspace-v1",1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const stored = await new Promise(resolve=>{const r=db.transaction("state").objectStore("state").get("current");r.onsuccess=()=>resolve(r.result);});
    db.close(); return stored?.serpQuery==="аренда автомобилей" && stored?.ownPage?.url==="https://example.com/test" && stored?.analysisKeys==="аренда автомобилей\nпрокат машин";
  });
  await page.reload({waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.querySelector('input[placeholder="Например: seo курсы"]')?.value==="аренда автомобилей");
  assert.equal(await page.getByPlaceholder("https://example.com/page",{exact:true}).first().inputValue(),"https://example.com/test");
  checkpoints.push("form persisted after reload");
  checkpoints.push("form");
  await page.screenshot({path:evidence("form.png"),fullPage:true});
  const first=await reportResponse(()=>page.locator('input[type=file][accept*="json"]').setInputFiles(fixture));
  assert.equal(first.snapshot.id,archive.snapshot.id);
  assert.deepEqual(first.snapshot.competitors,archive.snapshot.competitors);
  assert.deepEqual(first.meta.queries,archive.queries);
  await page.getByRole("heading",{name:"ТЗ для страницы",exact:true}).waitFor();
  checkpoints.push("snapshot import");
  const text="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги. Стоимость зависит от периода, категории автомобиля и условий договора.";
  const html="<html lang='ru'><head><title>Аренда автомобилей</title></head><body><h1>Прокат машин</h1><h2>Условия аренды</h2><p>"+text+" "+text+"</p><a href='https://never-fetch.invalid'>Выбрать автомобиль</a></body></html>";
  await page.getByPlaceholder("Вставьте полный HTML документа",{exact:true}).fill(html);
  const after=await reportResponse(()=>page.getByRole("button",{name:"Проверить HTML без XMLRiver",exact:true}).click());
  assert.equal(after.snapshot.id,first.snapshot.id);
  assert.deepEqual(after.snapshot.competitors,first.snapshot.competitors);
  assert.notEqual(after.summary.ownWords,first.summary.ownWords);
  checkpoints.push("HTML replay");
  await download("brief.md",page.getByRole("button",{name:"Скачать ТЗ (MD)",exact:true}),/ТЗ для страницы/);
  await download("terms.csv",page.getByRole("button",{name:"Скачать CSV",exact:true}).first(),/Лемма/);
  await page.screenshot({path:evidence("report.png"),fullPage:true});
  checkpoints.push("MD and CSV exports");
  await page.waitForFunction(async () => {
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open("bar-analyzer-workspace-v1",1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const saved=await new Promise(resolve=>{const r=db.transaction("state").objectStore("state").get("current");r.onsuccess=()=>resolve(r.result);});
    db.close(); return saved?.draftHtml?.includes("never-fetch.invalid") && saved?.previousSummary && !("xmlKey" in saved) && !("xmlUser" in saved);
  });
  await page.reload({waitUntil:"domcontentloaded"});
  await page.getByRole("heading",{name:"ТЗ для страницы",exact:true}).waitFor();
  assert.equal(await page.getByPlaceholder("Вставьте полный HTML документа",{exact:true}).inputValue(),html);
  await page.getByText("До / после (последняя проверка)",{exact:true}).waitFor();
  await page.getByText("История анализов",{exact:true}).waitFor();
  const choices=page.getByText("История анализов",{exact:true}).locator("..").locator("select");
  assert.ok(await choices.locator("option").count()>=3);
  checkpoints.push("report draft comparison and history persisted");
  await choices.selectOption({index:2});
  await page.getByRole("button",{name:"Восстановить из истории",exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('textarea[placeholder="Вставьте полный HTML документа"]')?.value==="");
  checkpoints.push("history replay without search");
  const editor=await page.goto(origin+"/editor",{waitUntil:"domcontentloaded",timeout:120000});
  assert.ok(editor?.ok(),"editor HTTP "+editor?.status());
  await page.getByRole("button",{name:/^Разобрать ТЗ/}).waitFor();
  checkpoints.push("editor");
  await page.screenshot({path:evidence("editor.png"),fullPage:true});
  assert.equal(forbidden,0,"unexpected search attempt");
  assert.equal(errors.filter(e=>/Failed to resolve import|Build Error|TypeError|ReferenceError|HTTP 5\d\d|hydration/i.test(e)).length,0,errors.join("\n"));
  console.log("BROWSER ACCEPTANCE PASSED",mode,checkpoints.join("; "));
}catch(error){
  await page.screenshot({path:evidence("failure.png"),fullPage:true}).catch(()=>{});
  await writeFile(evidence("failure.txt"),String(error.stack||error)+"\n"+(await page.locator("body").innerText({timeout:2000}).catch(()=>"")).slice(0,4000));
  throw error;
}finally{
  await writeFile(evidence("browser.json"),JSON.stringify({mode,checkpoints,errors,requests,forbidden},null,2));
  await browser.close();
}
