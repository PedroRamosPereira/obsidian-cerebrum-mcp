import type { ServerOptions } from "@modelcontextprotocol/server";

export const MCP_PROTOCOL_2026 = "2026-07-28";

// Ordem fixa de registro das 6 ferramentas para manter `tools/list` determinístico (MCP 2026-07-28).
export const FIXED_TOOL_ORDER = [
  "search_notes",
  "get_note",
  "list_notes",
  "create_note",
  "edit_note",
  "append_note",
] as const;

export const DEFAULT_LIST_TTL_MS = 300_000; // 5 min: catálogo de ferramentas/prompts/discover
export const DEFAULT_RESOURCE_LIST_TTL_MS = 60_000; // 1 min: lista de notas muda em commits
export const DEFAULT_READ_TTL_MS = 30_000; // 30 s: leitura de nota (resources/read)
const MAX_TTL_MS = 3_600_000; // teto de 1 h por segurança

export function parseTtlMs(raw: string | undefined, fallback: number): number {
  if (!raw || !raw.trim()) return fallback;
  if (!/^\d+$/.test(raw.trim())) return fallback;
  const n = Number(raw.trim());
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_TTL_MS) return fallback;
  return n;
}

// Configura `ttlMs` curto e `cacheScope: "private"` (cofre privado) para todas as operações
// cacheáveis da revisão 2026-07-28. O SDK ignora estes hints em respostas legadas (2025-11-25)
// e nunca os aplica em `tools/call` (não cacheável na especificação).
export function buildCacheHints(cfg?: {
  MCP_CACHE_TTL_MS?: string;
  MCP_READ_TTL_MS?: string;
}): NonNullable<ServerOptions["cacheHints"]> {
  const listTtl = parseTtlMs(cfg?.MCP_CACHE_TTL_MS, DEFAULT_LIST_TTL_MS);
  const resourceListTtl = Math.min(listTtl, DEFAULT_RESOURCE_LIST_TTL_MS);
  const readTtl = parseTtlMs(cfg?.MCP_READ_TTL_MS, DEFAULT_READ_TTL_MS);

  return {
    "server/discover": { ttlMs: listTtl, cacheScope: "private" },
    "tools/list": { ttlMs: listTtl, cacheScope: "private" },
    "prompts/list": { ttlMs: listTtl, cacheScope: "private" },
    "resources/templates/list": { ttlMs: listTtl, cacheScope: "private" },
    "resources/list": { ttlMs: resourceListTtl, cacheScope: "private" },
    "resources/read": { ttlMs: readTtl, cacheScope: "private" },
  };
}
