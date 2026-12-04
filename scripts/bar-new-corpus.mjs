import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ZONES, countUp, termsForZone, ngramsForZone } from "../lib/report-view.ts";

export async function exportNewCorpus(result, directory, publication) {
  if (result.snapshot?.own?.wordCount !== 0) throw new Error("Expected an empty new-page corpus");
  await mkdir(directory,{recursive:true});
  const archive = {format:"bar-corpus-v1", draftRequired:true, ...(publication?{publication}:{}), snapshot:result.snapshot,
    queries:result.meta.queries, stopWords:result.meta.stopWords??[], stopPhrases:result.meta.stopPhrases??[]};
  const targets = {format:"bar-new-page-targets-v1", snapshotId:result.snapshot.id, draftRequired:true,
    queries:archive.queries, competitors:result.documents.filter(row=>!row.ours),
    recommendedWords:{min:result.summary.recommendedMin,max:result.summary.recommendedMax,median:result.summary.medianWords},
    ...(publication?{publication}:{}),
    zones: ZONES.filter(zone=>!publication||publication.editableZones.includes(zone.key)).map(zone=>{
      const row = (item,label)=>({label,sites:countUp(item.sites),median:countUp(item.medianCount),q25:countUp(item.q25),q75:countUp(item.q75),importance:item.importance});
      return {zone:zone.key,label:zone.label,terms:termsForZone(result,zone.key).filter(x=>x.sites>0).map(x=>row(x,x.term)),
        ngrams:ngramsForZone(result,zone.key).filter(x=>x.sites>0).map(x=>row(x,x.phrase))};
    })};
  await writeFile(join(directory,"snapshot.json"),JSON.stringify(archive),"utf8");
  await writeFile(join(directory,"competitor-targets.json"),JSON.stringify(targets,null,2),"utf8");
  await writeFile(join(directory,"README.txt"),"Новая страница ещё не создана. Показатели нашей страницы не рассчитаны для реального HTML. Используйте competitor-targets.json для подготовки черновика; затем проверьте его по snapshot.json. Не публикуйте технический пустой документ.\n","utf8");
}
