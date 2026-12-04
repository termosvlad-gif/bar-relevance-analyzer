import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const [beforePath,afterPath,...rest]=process.argv.slice(2);
if(!beforePath||!afterPath||rest.length)throw new Error("Usage: compare baseline and updated offline reports");
const read=async path=>JSON.parse(await readFile(path,"utf8"));
const before=await read(beforePath),after=await read(afterPath);
for(const key of ["summary","terms","ngrams","documents","methodology"])assert.deepEqual(after[key],before[key],"Dependency regression in "+key);
assert.deepEqual(after.snapshot,before.snapshot,"Snapshot changed");
console.log("Dependency parity passed: same snapshot, metrics, terms, ngrams and documents.");
