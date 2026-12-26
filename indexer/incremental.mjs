import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

export const STATE_VERSION = 1;

export function chunkId(path, index) {
  return createHash("sha1").update(`${path}#${index}`).digest("hex").slice(0, 32);
}

export function chunkHash(embedText, metadata) {
  return createHash("sha1").update(JSON.stringify({ embedText, metadata })).digest("hex");
}

export function loadState(filePath) {
  if (!filePath) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    if (parsed?.version !== STATE_VERSION || !parsed.chunks || typeof parsed.chunks !== "object" || Array.isArray(parsed.chunks)) {
      return null;
    }
    return parsed.chunks;
  } catch {
    return null;
  }
}

export function saveState(filePath, chunksMap) {
  if (!filePath) return;
  writeFileSync(filePath, JSON.stringify({ version: STATE_VERSION, chunks: chunksMap }, null, 2) + "\n");
}

/**
 * Compara os chunks atuais com o mapa de hashes da execução anterior.
 * Se `prevChunks` for null (primeira execução ou modo completo), marca todos para reindexação.
 */
export function diffChunks(items, prevChunks) {
  const nextState = {};
  const currentIds = new Set();
  for (const item of items) {
    nextState[item.id] = item.hash;
    currentIds.add(item.id);
  }

  if (!prevChunks) {
    return { changed: items, removed: [], nextState, unchangedCount: 0, full: true };
  }

  const changed = items.filter((item) => prevChunks[item.id] !== item.hash);
  const removed = Object.keys(prevChunks).filter((id) => !currentIds.has(id));
  return {
    changed,
    removed,
    nextState,
    unchangedCount: items.length - changed.length,
    full: false,
  };
}
