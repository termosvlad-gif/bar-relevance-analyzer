import { mkdir,writeFile,readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";

// Match the existing direct-page byte limit. Never consume a second copy or
// fetch again. Keep only what the analyzer actually consumes, not a DOM render.
const MAX_BYTES=2_000_000;
const MAX_TOTAL=102_000_000;
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");

export function createHtmlCapture(){
  const records=[];
  let retained=0;
  function wrap(url,response){
    const type=response.headers.get("content-type")??"";
    if(!response.ok||!response.body||
      (type&&!/text\/html|text\/plain|application\/xhtml/iu.test(type))||
      Number(response.headers.get("content-length")??0)>MAX_BYTES)return response;
    const record={url:String(url),contentType:type,status:response.status,complete:false,bytes:null};
    records.push(record);
    const reader=response.body.getReader();
    let size=0,chunks=[],released=false,overflow=false;
    function release(){if(!released){released=true;reader.releaseLock();}}
    function discard(){retained-=size;size=0;chunks=[];overflow=true;}
    const stream=new ReadableStream({
      async pull(controller){
        try{
          const {value,done}=await reader.read();
          if(done){
            if(!overflow){record.bytes=Buffer.concat(chunks,size);record.complete=true;}
            chunks=[];release();controller.close();return;
          }
          if(!overflow){
            if(size+value.byteLength>MAX_BYTES||retained+value.byteLength>MAX_TOTAL)discard();
            else{chunks.push(Buffer.from(value));size+=value.byteLength;retained+=value.byteLength;}
          }
          controller.enqueue(value);
        }catch(error){discard();release();controller.error(error);}
      },
      async cancel(reason){discard();try{await reader.cancel(reason);}finally{release();}}
    },{highWaterMark:0});
    return new Response(stream,{status:response.status,statusText:response.statusText,headers:response.headers});
  }
  return {wrap,records};
}

export async function exportHtmlArchive(result,records,directory){
  await mkdir(directory);
  const docs=[...result.snapshot.competitors,...(result.snapshot.own.url?[result.snapshot.own]:[])];
  const entries=[];
  for(let index=0;index<docs.length;index++){
    const doc=docs[index],role=index<result.snapshot.competitors.length?"competitor":"own";
    const matches=records.filter(row=>row.url===doc.url&&row.complete&&row.bytes);
    // A final URL alone cannot distinguish different bodies returned by repeated
    // requests. Refuse ambiguous captures instead of claiming exact provenance.
    const unique=new Set(matches.map(row=>sha(row.bytes)));
    const found=matches.length&&unique.size===1?matches[0]:null;
    const entry={role,url:doc.url,position:doc.position??null,complete:Boolean(found),analysisTruncated:Boolean(doc.truncated)};
    if(found){
      const file=role+"-"+String(index+1).padStart(2,"0")+".html.txt";
      await writeFile(join(directory,file),found.bytes,{flag:"wx"});
      Object.assign(entry,{file,sha256:sha(found.bytes),bytes:found.bytes.length,contentType:found.contentType,httpStatus:found.status});
    }else entry.reason=matches.length?"ambiguous-response":"missing-or-incomplete-response";
    entries.push(entry);
  }
  const manifest={format:"bar-html-archive-v1",snapshotId:result.snapshot.id,
    completeCompetitors:entries.filter(x=>x.role==="competitor").every(x=>x.complete),
    entries,note:"Raw decoded HTTP body bytes (before charset decoding), not browser DOM. Files are untrusted; do not render. No resources or extra requests."};
  await writeFile(join(directory,"manifest.json"),JSON.stringify(manifest,null,2),{encoding:"utf8",flag:"wx"});
  return manifest;
}
export async function verifyHtmlArchive(directory,snapshot){
  const manifest=JSON.parse(await readFile(join(directory,"manifest.json"),"utf8"));
  if(manifest.format!=="bar-html-archive-v1"||manifest.snapshotId!==snapshot.id||!Array.isArray(manifest.entries))throw new Error("Archive corpus mismatch");
  const docs=[...snapshot.competitors,...(snapshot.own.url?[snapshot.own]:[])];
  if(manifest.entries.length!==docs.length)throw new Error("Archive document count mismatch");
  for(let i=0;i<docs.length;i++){
    const entry=manifest.entries[i],role=i<snapshot.competitors.length?"competitor":"own";
    if(entry.role!==role||entry.url!==docs[i].url||entry.position!==(docs[i].position??null))throw new Error("Archive document mismatch");
    if(entry.complete){
      if(entry.file!==role+"-"+String(i+1).padStart(2,"0")+".html.txt")throw new Error("Invalid archive filename");
      const bytes=await readFile(join(directory,entry.file));
      if(bytes.length!==entry.bytes||bytes.length>MAX_BYTES||sha(bytes)!==entry.sha256)throw new Error("Archive content changed");
    }
  }
  if(manifest.completeCompetitors!==manifest.entries.filter(x=>x.role==="competitor").every(x=>x.complete))throw new Error("Archive completeness mismatch");
  return manifest;
}
