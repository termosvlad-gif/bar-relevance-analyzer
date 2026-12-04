// Snapshot v5 retains at most 4000 terms / 6000 N-grams per zone.
// An absent key in a saturated array is not evidence of zero occurrences.
export function snapshotCount(result,zone,kind,key) {
  const data=result.snapshot.own.zones[zone];
  const entries=kind==="lemma"?data.termCounts:data.ngramCounts;
  const limit=kind==="lemma"?4000:6000;
  const found=entries.find(entry=>entry[0]===key);
  if(found) return found[1];
  return entries.length>=limit?null:0;
}
