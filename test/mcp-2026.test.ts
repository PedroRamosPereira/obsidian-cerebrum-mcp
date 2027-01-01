import { test } from "node:test";
import assert from "node:assert/strict";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import {
  buildCacheHints,
  DEFAULT_LIST_TTL_MS,
  DEFAULT_READ_TTL_MS,
  DEFAULT_RESOURCE_LIST_TTL_MS,
  MCP_PROTOCOL_2026,
  parseTtlMs,
} from "../src/mcp-config.ts";
import { TOOL_ANNOTATIONS } from "../src/annotations.ts";

// Sai da lista de ferramentas do projeto, para não precisar mudar quando entrar uma nova.
const FIXED_TOOL_ORDER = Object.keys(TOOL_ANNOTATIONS);

const META_2026 = {
  "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL_2026,
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "test-client", version: "1.0.0" },
};

function makeTestHandler(cfg?: { MCP_CACHE_TTL_MS?: string; MCP_READ_TTL_MS?: string }) {
  return createMcpHandler(
    () => {
      const server = new McpServer(
        { name: "cerebrum", version: "1.0.0" },
        { cacheHints: buildCacheHints(cfg) },
      );
      for (const name of FIXED_TOOL_ORDER) {
        server.registerTool(name, { description: `tool ${name}` }, async () => ({
          content: [{ type: "text", text: `ok:${name}` }],
        }));
      }
      return server;
    },
    { route: "/mcp" },
  );
}

async function postMcp(
  handler: ReturnType<typeof createMcpHandler>,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  const req = new Request("https://cerebrum.example.workers.dev/mcp", {
    method: "POST",
    headers: {
      Host: "cerebrum.example.workers.dev",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
  });
  return handler.fetch(req);
}

test("buildCacheHints força cacheScope private e valida TTLs", () => {
  const hints = buildCacheHints();
  for (const hint of Object.values(hints)) {
    assert.equal(hint?.cacheScope, "private");
  }
  assert.equal(hints["server/discover"]?.ttlMs, DEFAULT_LIST_TTL_MS);
  assert.equal(hints["tools/list"]?.ttlMs, DEFAULT_LIST_TTL_MS);
  assert.equal(hints["resources/list"]?.ttlMs, DEFAULT_RESOURCE_LIST_TTL_MS);
  assert.equal(hints["resources/read"]?.ttlMs, DEFAULT_READ_TTL_MS);

  const custom = buildCacheHints({ MCP_CACHE_TTL_MS: "15000", MCP_READ_TTL_MS: "5000" });
  assert.equal(custom["tools/list"]?.ttlMs, 15_000);
  assert.equal(custom["resources/list"]?.ttlMs, 15_000);
  assert.equal(custom["resources/read"]?.ttlMs, 5_000);

  assert.equal(parseTtlMs("-1", 100), 100);
  assert.equal(parseTtlMs("abc", 100), 100);
  assert.equal(parseTtlMs("99999999", 100), 100);
  assert.equal(parseTtlMs("0", 100), 0);
});

test("server/discover 2026-07-28 responde sem sessão e com ttlMs/cacheScope private", async () => {
  const handler = makeTestHandler();
  const res = await postMcp(
    handler,
    { jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: META_2026 } },
    { "MCP-Protocol-Version": MCP_PROTOCOL_2026, "Mcp-Method": "server/discover" },
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("mcp-session-id"), null);
  const json = (await res.json()) as { result: Record<string, unknown> };
  assert.deepEqual(json.result.supportedVersions, [MCP_PROTOCOL_2026]);
  assert.equal(json.result.cacheScope, "private");
  assert.equal(json.result.ttlMs, DEFAULT_LIST_TTL_MS);
});

test("tools/list 2026-07-28 devolve ferramentas em ordem fixa e cacheScope private", async () => {
  const handler = makeTestHandler();
  const headers = { "MCP-Protocol-Version": MCP_PROTOCOL_2026, "Mcp-Method": "tools/list" };
  const r1 = await postMcp(handler, { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: META_2026 } }, headers);
  const r2 = await postMcp(handler, { jsonrpc: "2.0", id: 2, method: "tools/list", params: { _meta: META_2026 } }, headers);

  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  const j1 = (await r1.json()) as { result: { tools: { name: string }[]; cacheScope: string; ttlMs: number } };
  const j2 = (await r2.json()) as { result: { tools: { name: string }[] } };

  assert.deepEqual(j1.result.tools.map((t) => t.name), [...FIXED_TOOL_ORDER]);
  assert.deepEqual(j2.result.tools.map((t) => t.name), [...FIXED_TOOL_ORDER]);
  assert.equal(j1.result.cacheScope, "private");
  assert.equal(j1.result.ttlMs, DEFAULT_LIST_TTL_MS);
});

test("rejeita headers 2026-07-28 ausentes ou divergentes (Mcp-Method/Mcp-Name/MCP-Protocol-Version)", async () => {
  const handler = makeTestHandler();

  const missingVersion = await postMcp(
    handler,
    { jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: META_2026 } },
    { "Mcp-Method": "server/discover" },
  );
  assert.equal(missingVersion.status, 400);

  const missingName = await postMcp(
    handler,
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_note", arguments: {}, _meta: META_2026 } },
    { "MCP-Protocol-Version": MCP_PROTOCOL_2026, "Mcp-Method": "tools/call" },
  );
  assert.equal(missingName.status, 400);

  const okCall = await postMcp(
    handler,
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_note", arguments: {}, _meta: META_2026 } },
    { "MCP-Protocol-Version": MCP_PROTOCOL_2026, "Mcp-Method": "tools/call", "Mcp-Name": "get_note" },
  );
  assert.equal(okCall.status, 200);
  const callJson = (await okCall.json()) as { result: Record<string, unknown> };
  assert.equal("ttlMs" in callJson.result, false);
  assert.equal("cacheScope" in callJson.result, false);
});

test("clientes legados 2025-11-25 continuam funcionando sem campos de cache 2026", async () => {
  const handler = makeTestHandler();
  const initRes = await postMcp(handler, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "legacy", version: "1.0" } },
  });
  assert.equal(initRes.status, 200);
  const initBody = await initRes.text();
  assert.match(initBody, /"protocolVersion":"2025-11-25"/);
  assert.doesNotMatch(initBody, /"cacheScope"/);

  const listRes = await postMcp(handler, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  assert.equal(listRes.status, 200);
  const listBody = await listRes.text();
  assert.match(listBody, /"search_notes"/);
  assert.doesNotMatch(listBody, /"ttlMs"/);
});

test("CORS preflight libera cabeçalhos Mcp-Method, Mcp-Name e MCP-Protocol-Version", async () => {
  const handler = makeTestHandler();
  const res = await handler.fetch(
    new Request("https://cerebrum.example.workers.dev/mcp", {
      method: "OPTIONS",
      headers: { Host: "cerebrum.example.workers.dev" },
    }),
  );
  assert.equal(res.status, 200);
  const allowHeaders = res.headers.get("access-control-allow-headers") ?? "";
  assert.match(allowHeaders, /Mcp-Method/i);
  assert.match(allowHeaders, /Mcp-Name/i);
  assert.match(allowHeaders, /MCP-Protocol-Version/i);
});
