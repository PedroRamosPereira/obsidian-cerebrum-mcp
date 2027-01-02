export type ToolHint = {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
};

// Dicas de comportamento para clientes MCP (não substituem autenticação nem validação de caminho).
export const TOOL_ANNOTATIONS = {
  search_notes: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  get_note: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  get_links: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  list_notes: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  recent_changes: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  create_note: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  edit_note: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  append_note: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
} as const satisfies Record<string, ToolHint>;
