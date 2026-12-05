import { analyzePayload, type AnalyzeRequest } from "@/lib/semantic-analysis";
import { configuredPhraseSimilarityProvider } from "@/lib/phrase-similarity";

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as AnalyzeRequest & { includeSourceHtml?: boolean };
    let sourceHtml = "";
    const result = await analyzePayload(payload, {
      phraseSimilarity: configuredPhraseSimilarityProvider(),
      assetOrigin: new URL(request.url).origin,
      ...(payload.includeSourceHtml === true && !payload.snapshot ? { captureOwnHtml: (html: string) => { sourceHtml = html; } } : {}),
    });
    // Opt-in, own page only. Never include competitor HTML or a truncated source.
    return Response.json(sourceHtml && !result.snapshot.own.truncated ? { ...result, measuredSourceHtml: sourceHtml } : result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось выполнить анализ" }, { status: 400 });
  }
}
