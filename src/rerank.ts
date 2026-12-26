export const RERANK_MODEL = "@cf/baai/bge-reranker-base";

export type RerankItem = {
  id?: number;
  score?: number;
};

export type RerankResponse = {
  response?: RerankItem[];
};

export function isRerankEnabled(flag?: string): boolean {
  return flag?.trim().toLowerCase() === "true";
}

export function buildRerankContexts(
  matches: { metadata?: Record<string, unknown> }[],
  maxChars = 2000,
): { text: string }[] {
  return matches.map((m) => {
    const path = String(m.metadata?.path ?? "");
    const title = String(m.metadata?.title ?? "");
    const body = String(m.metadata?.text ?? "");
    return { text: `${path} > ${title}\n${body}`.slice(0, maxChars) };
  });
}

export function applyRerank<T extends { score: number }>(
  matches: T[],
  rerank: RerankResponse | null | undefined,
  topK: number,
): T[] {
  const items = rerank?.response;
  if (!Array.isArray(items) || !items.length) return matches.slice(0, topK);

  const seen = new Set<number>();
  const ranked: T[] = [];
  const sorted = [...items].sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity));

  for (const item of sorted) {
    const idx = item.id;
    if (typeof idx !== "number" || !Number.isInteger(idx) || idx < 0 || idx >= matches.length || seen.has(idx)) continue;
    seen.add(idx);
    ranked.push({
      ...matches[idx],
      score: typeof item.score === "number" ? item.score : matches[idx].score,
    });
    if (ranked.length >= topK) break;
  }

  return ranked.length ? ranked : matches.slice(0, topK);
}
