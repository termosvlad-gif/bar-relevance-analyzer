import assert from "node:assert/strict";
import test from "node:test";
import { writeFileSync,readFileSync } from "node:fs";
import { resolve } from "node:path";
import { codexProvider } from "../scripts/bar-codex-provider.mjs";
const executable=resolve("synthetic-codex.exe");
const request={format:"bar-chat-request-v1",taskId:"task",requestId:"request",round:1,currentSha256:"hash",currentHtml:"<html>synthetic</html>"};
const login={status:0,stdout:"Logged in using ChatGPT",stderr:""};
function mock(result,inspect=()=>{}){
  let calls=0;
  const run=(exe,args,options)=>{
    calls++;
    assert.equal(exe,executable);
    assert.equal(options.shell,false);
    assert.equal(options.env.OPENAI_API_KEY,undefined);
    assert.equal(options.env.XMLRIVER_KEY,undefined);
    if(args[0]==="login")return login;
    assert.ok(args.includes("read-only"));
    assert.ok(args.includes("never"));
    assert.ok(args.includes("--ephemeral"));
    assert.ok(args.includes("--ignore-user-config"));
    assert.ok(args.includes('web_search="disabled"'));
    assert.equal(args.at(-1),"-");
    assert.match(options.input,/synthetic/);
    inspect(args,options);
    writeFileSync(args[args.indexOf("--output-last-message")+1],JSON.stringify(result));
    return {status:0};
  };
  return {run,calls:()=>calls};
}
test("Codex adapter requires authorization and native executable before any process",()=>{
  const never=()=>assert.fail("must not start");
  assert.throws(()=>codexProvider({executable},never),/authorization/);
  assert.throws(()=>codexProvider({executable:"codex",allowChatgptUsage:true},never),/absolute/);
  assert.throws(()=>codexProvider({executable:resolve("codex.cmd"),allowChatgptUsage:true},never),/native/);
});
test("Codex adapter rejects API-key authentication before editor invocation",async()=>{
  let calls=0;
  const provider=codexProvider({executable,allowChatgptUsage:true},()=>{calls++;return {status:0,stdout:"Logged in using an API key"};});
  await assert.rejects(()=>provider(request),/authentication not confirmed/);
  assert.equal(calls,1);
});
test("Codex adapter uses structured output, preserves request identity and limits invocations",async()=>{
  const fake=mock({action:"revise",html:"<html>revised</html>",rationale:"Synthetic"});
  const provider=codexProvider({executable,allowChatgptUsage:true,maxCalls:1},fake.run);
  const result=await provider(request);
  assert.deepEqual(result,{format:"bar-chat-response-v1",taskId:"task",requestId:"request",round:1,currentSha256:"hash",action:"revise",rationale:"Synthetic",html:"<html>revised</html>"});
  await assert.rejects(()=>provider(request),/limit exhausted/);
  assert.equal(fake.calls(),2);
});
test("Codex adapter accepts stop and refuses malformed output or retry after timeout",async()=>{
  const fake=mock({action:"stop",html:null,rationale:"No more edits"});
  const result=await codexProvider({executable,allowChatgptUsage:true},fake.run)(request);
  assert.equal(result.action,"stop");
  assert.equal(result.html,undefined);
  const bad=mock({action:"stop",html:"wrong",rationale:"x"});
  await assert.rejects(()=>codexProvider({executable,allowChatgptUsage:true},bad.run)(request),/Unexpected/);
  let count=0;
  const provider=codexProvider({executable,allowChatgptUsage:true},()=>++count===1?login:{status:null,error:new Error("timeout")});
  await assert.rejects(()=>provider(request),/no automatic retry/);
  await assert.rejects(()=>provider(request),/limit exhausted/);
  assert.equal(count,2);
});

test("direct Codex schema has no stop action, transmits compact block request, returns complete assembled HTML",async()=>{
 const ids=["why","conditions","prices","classes","pickup","documents","booking-steps","routes","useful","seo-text","faq"];
 const source='<html><head><title>synthetic</title></head><body><main class="at-city-master-v5"><h1>Прокат</h1><section id="catalog"><lr-whitelabel country="109"></lr-whitelabel></section>'+ids.map(id=>'<section id="'+id+'"><h2>'+id+'</h2><p>Текст</p></section>').join("")+'</main></body></html>';
 const old='<section id="seo-text"><h2>seo-text</h2><p>Текст</p></section>',next=old.replace("Текст","Аренда автомобиля");
 const direct={...request,directEdit:"direct-block-v1",currentHtml:source,protectedFragments:['<lr-whitelabel country="109">'],evidence:"[]",requirements:[{zone:"text",kind:"lemma",term:"аренда",min:1,max:5,current:0}],history:[]};
 const fake=mock({edits:[{id:"seo-text",html:next}],rationale:"Synthetic edit"},(args,options)=>{
  const schema=JSON.parse(readFileSync(args[args.indexOf("--output-schema")+1],"utf8"));
  assert.deepEqual(schema.required,["edits","rationale"]);
  assert.equal(schema.properties.action,undefined);
  const data=JSON.parse(options.input.split("ДАННЫЕ JSON:\n").at(-1));
  assert.equal(data.currentHtml,undefined);
  assert.equal(data.editableBlocks.length,12);
  assert.equal(data.requirements.length,1);
  assert.ok(!data.editableBlocks.some(b=>b.id==="catalog"));
 });
 const response=await codexProvider({executable,allowChatgptUsage:true},fake.run)(direct);
 assert.equal(response.action,"revise");
 assert.equal(response.html,source.replace(old,next));
});
