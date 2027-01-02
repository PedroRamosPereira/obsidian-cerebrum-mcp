// Perguntas e respostas daqui são inventadas só para testar as contas; a avaliação real usa perguntas.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { paths, recall, reciprocalRank } from "./metrics.mjs";

const RUN = fileURLToPath(new URL("run.mjs", import.meta.url));
const results = (...ps) => ps.map((p) => `[0.812] ${p} > Título\ntexto`).join("\n\n---\n\n");

test("paths lê os caminhos na ordem, sem repetir a mesma nota", () => {
  assert.deepEqual(paths(results("notas/b c.md", "notas/a.md", "notas/b c.md")), ["notas/b c.md", "notas/a.md"]);
  assert.deepEqual(paths("Nenhum resultado."), []);
});

test("recall@5 olha só as 5 primeiras e divide pelo total esperado", () => {
  const found = ["a", "b", "c", "d", "e", "f"];
  assert.equal(recall(found, ["e"]), 1);
  assert.equal(recall(found, ["f"]), 0);
  assert.equal(recall(found, ["a", "f"]), 0.5);
});

test("reciprocalRank usa a primeira nota esperada", () => {
  assert.equal(reciprocalRank(["a", "b", "c"], ["c", "b"]), 0.5);
  assert.equal(reciprocalRank(["a"], ["z"]), 0);
});

// Worker falso: `answer` recebe os argumentos da ferramenta e devolve o result do JSON-RPC
async function evaluate(t, questions, answer, sse = false) {
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (req.headers.authorization !== "Bearer segredo") return res.writeHead(401).end("Unauthorized");
    const { id, params } = JSON.parse(body);
    const msg = JSON.stringify({ jsonrpc: "2.0", id, result: answer(params.arguments) });
    res.writeHead(200, { "Content-Type": sse ? "text/event-stream" : "application/json" });
    res.end(sse ? `event: message\ndata: ${msg}\n\n` : msg);
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const file = join(mkdtempSync(join(tmpdir(), "eval-")), "p.json");
  writeFileSync(file, JSON.stringify(questions));
  const p = spawn(process.execPath, [RUN, file], {
    env: { ...process.env, MCP_URL: `http://127.0.0.1:${server.address().port}/mcp`, MCP_TOKEN: "segredo" },
  });
  let out = "", err = "";
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => (err += d));
  const [status] = await once(p, "close");
  return { status, out, err };
}

const QUESTIONS = [
  { pergunta: "um", esperado: ["notas/a.md"] },
  { pergunta: "dois", esperado: ["notas/b.md"] },
];

for (const sse of [false, true])
  test(`run.mjs calcula as médias (${sse ? "SSE" : "JSON"})`, async (t) => {
    const { status, out, err } = await evaluate(t, QUESTIONS, ({ query, top_k }) => {
      assert.equal(top_k, 20);
      return { content: [{ type: "text", text: query === "um" ? results("notas/x.md", "notas/a.md") : "Nenhum resultado." }] };
    }, sse);
    assert.equal(status, 0, err);
    assert.match(out, /2 pergunta\(s\) {2}recall@5 0\.500 {2}MRR 0\.250/);
  });

test("run.mjs falha se a ferramenta falha ou se a lista é inválida, em vez de contar zero", async (t) => {
  const failed = await evaluate(t, QUESTIONS, () => ({ isError: true, content: [{ type: "text", text: "sem cota" }] }));
  assert.notEqual(failed.status, 0);
  assert.match(failed.err, /sem cota/);
  const invalid = await evaluate(t, [{ pergunta: "um", esperado: [] }], () => assert.fail());
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.err, /perguntas\.json/);
});
