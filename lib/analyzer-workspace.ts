import type { AnalysisResult, SearchEngine, Device } from "./report-view";
export type Workspace = {
  version: 1;
  serpQuery: string; analysisKeys: string; language: string;
  engine: SearchEngine; countryCode: string; region: string; device: Device; competitorCount: number;
  stopWords: string; stopPhrases: string;
  ownPage: { name: string; mode: "url" | "text"; url: string; text: string };
  result: AnalysisResult | null; measuredHtml?: string; draftHtml: string; previousSummary: AnalysisResult["summary"] | null;
};
export type HistoryItem = { id: string; query: string; savedAt: string };
const DB = "bar-analyzer-workspace-v1";
const STORE = "state";
const MAX_HISTORY = 5;
let connection: Promise<IDBDatabase> | undefined;
function open() {
  if (!connection) connection = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Workspace database blocked"));
  }).catch(error => { connection = undefined; throw error; });
  return connection;
}
function read<T>(request: IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error);
  });
}
function finished(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Workspace write aborted"));
    tx.onerror = () => reject(tx.error ?? new Error("Workspace write failed"));
  });
}
// Explicit allowlist: no XMLRiver / Firecrawl / AI credentials or session tokens.
function clean(value: Workspace): Workspace {
  const {serpQuery,analysisKeys,language,engine,countryCode,region,device,competitorCount,stopWords,stopPhrases,ownPage,result,measuredHtml,draftHtml,previousSummary} = value;
  return { version:1,serpQuery,analysisKeys,language,engine,countryCode,region,device,competitorCount,stopWords,stopPhrases,ownPage:{ name:ownPage.name,mode:ownPage.mode,url:ownPage.url,text:ownPage.text },result,measuredHtml: typeof measuredHtml === "string" && measuredHtml.length <= 2_000_000 ? measuredHtml : "",draftHtml,previousSummary };
}
export async function loadWorkspace() {
  const db = await open();
  const tx = db.transaction(STORE,"readonly");
  const store = tx.objectStore(STORE);
  const [current, history] = await Promise.all([read<Workspace|undefined>(store.get("current")),read<HistoryItem[]|undefined>(store.get("history"))]);
  return { current: current?.version === 1 ? current : undefined, history: Array.isArray(history) ? history : [] };
}
export async function loadHistory(id: string) {
  const db = await open();
  const saved = await read<Workspace|undefined>(db.transaction(STORE,"readonly").objectStore(STORE).get("report:"+id));
  return saved?.version === 1 ? saved : undefined;
}
export async function saveWorkspace(value: Workspace): Promise<HistoryItem[]> {
  const saved = clean(value);
  const db = await open();
  const tx = db.transaction(STORE,"readwrite");
  const completion = finished(tx);
  const store = tx.objectStore(STORE);
  let history: HistoryItem[] = [];
  const request = store.get("history");
  request.onsuccess = () => {
    history = Array.isArray(request.result) ? request.result : [];
    store.put(saved,"current");
    if (saved.result?.meta?.snapshotId) {
      const {snapshotId,analyzedAt,serpQuery} = saved.result.meta;
      const id = snapshotId + ":" + analyzedAt;
      // Preserve each of the most recent five calculated reports, including its draft.
      const next = [{id,query:serpQuery,savedAt:new Date().toISOString()}, ...history.filter(item=>item.id!==id)];
      for (const item of next.slice(MAX_HISTORY)) store.delete("report:"+item.id);
      history = next.slice(0,MAX_HISTORY);
      store.put(saved,"report:"+id);
      store.put(history,"history");
    }
  };
  await completion;
  return history;
}
