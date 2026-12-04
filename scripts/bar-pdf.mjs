import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { renderReportHtml } from "./bar-report-html.mjs";

const [input, output, browser, ...rest] = process.argv.slice(2);
if (!input || !output || !browser || rest.length) throw new Error("Usage: node --experimental-strip-types scripts/bar-pdf.mjs report.json new-report.pdf /path/to/chrome-or-edge");
const result = JSON.parse((await readFile(input,"utf8")).replace(/^\uFEFF/u,""));
const dir = await mkdtemp(join(tmpdir(),"bar-pdf-"));
try {
  const html = join(dir,"report.html"), pdf = join(dir,"report.pdf");
  await writeFile(html,renderReportHtml(result),"utf8");
  const run = spawnSync(browser,["--headless","--disable-gpu","--disable-background-networking","--disable-extensions","--no-first-run","--no-default-browser-check","--no-pdf-header-footer","--user-data-dir="+join(dir,"profile"),"--print-to-pdf="+pdf,pathToFileURL(html).href],{shell:false,timeout:180000,stdio:"pipe",windowsHide:true});
  if (run.error || run.status !== 0) throw new Error("Local browser PDF generation failed");
  const data = await readFile(pdf);
  if (data.length < 1000 || data.subarray(0,5).toString() !== "%PDF-") throw new Error("Invalid PDF output");
  await copyFile(pdf,resolve(output),constants.COPYFILE_EXCL);
  console.log("PDF report saved locally");
} finally { await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300}); }
