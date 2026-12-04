import { readFile,writeFile } from "node:fs/promises";
const [allPath,runtimePath,output,...rest]=process.argv.slice(2);
if(!allPath||!runtimePath||!output||rest.length)throw new Error("Usage: bar-release-audit.mjs all.json runtime.json summary.json");
async function inspect(path){
  const data=JSON.parse(await readFile(path,"utf8"));
  const totals=data.metadata?.vulnerabilities;
  if(data.error||!totals||!["info","low","moderate","high","critical","total"].every(key=>Number.isSafeInteger(totals[key])&&totals[key]>=0)||
    !data.vulnerabilities||typeof data.vulnerabilities!=="object")throw new Error("Incomplete npm audit result");
  const packages=Object.entries(data.vulnerabilities).filter(([,item])=>["high","critical"].includes(item.severity)).map(([name,item])=>({
    name,severity:item.severity,direct:item.isDirect,range:item.range,fixAvailable:item.fixAvailable,
    advisories:item.via.filter(x=>typeof x==="object").map(x=>({title:x.title,url:x.url,severity:x.severity}))}));
  return {totals,packages};
}
const all=await inspect(allPath),runtime=await inspect(runtimePath);
const releaseEligible=[all,runtime].every(x=>x.totals.high===0&&x.totals.critical===0);
const result={format:"bar-dependency-audit-v1",all,runtime,releaseEligible,note:"Dependency gate only, not a security certification. Full portable package includes dev dependencies."};
await writeFile(output,JSON.stringify(result,null,2),{flag:"wx"});
console.log(JSON.stringify(result,null,2));
