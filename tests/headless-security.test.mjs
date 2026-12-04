import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { publicIPv4,pinnedPublicAddress,directPublicFetch } from "../scripts/bar-public-http.mjs";
import { reportCsv } from "../lib/report-csv.ts";

test("public DNS policy blocks private, special-use and mapped IPv6 addresses",async()=>{
  for(const ip of ["127.0.0.1","10.1.2.3","169.254.169.254","100.64.0.1","172.16.0.1","192.168.0.1","192.0.2.1","198.18.1.1","224.1.1.1","::ffff:127.0.0.1","::1"])assert.equal(publicIPv4(ip),false,ip);
  assert.equal(publicIPv4("8.8.8.8"),true);
  await assert.rejects(()=>pinnedPublicAddress("synthetic.test",async()=>[{address:"8.8.8.8",family:4},{address:"127.0.0.1",family:4}]),/Non-public/);
  await assert.rejects(()=>directPublicFetch("https://synthetic.test",{redirect:"manual"},{lookup:async()=>[{address:"169.254.169.254",family:4}],request:()=>assert.fail("must not connect")}),/Non-public/);
});
test("actual socket lookup is pinned and request does not forward arbitrary credentials",async()=>{
  let dnsCalls=0,requests=0;
  const response=await directPublicFetch("https://synthetic.test/path",{redirect:"manual",headers:{Authorization:"synthetic",Cookie:"synthetic","User-Agent":"BAR"}},{
    lookup:async()=>{dnsCalls++;return [{address:"8.8.8.8",family:4}];},
    request:(url,opts,onResponse)=>{
      requests++;assert.equal(url.hostname,"synthetic.test");assert.equal(opts.agent,false);assert.equal(opts.family,4);
      assert.equal(opts.headers.Authorization,undefined);assert.equal(opts.headers.Cookie,undefined);
      opts.lookup(url.hostname,{all:true},(error,addresses)=>{assert.ifError(error);assert.deepEqual(addresses,[{address:"8.8.8.8",family:4}]);});
      const req=new EventEmitter();
      req.end=()=>{const res=Readable.from([Buffer.from("<html>synthetic</html>")]);res.statusCode=200;res.headers={"content-type":"text/html"};onResponse(res);};
      return req;
    }});
  assert.equal(await response.text(),"<html>synthetic</html>");
  assert.equal(dnsCalls,1);assert.equal(requests,1);
});
test("offline CSV neutralizes formulas while preserving ordinary numeric values",()=>{
  const result=reportCsv(["value"],[{value:"=1+1"},{value:" \t+SUM(1,2)"},{value:"@test"},{value:-3},{value:"обычный текст"}],true);
  assert.ok(result.includes("\"'=1+1\""));assert.ok(result.includes("\"' \t+SUM(1,2)\""));assert.ok(result.includes("\"'@test\""));
  assert.ok(result.includes('"-3"'));assert.ok(result.includes('"обычный текст"'));
  assert.ok(reportCsv(["value"],[{value:"=1+1"}]).includes('"=1+1"'));
});
