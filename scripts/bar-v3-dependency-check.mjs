import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const [path,...rest]=process.argv.slice(2);
if(!path||rest.length)throw new Error("Expected package-lock.json");
const lock=JSON.parse(await readFile(path,"utf8"));
const expected={"vinext":"1.0.0-beta.8","@vitejs/plugin-rsc":"0.5.34","satori":"0.33.5","fflate":"0.7.5"};
for(const [name,version] of Object.entries(expected)){
  const rows=Object.entries(lock.packages??{}).filter(([key])=>key==="node_modules/"+name||key.endsWith("/node_modules/"+name));
  assert.ok(rows.length,"Missing "+name);
  for(const [key,row] of rows)assert.equal(row.version,version,"Unexpected version at "+key);
}
console.log("Node-compatible Vinext and patched Satori/fflate verified in lock.");
