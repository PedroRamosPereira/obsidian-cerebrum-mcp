// uso: node --test eval/metrics.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareResults, computeMetrics, extractPaths, parseMcpText, validateDataset } from "./metrics.mjs";

test("validateDataset aceita formato válido e filtros opcionais", () => {
  const res = validateDataset([
    { pergunta: "Onde está a infra?", esperado: ["projetos/a/a.md"], folder: "projetos" },
  ]);
  assert.equal(res.valid, true);
  assert.deepEqual(res.errors, []);
});

test("validateDataset rejeita dataset vazio e campos inválidos", () => {
  assert.equal(validateDataset([]).valid, false);
  const res = validateDataset([{ pergunta: "", esperado: ["sem-md.txt"], tag: "" }]);
  assert.equal(res.valid, false);
  assert.equal(res.errors.length, 3);
});

test("extractPaths lê caminhos na ordem e remove duplicatas de múltiplos chunks", () => {
  const txt = [
    "[0.910] projetos/a/a.md > Título 1",
    "texto 1",
    "",
    "---",
    "",
    "[0.850] projetos/a/a.md > Título 2",
    "texto 2",
    "",
    "---",
    "",
    "[0.720] notas/b.md > Outro",
    "texto 3",
  ].join("\n");
  assert.deepEqual(extractPaths(txt), ["projetos/a/a.md", "notas/b.md"]);
});

test("parseMcpText lê resposta JSON e resposta SSE", () => {
  const json = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "ok-json" }] } });
  assert.equal(parseMcpText(json, "application/json"), "ok-json");

  const sse = `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "ok-sse" }] } })}\n\n`;
  assert.equal(parseMcpText(sse, "text/event-stream"), "ok-sse");
});

test("computeMetrics calcula recall@5, recall@10, recall@20 e MRR", () => {
  const res = computeMetrics([
    { pergunta: "q1", esperado: ["a.md"], encontrados: ["a.md", "b.md"] }, // rank 1 -> rr=1
    { pergunta: "q2", esperado: ["c.md"], encontrados: ["1.md", "2.md", "3.md", "4.md", "5.md", "c.md"] }, // rank 6 -> rr=1/6
    { pergunta: "q3", esperado: ["z.md"], encontrados: ["1.md", "2.md"] }, // miss -> rr=0
  ]);
  assert.equal(res.total, 3);
  assert.equal(res.recall5, 0.3333);
  assert.equal(res.recall10, 0.6667);
  assert.equal(res.recall20, 0.6667);
  assert.equal(res.failureRate20, 0.3333);
  assert.equal(res.mrr, Number(((1 + 1 / 6) / 3).toFixed(4)));
});

test("compareResults calcula deltas contra resultado anterior", () => {
  const diff = compareResults(
    { recall5: 0.8, recall10: 0.9, recall20: 1.0, mrr: 0.75 },
    { date: "2026-12-19", recall5: 0.6, recall10: 0.8, recall20: 0.9, mrr: 0.5 },
  );
  assert.deepEqual(diff, {
    previousDate: "2026-12-19",
    recall5: 0.2,
    recall10: 0.1,
    recall20: 0.1,
    mrr: 0.25,
  });
});
