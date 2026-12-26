// uso: MCP_URL=https://.../mcp MCP_TOKEN=... npm run eval
// validação offline: node eval/run.mjs --validate
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { compareResults, computeMetrics, extractPaths, parseMcpText, validateDataset } from "./metrics.mjs";

const args = process.argv.slice(2);
const validateOnly = args.includes("--validate") || args.includes("--dry-run");
const datasetPath = resolve(args.find((a) => a.startsWith("--dataset="))?.slice(10) ?? "eval/perguntas.json");
const resultsDir = resolve(args.find((a) => a.startsWith("--out-dir="))?.slice(10) ?? "eval/resultados");

const raw = JSON.parse(readFileSync(datasetPath, "utf8"));
const validation = validateDataset(raw);
if (!validation.valid) {
  console.error("Dataset inválido:");
  for (const err of validation.errors) console.error(`- ${err}`);
  process.exit(1);
}

if (validateOnly) {
  console.log(`Dataset válido: ${raw.length} pergunta(s) em ${datasetPath}.`);
  process.exit(0);
}

const mcpUrl = process.env.MCP_URL;
const mcpToken = process.env.MCP_TOKEN;
if (!mcpUrl || !mcpToken) {
  console.error("Defina MCP_URL e MCP_TOKEN para executar a avaliação contra o Worker (ou use --validate para checar o JSON).");
  process.exit(1);
}

async function callSearchNotes(item, id) {
  const toolArgs = { query: item.pergunta, top_k: 20 };
  if (item.project) toolArgs.project = item.project;
  if (item.folder) toolArgs.folder = item.folder;
  if (item.tag) toolArgs.tag = item.tag;

  const res = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${mcpToken}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "search_notes", arguments: toolArgs },
    }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} em search_notes: ${body.slice(0, 200)}`);
  return parseMcpText(body, res.headers.get("content-type") ?? "");
}

function loadPreviousResult(dir, todayName) {
  let files = [];
  try {
    files = readdirSync(dir)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f !== todayName)
      .sort();
  } catch {
    return null;
  }
  const last = files.at(-1);
  if (!last) return null;
  try {
    return JSON.parse(readFileSync(join(dir, last), "utf8"));
  } catch {
    return null;
  }
}

const entries = [];
for (let i = 0; i < raw.length; i++) {
  const item = raw[i];
  const output = await callSearchNotes(item, i + 1);
  entries.push({
    pergunta: item.pergunta,
    esperado: item.esperado,
    encontrados: extractPaths(output),
  });
}

const date = new Date().toISOString().slice(0, 10);
const outName = `${date}.json`;
const outPath = join(resultsDir, outName);
const metrics = computeMetrics(entries);
const previous = loadPreviousResult(resultsDir, outName);
const diff = compareResults(metrics, previous);

mkdirSync(dirname(outPath), { recursive: true });
const report = { date, ...metrics, ...(diff ? { diff } : {}) };
writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");

const fmt = (n) => `${(n * 100).toFixed(1)}%`;
const fmtDelta = (d) => `${d >= 0 ? "+" : ""}${(d * 100).toFixed(1)} pp`;

console.log(`Avaliação (${date}) — ${metrics.total} pergunta(s)`);
console.log(`recall@5:  ${fmt(metrics.recall5)}${diff ? ` (${fmtDelta(diff.recall5)} vs ${diff.previousDate})` : ""}`);
console.log(`recall@10: ${fmt(metrics.recall10)}${diff ? ` (${fmtDelta(diff.recall10)})` : ""}`);
console.log(`recall@20: ${fmt(metrics.recall20)} | falha@20: ${fmt(metrics.failureRate20)}${diff ? ` (${fmtDelta(diff.recall20)})` : ""}`);
console.log(`MRR:       ${metrics.mrr.toFixed(4)}${diff ? ` (${diff.mrr >= 0 ? "+" : ""}${diff.mrr.toFixed(4)})` : ""}`);
console.log(`Salvo em:  ${outPath}`);
