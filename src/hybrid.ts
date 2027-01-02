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

type FtsRow = { id: string; path: string; title: string; folder: string; project: string; tag: string; updated_at: number; text: string };

export function buildFtsSearch(
  query: string,
  { project, folder, tag }: { project?: string; folder?: string; tag?: string },
  limit: number,
): { sql: string; binds: unknown[] } | null {
  const match = buildFtsQuery(query);
  if (!match) return null;
  const clauses = ["chunks_fts MATCH ?"];
  const binds: unknown[] = [match];
  if (project) clauses.push("c.project = ?"), binds.push(project);
  if (folder) clauses.push("c.folder = ?"), binds.push(folder);
  if (tag) clauses.push("instr(c.tags, ?) > 0"), binds.push(`,${tag},`);
  binds.push(limit);
  return {
    sql: `SELECT c.id, c.path, c.title, c.folder, c.project, c.tag, c.updated_at, c.text FROM chunks_fts JOIN chunks c ON c.rowid = chunks_fts.rowid WHERE ${clauses.join(" AND ")} ORDER BY bm25(chunks_fts) LIMIT ?`,
    binds,
  };
}

// Busca por palavras no D1. Sem banco, sem termos ou com erro, devolve lista vazia e a busca segue só com o Vectorize.
export async function searchFts(
  db: D1Database | undefined,
  query: string,
  filters: { project?: string; folder?: string; tag?: string },
  limit: number,
): Promise<HybridCandidate[]> {
  const q = buildFtsSearch(query, filters, limit);
  if (!db || !q) return [];
  try {
    const { results } = await db.prepare(q.sql).bind(...q.binds).all<FtsRow>();
    return results.map(({ id, ...metadata }) => ({ id, score: 0, metadata }));
  } catch (e) {
    console.error("busca no D1 falhou, usando só o Vectorize:", e);
    return [];
  }
}

// Reciprocal Rank Fusion: soma 1 / (k + rank) para cada lista onde o chunk aparece (rank 1-based).
// Dividido pelo máximo possível (1º nas duas listas), para o score ficar entre 0 e 1 como os outros.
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
      const add = (k + 1) / 2 / (k + idx + 1);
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
