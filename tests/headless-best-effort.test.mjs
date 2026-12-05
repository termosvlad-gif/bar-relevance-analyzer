import test from "node:test";
import assert from "node:assert/strict";
import {quantitativePlanStops} from "../scripts/bar-optimize.mjs";
test("best-effort tolerates planning limitations but not failed measurement probes",()=>{
 const plan={readyForEditorialReview:false,failedProbes:[],blockers:[{code:"IMMUTABLE_ABOVE_MAX"}]};
 assert.equal(quantitativePlanStops({quantitativePlan:plan,policy:{}}),true);
 assert.equal(quantitativePlanStops({quantitativePlan:plan,policy:{bestEffort:true}}),false);
 assert.equal(quantitativePlanStops({quantitativePlan:{...plan,failedProbes:[{id:"fixed"}]},policy:{bestEffort:true}}),true);
});
