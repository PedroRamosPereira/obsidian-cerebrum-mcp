import { test } from "node:test";
import assert from "node:assert/strict";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import {
  NOTE_URI_TEMPLATE,
  noteUri,
  okProjectSlug,
  parseResourcePath,
  registerVaultPrompts,
  registerVaultResources,
} from "../src/resources-prompts.ts";
import { okReadPath, parseAllowedFolders } from "../src/paths.ts";

const NOTES: Record<string, string> = {
  "projetos/cerebrum-mcp/roadmap.md": "# Roadmap\nItem 1",
  "notas/café manhã.md": "# Café\nNota com acento e espaço.",
  "linkedin/rascunho.md": "# Privado\nFora da lista permitida.",
  ".obsidian/app.md": "# Interno",
  ".git/config.md": "# Interno",
};

const META_2026 = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "test-client", version: "1.0.0" },
};

function makeHandler(allowedReadFolders?: string) {
  return createMcpHandler(
    () => {
      const server = new McpServer({ name: "cerebrum", version: "1.0.0" });
      server.registerTool("get_note", { description: "tool principal" }, async () => ({
        content: [{ type: "text", text: "tool-ok" }],
      }));
      const allowed = parseAllowedFolders(allowedReadFolders);
      registerVaultResources(server, {
        isAllowedPath: (p) => okReadPath(p, allowed),
        listPaths: async () => Object.keys(NOTES),
        readRawNote: async (path) =>
          path in NOTES ? { ok: true, text: NOTES[path] } : { ok: false, status: 404 },
      });
      registerVaultPrompts(server);
      return server;
    },
    { route: "/mcp" },
  );
}

async function post2026(
  handler: ReturnType<typeof createMcpHandler>,
  method: string,
  params: Record<string, unknown> = {},
  mcpName?: string,
) {
  const headers: Record<string, string> = {
    Host: "cerebrum.example.workers.dev",
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": method,
  };
  if (mcpName) headers["Mcp-Name"] = mcpName;
  const req = new Request("https://cerebrum.example.workers.dev/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: META_2026 } }),
  });
  return handler.fetch(req);
}

test("helpers de URI, slug e ALLOWED_READ_FOLDERS", () => {
  assert.equal(noteUri("notas/café manhã.md"), "cerebrum://notas/caf%C3%A9%20manh%C3%A3.md");
  assert.equal(parseResourcePath("notas/caf%C3%A9%20manh%C3%A3.md"), "notas/café manhã.md");
  assert.equal(parseResourcePath("%ZZ"), null);

  assert.equal(okProjectSlug("cerebrum-mcp"), true);
  assert.equal(okProjectSlug("../secreto"), false);
  assert.equal(okProjectSlug("a/b"), false);
  assert.equal(okProjectSlug(""), false);

  const allowed = parseAllowedFolders("projetos, estudos, notas");
  assert.equal(okReadPath("projetos/cerebrum-mcp/roadmap.md", allowed), true);
  assert.equal(okReadPath("linkedin/rascunho.md", allowed), false);
  assert.equal(okReadPath(".obsidian/app.md", allowed), false);
});

test("resources/templates/list e resources/list respeitam okReadPath e ALLOWED_READ_FOLDERS", async () => {
  const handler = makeHandler("projetos,estudos,notas");

  const tplRes = await post2026(handler, "resources/templates/list");
  assert.equal(tplRes.status, 200);
  const tplJson = (await tplRes.json()) as { result: { resourceTemplates: { uriTemplate: string }[] } };
  assert.equal(tplJson.result.resourceTemplates[0]?.uriTemplate, NOTE_URI_TEMPLATE);

  const listRes = await post2026(handler, "resources/list");
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as { result: { resources: { uri: string; name: string }[] } };
  assert.deepEqual(
    listJson.result.resources.map((r) => r.name),
    ["notas/café manhã.md", "projetos/cerebrum-mcp/roadmap.md"],
  );
  assert.deepEqual(
    listJson.result.resources.map((r) => r.uri),
    ["cerebrum://notas/caf%C3%A9%20manh%C3%A3.md", "cerebrum://projetos/cerebrum-mcp/roadmap.md"],
  );
});

test("resources/read lê notas permitidas (com acento/espaço) e bloqueia travessia e pastas proibidas", async () => {
  const handler = makeHandler("projetos,estudos,notas");

  const okUri = "cerebrum://projetos/cerebrum-mcp/roadmap.md";
  const r1 = await post2026(handler, "resources/read", { uri: okUri }, okUri);
  assert.equal(r1.status, 200);
  const j1 = (await r1.json()) as { result: { contents: { text: string; mimeType: string }[] } };
  assert.equal(j1.result.contents[0]?.text, "# Roadmap\nItem 1");
  assert.equal(j1.result.contents[0]?.mimeType, "text/markdown");

  const accentUri = "cerebrum://notas/caf%C3%A9%20manh%C3%A3.md";
  const r2 = await post2026(handler, "resources/read", { uri: accentUri }, accentUri);
  assert.equal(r2.status, 200);
  const j2 = (await r2.json()) as { result: { contents: { text: string }[] } };
  assert.equal(j2.result.contents[0]?.text, "# Café\nNota com acento e espaço.");

  for (const badUri of [
    "cerebrum://linkedin/rascunho.md",
    "cerebrum://.obsidian/app.md",
    "cerebrum://projetos/a/..%2F..%2Flinkedin/rascunho.md",
    "cerebrum://projetos/cerebrum-mcp/nao-md.txt",
  ]) {
    const rb = await post2026(handler, "resources/read", { uri: badUri }, badUri);
    const jb = (await rb.json()) as { error?: { message: string } };
    assert.ok(jb.error, `Esperava erro para ${badUri}`);
    assert.match(jb.error.message, /Caminho não permitido/);
  }

  // %2e%2e é normalizado pelo parser URL dentro do host "projetos", sem escapar para linkedin/
  const dotUri = "cerebrum://projetos/%2e%2e/linkedin/rascunho.md";
  const rDot = await post2026(handler, "resources/read", { uri: dotUri }, dotUri);
  const jDot = (await rDot.json()) as { error?: { message: string }; result?: unknown };
  assert.ok(jDot.error);
  assert.equal(jDot.result, undefined);
});

test("prompts/list e prompts/get expõem atalhos do projeto e rejeitam slug malicioso", async () => {
  const handler = makeHandler("projetos,estudos,notas");

  const listRes = await post2026(handler, "prompts/list");
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as { result: { prompts: { name: string }[] } };
  assert.deepEqual(
    listJson.result.prompts.map((p) => p.name),
    ["resumir-projeto", "ideias-de", "proximos-passos"],
  );

  const getRes = await post2026(
    handler,
    "prompts/get",
    { name: "resumir-projeto", arguments: { slug: "cerebrum-mcp" } },
    "resumir-projeto",
  );
  assert.equal(getRes.status, 200);
  const getJson = (await getRes.json()) as { result: { messages: { content: { text: string } }[] } };
  assert.match(getJson.result.messages[0]?.content.text ?? "", /projetos\/cerebrum-mcp\/roadmap\.md/);

  const badRes = await post2026(
    handler,
    "prompts/get",
    { name: "ideias-de", arguments: { slug: "../.env" } },
    "ideias-de",
  );
  const badJson = (await badRes.json()) as { error?: { message: string } };
  assert.ok(badJson.error);
  assert.match(badJson.error.message, /Slug de projeto inválido/);
});

test("ferramentas principais continuam intactas para clientes legados 2025-11-25 sem suporte a resources/prompts", async () => {
  const handler = makeHandler("projetos,estudos,notas");
  const req = new Request("https://cerebrum.example.workers.dev/mcp", {
    method: "POST",
    headers: {
      Host: "cerebrum.example.workers.dev",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_note", arguments: {} } }),
  });
  const res = await handler.fetch(req);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /tool-ok/);
});
