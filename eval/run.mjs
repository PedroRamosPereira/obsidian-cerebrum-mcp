// uso: MCP_URL=https://<worker>/mcp MCP_TOKEN=... npm run eval
// Faz cada pergunta de perguntas.json ao search_notes do Worker e calcula recall@5 e MRR por nota. Só lê o índice.
import { readFileSync } from "node:fs";
import { mean, paths, recall, reciprocalRank } from "./metrics.mjs";

const { MCP_URL, MCP_TOKEN } = process.env;
if (!MCP_URL || !MCP_TOKEN) throw new Error("defina MCP_URL (terminando em /mcp) e MCP_TOKEN");

const questions = JSON.parse(readFileSync(process.argv[2] ?? new URL("perguntas.json", import.meta.url), "utf8"));
const valid = (q) => q?.pergunta?.trim?.() && Array.isArray(q.esperado) && q.esperado.length > 0;
if (!Array.isArray(questions) || !questions.length || !questions.every(valid))
  throw new Error('perguntas.json deve ser uma lista não vazia de { "pergunta": "...", "esperado": ["pasta/nota.md"] }');

async function search(query) {
  const r = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${MCP_TOKEN}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    // 20 é o máximo do search_notes; vários trechos podem ser da mesma nota
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_notes", arguments: { query, top_k: 20 } } }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`o Worker respondeu ${r.status}: ${body.slice(0, 200)}`);
  // a resposta vem como JSON puro ou como evento SSE ("data: {...}")
  const msg = JSON.parse(r.headers.get("content-type")?.includes("event-stream") ? body.match(/^data: ?(\{.*)$/m)?.[1] ?? "{}" : body);
  const text = msg.result?.content?.[0]?.text;
  if (msg.error || msg.result?.isError || typeof text !== "string")
    throw new Error(`search_notes falhou: ${msg.error?.message ?? text ?? body.slice(0, 200)}`);
  return paths(text);
}

const recalls = [], ranks = [];
for (const { pergunta, esperado } of questions) {
  const found = await search(pergunta);
  recalls.push(recall(found, esperado));
  ranks.push(reciprocalRank(found, esperado));
  console.log(`recall@5 ${recalls.at(-1).toFixed(2)}  RR ${ranks.at(-1).toFixed(2)}  ${pergunta}`);
}
console.log(`\n${questions.length} pergunta(s)  recall@5 ${mean(recalls).toFixed(3)}  MRR ${mean(ranks).toFixed(3)}`);
