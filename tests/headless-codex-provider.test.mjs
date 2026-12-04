import assert from "node:assert/strict";
import test from "node:test";
import { writeFileSync } from "node:fs";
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
