export const DEFAULT_FOLDER_WEIGHTS: Record<string, number> = {
  projetos: 0.05,
  estudos: 0.02,
  notas: 0.01,
};

export function isBoostEnabled(flag?: string): boolean {
  return flag?.trim().toLowerCase() === "true";
}

export function parseFolderWeights(raw?: string): Record<string, number> {
  if (!raw || !raw.trim()) return DEFAULT_FOLDER_WEIGHTS;
  const out: Record<string, number> = {};
  for (const pair of raw.split(",")) {
    const [k, v] = pair.split(":").map((s) => s.trim());
    const num = Number(v);
    if (k && Number.isFinite(num)) out[k] = num;
  }
  return Object.keys(out).length ? out : DEFAULT_FOLDER_WEIGHTS;
}

export function recencyBonus(
  updatedAtSec: unknown,
  nowSec: number,
  maxBonus = 0.05,
  decayDays = 30,
): number {
  if (typeof updatedAtSec !== "number" || !Number.isFinite(updatedAtSec) || updatedAtSec <= 0) return 0;
  if (maxBonus <= 0 || decayDays <= 0) return 0;
  const ageDays = Math.max(0, (nowSec - updatedAtSec) / 86400);
  return maxBonus * Math.exp(-ageDays / decayDays);
}

export function applyBoost<T extends { score: number; metadata?: Record<string, unknown> }>(
  matches: T[],
  options: {
    nowSec?: number;
    topK: number;
    folderWeights?: Record<string, number>;
    recencyWeight?: number;
    decayDays?: number;
  },
): T[] {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const weights = options.folderWeights ?? DEFAULT_FOLDER_WEIGHTS;
  const recencyWeight = options.recencyWeight ?? 0.05;
  const decayDays = options.decayDays ?? 30;

  return matches
    .map((m) => {
      const folder = typeof m.metadata?.folder === "string" ? m.metadata.folder : "";
      const folderBonus = weights[folder] ?? 0;
      const recBonus = recencyBonus(m.metadata?.updated_at, nowSec, recencyWeight, decayDays);
      return { ...m, score: m.score + folderBonus + recBonus };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, options.topK);
}
