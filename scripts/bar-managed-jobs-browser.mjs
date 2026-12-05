import assert from "node:assert/strict";
import {mkdtemp,rm,readFile,mkdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {spawn} from "node:child_process";
import {setTimeout as sleep} from "node:timers/promises";
import {analyzeOffline} from "./bar-offline.mjs";
import {createJobGateway} from "./bar-job-gateway.mjs";
const {chromium}=await import(pathToFileURL(join(process.env.RUNNER_TEMP,"bar-job-browser","node_modules","playwright-core","index.mjs")).href);
const root=await mkdtemp(join(tmpdir(),"bar-web-jobs-")),token="browser-test-token-".repeat(4);
const target="https://arenda-avto-turciya.ru/city/test/";
const ids=["why","conditions","prices","classes","pickup","documents","booking-steps","routes","useful","seo-text","faq"];
const words="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги.";
const html='<html lang="ru"><head><title>Аренда автомобиля</title></head><body><main class="at-city-master-v5"><h1>Аренда автомобиля</h1><section id="catalog"><lr-whitelabel country="109"></lr-whitelabel></section>'+ids.map(id=>'<section id="'+id+'"><h2>'+id+'</h2><p>'+words+'</p></section>').join("")+'</main></body></html>';
const seed=await analyzeOffline({queries:["аренда автомобиля","прокат машины"],language:"ru",ownPage:{url:target,text:words},competitors:[1,2,3].map(i=>({name:"Test "+i,text:words+" Аренда автомобиля. Прокат машины. Условия договора."}))});
const report=await analyzeOffline({snapshot:seed.snapshot,queries:seed.meta.queries,stopWords:seed.meta.stopWords,stopPhrases:seed.meta.stopPhrases,ownHtml:html});
const upstream=spawn("npm",["start","--","--port","3002"],{env:{...process.env,PORT:"3002",XMLRIVER_USER:"",XMLRIVER_KEY:"",FIRECRAWL_API_KEY:"",OPENAI_API_KEY:""},detached:true,stdio:"ignore"});
const childWorkers=[];
const gateway=createJobGateway({root,token,upstreamPort:3002,launch:dir=>{const c=spawn(process.execPath,["--experimental-strip-types","scripts/bar-managed-job-worker.mjs",dir],{env:{...process.env,BAR_ALLOW_CHATGPT_USAGE:"0"},stdio:"ignore"});childWorkers.push(c);return c;}});
const port=await new Promise(resolve=>gateway.listen(0,"127.0.0.1",()=>resolve(gateway.address().port)));
const origin="http://127.0.0.1:"+port;
const browser=await chromium.launch({executablePath:"/usr/bin/google-chrome",headless:true,args:["--no-sandbox"]});
const page=await browser.newPage({acceptDownloads:true});page.setDefaultTimeout(45000);
let searches=0;
page.on("request",req=>{if(req.method()==="POST"&&new URL(req.url()).pathname==="/api/search-competitors")searches++;});
try{
 let ready=false;for(let i=0;i<100;i++){try{if((await fetch(origin+"/analyzer")).ok){ready=true;break;}}catch{/* startup */}await sleep(500);}
 assert.ok(ready,"Vinext upstream not ready");
 await page.goto(origin+"/analyzer");
 await page.getByTestId("workspace-status").filter({hasText:"Рабочее состояние сохранено в этом браузере"}).waitFor();
 await page.locator('input[type=file][accept*="json"]').setInputFiles({name:"snapshot.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify({format:"bar-corpus-v1",snapshot:report.snapshot,queries:report.meta.queries,stopWords:report.meta.stopWords??[],stopPhrases:report.meta.stopPhrases??[]}))});
 await page.getByRole("heading",{name:"ТЗ для страницы",exact:true}).waitFor();
 await page.getByPlaceholder("Вставьте полный HTML документа",{exact:true}).fill(html);
 await page.getByRole("button",{name:"Проверить HTML без XMLRiver",exact:true}).click();
 await page.getByRole("button",{name:"Передать отчёт и HTML в задания",exact:true}).waitFor();
 // Unsaved draft edits must never silently become the input of a measured job.
 await page.getByPlaceholder("Вставьте полный HTML документа",{exact:true}).fill(html.replace("Аренда автомобиля","UNMEASURED DRAFT"));
 await page.getByRole("button",{name:"Передать отчёт и HTML в задания",exact:true}).click();
 await page.waitForURL("**/jobs");await page.getByText("HTML последнего замера восстановлен — файл не нужен.",{exact:true}).waitFor();
 await page.locator("#token").fill(token);await page.locator("#connect").click();await page.getByText("Доступ открыт",{exact:true}).waitFor();
 await page.getByText(target+" · "+report.meta.queries.join(" | "),{exact:true}).waitFor();
 await page.locator("#start").click();
 await page.getByText("AI_PROVIDER_NOT_CONFIGURED",{exact:true}).waitFor();
 assert.equal(searches,0);
 const storedJobs=await(await fetch(origin+"/api/jobs",{headers:{Authorization:"Bearer "+token}})).json();
 assert.equal(storedJobs.jobs.length,1);const stored=JSON.parse(await readFile(join(root,storedJobs.jobs[0].id,"input.json"),"utf8"));assert.equal(stored.sourceHtml,html);
 await page.reload();await page.getByText("AI_PROVIDER_NOT_CONFIGURED",{exact:true}).waitFor();
 const a=page.getByRole("button",{name:"snapshot.json",exact:true});
 const d=page.waitForEvent("download");await a.click();const download=await d;const archive=JSON.parse(await readFile(await download.path(),"utf8"));assert.equal(archive.snapshot.id,report.snapshot.id);
 await mkdir("evidence",{recursive:true});await page.screenshot({path:"evidence/jobs-browser.png",fullPage:true});
 await page.getByRole("link",{name:"Анализатор",exact:true}).click();await page.getByPlaceholder("Например: seo курсы",{exact:true}).waitFor();await page.screenshot({path:"evidence/jobs-analyzer.png",fullPage:true});
 console.log("UNIFIED JOB BROWSER PASSED: analyzer to jobs, measured HTML not edited draft, no second upload, persistent history, saved artifact, zero search, explicit AI blocker");
}catch(e){await mkdir("evidence",{recursive:true});await page.screenshot({path:"evidence/jobs-failure.png",fullPage:true}).catch(()=>{});throw e;}
finally{await browser.close();await new Promise(resolve=>gateway.close(resolve));try{process.kill(-upstream.pid,"SIGTERM");}catch{/* exited */}for(const c of childWorkers)if(c.exitCode===null)c.kill();await rm(root,{recursive:true,force:true});}
