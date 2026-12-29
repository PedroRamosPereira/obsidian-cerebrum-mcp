// uso: node indexer/index.mjs <pasta-do-vault>   (Node 20+, sem dependências)
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { embedText, readChunks, toRow } from "./lib.mjs";

const VAULT = process.argv[2];
const INDEX = "obsidian";
const MODEL = "@cf/google/embeddinggemma-2";
const INCLUDE = ["projetos", "estudos", "notas"]; // linkedin/ fica fora até você decidir
const BATCH = 16;
const { CLOUDFLARE_ACCOUNT_ID: ACC, CLOUDFLARE_API_TOKEN: TOKEN } = process.env;

async function embed(texts) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACC}/ai/run/${MODEL}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ input: texts }),
  });
  const j = await r.json();
  if (!j.success) throw new Error(JSON.stringify(j.errors));
  // o modelo devolve { data: [{ object, index, embedding: [...] }] }, um item por entrada, na ordem
  const vecs = j.result.data?.map((d) => d.embedding ?? d);
  if (vecs?.length !== texts.length || vecs[0]?.length !== 768)
    throw new Error("formato de embedding inesperado: " + JSON.stringify(j.result).slice(0, 300));
  return vecs;
}

if (!VAULT) throw new Error("uso: node indexer/index.mjs <pasta-do-vault>");
const chunks = readChunks(VAULT, INCLUDE);

const rows = [];
for (let i = 0; i < chunks.length; i += BATCH) {
  const batch = chunks.slice(i, i + BATCH);
  const vecs = await embed(batch.map(embedText));
  batch.forEach((c, k) => rows.push(toRow(c, vecs[k])));
}

// trava contra clone vazio: sem isso a limpeza abaixo apagaria o índice inteiro
if (!rows.length) throw new Error("nenhum chunk gerado, abortando");

// ponytail: um arquivo só; divida em lotes de 5.000 se o vault passar disso
writeFileSync("vectors.ndjson", rows.map((r) => JSON.stringify(r)).join("\n"));
execFileSync("npx", ["wrangler", "vectorize", "upsert", INDEX, "--file=vectors.ndjson"], { stdio: "inherit" });

// remove vetores de notas apagadas ou de chunks que deixaram de existir
const keep = new Set(rows.map((r) => r.id));
const stale = [];
let cursor;
do {
  const args = ["wrangler", "vectorize", "list-vectors", INDEX, "--count=1000", "--json"];
  if (cursor) args.push(`--cursor=${cursor}`);
  const out = JSON.parse(execFileSync("npx", args, { encoding: "utf8" })); // confira esse formato na 1ª execução
  for (const v of out.vectors ?? []) if (!keep.has(v.id ?? v)) stale.push(v.id ?? v);
  cursor = out.isTruncated ? out.nextCursor : undefined;
} while (cursor);
for (let i = 0; i < stale.length; i += 100)
  execFileSync("npx", ["wrangler", "vectorize", "delete-vectors", INDEX, "--ids", ...stale.slice(i, i + 100)], { stdio: "inherit" });

console.log(`${rows.length} chunks gravados, ${stale.length} removidos`);
