export type SearchEngine = "google" | "yandex";
export type Device = "desktop" | "tablet" | "mobile";
export type StatusValue = "Добавить" | "Норма" | "Снизить";
export type ZoneKey = "all" | "title" | "h1" | "text" | "headings" | "anchors";

type NgramNestingParent = { key: string; phrase: string; occurrences: number; sites: number; share: number };
type NgramNesting = {
  classification: "independent" | "partially_nested" | "fully_nested" | "insufficient_evidence";
  evidenceComplete: boolean;
  occurrences: number;
  standaloneOccurrences: number;
  nestedOccurrences: number;
  nestedShare: number;
  ownClassification?: "independent" | "partially_nested" | "fully_nested" | "insufficient_evidence";
  ownEvidenceComplete?: boolean;
  ownOccurrences?: number;
  ownStandaloneOccurrences?: number;
  ownNestedOccurrences?: number;
  ownMergeParentOccurrences?: number;
  ownMergeParentShare?: number;
  ownMergeParentComplete?: boolean;
  mergeable?: boolean;
  mergeParentKey?: string;
  mergeParentPhrase?: string;
  parents: NgramNestingParent[];
};
type ZoneMetrics = {
  available: boolean;
  sites: number;
  ownCount: number;
  medianCount: number;
  q25Count: number;
  q75Count: number;
  importance: number;
  status: StatusValue;
  nesting?: NgramNesting;
};

type SemanticRow = {
  key: string;
  forms: string[];
  sites: number;
  df?: number;
  ownCount: number;
  ownFrequency?: number;
  medianCount: number;
  medianFrequency?: number;
  q25: number;
  q75: number;
  idf?: number;
  competitorTfidf?: number;
  tfidfNormalized?: number;
  importance: number;
  priority?: number;
  bestKeyword?: string;
  keywordHit?: boolean;
  status: StatusValue;
  zones?: Partial<Record<ZoneKey, ZoneMetrics>>;
};
export type TermRow = SemanticRow & { term: string; averageFrequency?: number; ownTfidf?: number };
export type NgramRow = SemanticRow & {
  phrase: string;
  df: number;
  ownFrequency: number;
  medianFrequency: number;
  keySimilarity: number;
  priority: number;
  bestKeyword: string;
  keyMatch?: "exact" | "possible" | "none";
  isExactKeyword?: boolean;
  nesting?: NgramNesting;
  nestedChildren?: Array<{ key: string; phrase: string; occurrences: number }>;
};
export type CloudWord = { key: string; word: string; count: number; weight: number; frequency: number; sites: number };
type ProfileLemma = {
  key: string;
  lemma: string;
  count: number;
  frequency?: number;
  zones?: Partial<Record<ZoneKey, { available: boolean; count: number; frequency?: number }>>;
};
export type ComparisonProfile = {
  id: string;
  name: string;
  url: string;
  position?: number;
  cloud: CloudWord[];
  cloudZones: Record<ZoneKey, CloudWord[]>;
  lemmas: ProfileLemma[];
  lemmaZones?: Partial<Record<ZoneKey, ProfileLemma[]>>;
  zoneLemmas?: Partial<Record<ZoneKey, ProfileLemma[]>>;
  zones?: Partial<Record<ZoneKey, { lemmas?: ProfileLemma[] }>>;
};
type DocumentRow = {
  name: string;
  url: string;
  position?: number;
  title: string;
  words: number;
  contentWords: number;
  uniqueTerms: number;
  headings: number;
  sentences: number;
  truncated: boolean;
  keyTfidfScore: number;
  keyTfidfRaw: number;
  weightedCoverage: number;
  weightedDensity: number;
  ours: boolean;
};
export type AnalysisResult = {
  meta: {
    query: string;
    queries: string[];
    serpQuery: string;
    analyzedAt: string;
    competitorsFound: number;
    competitorsRequested: number;
    competitorsAnalyzed: number;
    engine?: SearchEngine;
    region?: string;
    device?: Device;
    language: string;
    languageLabel: string;
    morphologyMode?: "lemmatization" | "stemming" | "tokens";
    morphologyLabel?: string;
    builtInStopwords?: boolean;
    confidence: "high" | "medium" | "low";
    phraseSimilarityMethod?: string;
    phraseSimilarityEngine?: "e5" | "local";
    phraseSimilarityModel?: string;
    phraseSimilarityRevision?: string;
    phraseSimilarityCached?: boolean;
    phraseSimilarityCoverage?: number;
    phraseSimilarityError?: string;
    snapshotId: string;
    stopWords?: string[];
    stopPhrases?: string[];
  };
  summary: {
    keyTfidfScore: number;
    keyTfidfRaw: number;
    weightedCoverage: number;
    weightedDensity: number;
    ownWords: number;
    medianWords: number;
    recommendedMin: number;
    recommendedMax: number;
    recommendation: string;
  };
  terms: TermRow[];
  lemmas: TermRow[];
  termZones?: Partial<Record<ZoneKey, TermRow[]>>;
  lemmaZones?: Partial<Record<ZoneKey, TermRow[]>>;
  zones?: Partial<Record<ZoneKey, { terms?: TermRow[]; lemmas?: TermRow[] }>>;
  ngrams: NgramRow[];
  clouds: {
    competitors: CloudWord[];
    own: CloudWord[];
    zones: Record<ZoneKey, { competitors: CloudWord[]; own: CloudWord[] }>;
  };
  comparisonProfiles?: ComparisonProfile[];
  chart: Array<{ term: string; competitors: number; own: number; q25: number; q75: number }>;
  documents: DocumentRow[];
  warnings: Array<{ name: string; position?: number; error: string }>;
  snapshot: unknown;
  methodology: Record<string, string | number>;
  filters?: { stopWords?: string[]; stopPhrases?: string[] };
};

export const ZONES: Array<{ key: ZoneKey; label: string; hint: string }> = [
  { key: "all", label: "Общее", hint: "Весь видимый документ" },
  { key: "title", label: "Title", hint: "Заголовок документа" },
  { key: "h1", label: "H1", hint: "Главный заголовок" },
  { key: "text", label: "Text", hint: "Основной текст" },
  { key: "headings", label: "H2–H6", hint: "Подзаголовки" },
  { key: "anchors", label: "A", hint: "Тексты ссылок" },
];


export function countUp(value: number | undefined) {
  return Math.ceil(Math.max(0, Number.isFinite(value) ? Number(value) : 0));
}

function normalizeKeyPhrase(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("ru-RU").replaceAll("ё", "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/gu, " ");
}

export function ngramKeyMark(row: NgramRow, queries: readonly string[]) {
  if (row.keywordHit === true || row.keyMatch === "exact" || row.isExactKeyword === true) return "Ключ" as const;
  const normalizedQueries = new Set(queries.map(normalizeKeyPhrase).filter(Boolean));
  const exact = [row.phrase, ...row.forms].some((value) => normalizedQueries.has(normalizeKeyPhrase(value)));
  if (exact) return "Ключ" as const;
  if (row.keyMatch === "possible" || row.keySimilarity > 0.8) return "Возможно ключ" as const;
  return "" as const;
}


export function termsForZone(result: AnalysisResult | null, zone: ZoneKey) {
  if (!result) return [];
  const baseRows = Array.isArray(result.terms) ? result.terms : Array.isArray(result.lemmas) ? result.lemmas : [];
  if (baseRows.some((row) => row.zones?.[zone])) {
    return baseRows.flatMap((row) => {
      const metrics = row.zones?.[zone];
      const hasEvidence = Boolean(metrics && (metrics.sites > 0 || metrics.ownCount > 0));
      if (!metrics?.available || (!hasEvidence && !(zone === "all" && row.keywordHit))) return [];
      return [{
        ...row,
        sites: metrics.sites,
        ownCount: metrics.ownCount,
        medianCount: metrics.medianCount,
        q25: metrics.q25Count,
        q75: metrics.q75Count,
        importance: metrics.importance,
        status: metrics.status,
      }];
    }).sort((left, right) => right.importance - left.importance || right.sites - left.sites || left.term.localeCompare(right.term));
  }
  if (zone === "all") return baseRows;
  const direct = result.termZones?.[zone] ?? result.lemmaZones?.[zone];
  if (Array.isArray(direct)) return direct;
  const nested = result.zones?.[zone];
  return Array.isArray(nested?.terms) ? nested.terms : Array.isArray(nested?.lemmas) ? nested.lemmas : [];
}
export function ngramsForZone(result: AnalysisResult | null, zone: ZoneKey) {
  if (!result || !Array.isArray(result.ngrams)) return [];
  let rows: NgramRow[];
  if (result.ngrams.some((row) => row.zones?.[zone])) {
    rows = result.ngrams.flatMap((row) => {
      const metrics = row.zones?.[zone];
      if (!metrics?.available || (metrics.sites <= 0 && metrics.ownCount <= 0 && !(zone === "all" && row.keywordHit))) return [];
      return [{
        ...row,
        sites: metrics.sites,
        ownCount: metrics.ownCount,
        medianCount: metrics.medianCount,
        q25: metrics.q25Count,
        q75: metrics.q75Count,
        importance: metrics.importance,
        status: metrics.status,
        nesting: metrics.nesting ?? row.nesting,
      }];
    });
  } else rows = zone === "all" ? result.ngrams : [];

  const byKey = new Map(rows.map((row) => [row.key, row]));
  const childrenByParent = new Map<string, Array<{ key: string; phrase: string; occurrences: number }>>();
  const hidden = new Set<string>();
  for (const row of rows) {
    const nesting = row.nesting;
    if (row.keywordHit || !nesting?.evidenceComplete || nesting.classification !== "fully_nested" || nesting.mergeable !== true || !nesting.mergeParentKey) continue;
    // Never hide a short phrase unless every occurrence on our page belongs to
    // the same concrete parent selected from competitor evidence.
    if (nesting.ownMergeParentComplete !== true) continue;
    const parent = byKey.get(nesting.mergeParentKey);
    if (!parent) continue;
    hidden.add(row.key);
    const children = childrenByParent.get(parent.key) ?? [];
    children.push({ key: row.key, phrase: row.phrase, occurrences: countUp(nesting.occurrences || row.sites) });
    childrenByParent.set(parent.key, children);
  }
  return rows.filter((row) => !hidden.has(row.key)).map((row) => ({
    ...row,
    nestedChildren: childrenByParent.get(row.key)?.sort((left, right) => right.occurrences - left.occurrences || left.phrase.localeCompare(right.phrase, "ru")),
  })).sort((left, right) => right.importance - left.importance || (right.priority ?? 0) - (left.priority ?? 0) || left.phrase.localeCompare(right.phrase));
}

function escapeMarkdown(value: string) {
  return value.replace(/([\\`*_{}[\]()#+.!|>-])/gu, "\\$1");
}

function adjustmentAction(row: SemanticRow) {
  const own = countUp(row.ownCount);
  const lower = countUp(row.q25);
  const upper = Math.max(lower, countUp(row.q75));
  if (own >= lower && own <= upper) return "";
  if (own < lower) return "Добавить" as const;
  if (own > upper) return "Снизить" as const;
  return "";
}

export function buildPageBrief(result: AnalysisResult) {
  const lines = [`# ТЗ для страницы: ${result.meta.serpQuery}`, "", "Работайте по зонам: сначала исправляйте фразы, затем отдельные леммы."];
  let taskCount = 0;
  for (const zone of ZONES) {
    const phraseRows = ngramsForZone(result, zone.key)
      .filter((row) => adjustmentAction(row))
      .sort((left, right) => right.importance - left.importance || left.phrase.localeCompare(right.phrase, "ru"));
    const lemmaRows = termsForZone(result, zone.key)
      .filter((row) => adjustmentAction(row))
      .sort((left, right) => right.importance - left.importance || left.term.localeCompare(right.term, "ru"));
    if (!phraseRows.length && !lemmaRows.length) continue;
    lines.push("", `## ${zone.label} — ${zone.hint}`);
    if (phraseRows.length) {
      lines.push("", "### Фразы");
      for (const row of phraseRows) {
        const action = adjustmentAction(row);
        const verb = action === "Добавить" ? "Добавить" : "Снизить количество вхождений";
        lines.push(`- [ ] ${verb} фразы **${escapeMarkdown(row.phrase)}**: сейчас ${countUp(row.ownCount)}, ориентир ${countUp(row.medianCount)} (диапазон ${countUp(row.q25)}–${countUp(row.q75)}).`);
        taskCount += 1;
      }
    }
    if (lemmaRows.length) {
      lines.push("", "### Леммы");
      for (const row of lemmaRows) {
        const action = adjustmentAction(row);
        const verb = action === "Добавить" ? "Добавить" : "Снизить количество вхождений";
        lines.push(`- [ ] ${verb} леммы **${escapeMarkdown(row.term)}**: сейчас ${countUp(row.ownCount)}, ориентир ${countUp(row.medianCount)} (диапазон ${countUp(row.q25)}–${countUp(row.q75)}).`);
        taskCount += 1;
      }
    }
  }
  if (!taskCount) lines.push("", "Страница уже находится в рекомендуемых диапазонах. Обязательных правок нет.");
  return lines.join("\n");
}

