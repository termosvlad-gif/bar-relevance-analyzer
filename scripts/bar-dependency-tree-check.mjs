import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const [path,...rest]=process.argv.slice(2);
if(!path||rest.length)throw new Error("Expected candidate package-lock.json");
const lock=JSON.parse(await readFile(path,"utf8"));
const expected={"ws":"8.23.1","miniflare":"5.20261201.0-beta","wrangler":"4.171.0"};
for(const [name,version] of Object.entries(expected)){
  const rows=Object.entries(lock.packages??{}).filter(([key])=>key.endsWith("/node_modules/"+name)||key==="node_modules/"+name);
  assert.ok(rows.length,"Missing "+name);
  for(const [key,row] of rows)assert.equal(row.version,version,"Unexpected version at "+key);
}
console.log("Cloudflare candidate dependency tree aligned.");
