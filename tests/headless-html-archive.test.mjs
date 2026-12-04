import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp,readFile,writeFile,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHtmlCapture,exportHtmlArchive,verifyHtmlArchive } from "../scripts/bar-html-archive.mjs";
test("archive captures exactly the bytes consumed, records corpus and detects modifications",async()=>{
  const capture=createHtmlCapture(),url="https://example.test/car";
  const bytes=Buffer.from("<html>Прокат</html>");
  const response=capture.wrap(url,new Response(bytes,{headers:{"content-type":"text/html; charset=utf-8"}}));
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
  const snapshot={id:"synthetic",competitors:[{url,position:1}],own:{url:""}};
  const temp=await mkdtemp(join(tmpdir(),"bar-html-")),root=join(temp,"archive");
  try{
    const manifest=await exportHtmlArchive({snapshot},capture.records,root);
    assert.equal(manifest.completeCompetitors,true);
    assert.deepEqual(await readFile(join(root,manifest.entries[0].file)),bytes);
    assert.deepEqual(await verifyHtmlArchive(root,snapshot),manifest);
    await writeFile(join(root,manifest.entries[0].file),"changed");
    await assert.rejects(()=>verifyHtmlArchive(root,snapshot),/content changed/);
  }finally{await rm(temp,{recursive:true,force:true});}
});
test("capture never claims cancelled or over-limit responses are complete",async()=>{
  const c=createHtmlCapture();
  const first=c.wrap("https://example.test/large",new Response(new Uint8Array(2_000_001)));
  await first.arrayBuffer();
  assert.equal(c.records[0].complete,false);
  const second=c.wrap("https://example.test/cancel",new Response("partial"));
  const reader=second.body.getReader();await reader.read();await reader.cancel();
  assert.equal(c.records[1].complete,false);
});
