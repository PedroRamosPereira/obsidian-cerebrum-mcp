export function parseTagSlots(raw?: string): string[] | null {
  if (!raw || !raw.trim()) return null;
  const slots = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return slots.length ? slots : null;
}

export function hasTag(metadata: Record<string, unknown> | undefined, wanted: string): boolean {
  if (!metadata || !wanted || wanted === "-") return false;
  if (typeof metadata.tags === "string" && metadata.tags !== "-") {
    if (metadata.tags.split(",").includes(wanted)) return true;
  }
  return metadata.tag === wanted || metadata.tag2 === wanted || metadata.tag3 === wanted;
}

export function mergeTagMatches<T extends { id: string; score: number }>(lists: T[][], topK: number): T[] {
  const best = new Map<string, T>();
  for (const list of lists) {
    for (const m of list) {
      const prev = best.get(m.id);
      if (!prev || m.score > prev.score) best.set(m.id, m);
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, topK);
}
