export function isHybridEnabled(flag?: string, hasDb = false): boolean {
  return flag?.trim().toLowerCase() === "true" && hasDb;
}

// Sanitiza a consulta livre em termos seguros para FTS5 (entre aspas, unidos por OR),
// evitando erros de sintaxe com pontuação ou operadores (NOT, NEAR, :, *, ^).
export function buildFtsQuery(query: string): string {
  const tokens = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
  const uniq: string[] = [];
  const seen = new Set<string>();
  for (const t of tokens) {
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(`"${t}"`);
    if (uniq.length >= 16) break;
  }
  return uniq.join(" OR ");
}

export type HybridCandidate = {
  id: string;
  score: number;
  metadata?: Record<string, unknown>;
};

// Reciprocal Rank Fusion: soma 1 / (k + rank) para cada lista onde o chunk aparece (rank 1-based).
export function fuseRrf<T extends HybridCandidate>(
  vectorMatches: T[],
  ftsMatches: T[],
  options: { k?: number; topK?: number } = {},
): T[] {
  const k = options.k ?? 60;
  const topK = options.topK ?? 8;
  const scores = new Map<string, number>();
  const items = new Map<string, T>();

  const accumulate = (list: T[]) => {
    list.forEach((item, idx) => {
      const add = 1 / (k + idx + 1);
      scores.set(item.id, (scores.get(item.id) ?? 0) + add);
      if (!items.has(item.id)) items.set(item.id, item);
    });
  };

  accumulate(vectorMatches);
  accumulate(ftsMatches);

  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, topK)
    .map(([id, score]) => ({
      ...items.get(id)!,
      score,
    }));
}
