import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDispatchRequest, DISPATCH_EVENT_TYPE } from "../src/dispatch.ts";

test("buildDispatchRequest retorna null quando desativado ou repo inválido", () => {
  assert.equal(buildDispatchRequest({ githubApi: "https://api.github.com", token: "tok", path: "notas/a.md" }), null);
  assert.equal(
    buildDispatchRequest({ githubApi: "https://api.github.com", dispatchRepo: "invalido", token: "tok", path: "notas/a.md" }),
    null,
  );
  assert.equal(
    buildDispatchRequest({ githubApi: "https://api.github.com", dispatchRepo: "o/r", token: "", path: "notas/a.md" }),
    null,
  );
});

test("buildDispatchRequest monta POST /dispatches com event_type vault-updated", () => {
  const req = buildDispatchRequest({
    githubApi: "https://api.github.com/",
    dispatchRepo: "PedroRamosPereira/obsidian-cerebrum-mcp",
    token: "tok-test",
    path: "projetos/cerebrum-mcp/log.md",
  });
  assert.ok(req);
  assert.equal(req.url, "https://api.github.com/repos/PedroRamosPereira/obsidian-cerebrum-mcp/dispatches");
  assert.equal(req.init.method, "POST");
  assert.deepEqual(JSON.parse(String(req.init.body)), {
    event_type: DISPATCH_EVENT_TYPE,
    client_payload: { path: "projetos/cerebrum-mcp/log.md", source: "mcp" },
  });
});
