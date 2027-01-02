// uso: node indexer/index.mjs <pasta-do-vault> [--frontmatter-mode=off|real|placebo] [--placebo-seed=42]   (Node 20+, sem dependências)
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { parseFrontmatterMode } from "./embed-context.mjs";
import { buildFtsSql } from "./fts-export.mjs";
import { chunkId, embedText, readChunks, toRow } from "./lib.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const VAULT = args.find((a) => !a.startsWith("--"));
const MODE = parseFrontmatterMode(flag("frontmatter-mode") ?? process.env.EMBED_FRONTMATTER_MODE);
const SEED = flag("placebo-seed") ?? process.env.EMBED_PLACEBO_SEED ?? "42";
const INDEX = "obsidian";
const MODEL = "@cf/google/embeddinggemma-2";
const INCLUDE = ["projetos", "estudos", "notas"]; // linkedin/ fica fora até você decidir
const BATCH = 16;
const { CLOUDFLARE_ACCOUNT_ID: ACC, CLOUDFLARE_API_TOKEN: TOKEN, D1_DATABASE } = process.env;

const vectorize = (op, args, opts) => execFileSync("npx", ["wrangler", "vectorize", op, INDEX, ...args], opts);

function listIds() {
  const ids = [];
  let cursor;
  do {
    const args = ["--count=1000", "--json", ...(cursor ? [`--cursor=${cursor}`] : [])];
    const page = JSON.parse(vectorize("list-vectors", args, { encoding: "utf8" }));
    ids.push(...page.vectors.map((v) => v.id));
    cursor = page.isTruncated ? page.nextCursor : undefined;
  } while (cursor);
  return ids;
}

async function embed(texts) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACC}/ai/run/${MODEL}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ input: texts }),
  });
  if (!r.ok) throw new Error(`Workers AI respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = await r.json();
  if (!j.success) throw new Error(JSON.stringify(j.errors));
  // o modelo devolve { data: [{ object, index, embedding: [...] }] }, um item por entrada, na ordem
  const vecs = j.result?.data?.map((d) => d?.embedding ?? d);
  if (!Array.isArray(vecs) || vecs.length !== texts.length || !vecs.every((v) => Array.isArray(v) && v.length === 768))
    throw new Error("formato de embedding inesperado: " + JSON.stringify(j.result).slice(0, 300));
  return vecs;
}

if (!VAULT) throw new Error("uso: node indexer/index.mjs <pasta-do-vault>");
// por ID: trechos idênticos na mesma nota viram um vetor só
const chunks = new Map(readChunks(VAULT, INCLUDE, { mode: MODE, seed: SEED }).map((c) => [chunkId(MODEL, c), c]));

// trava contra clone vazio: sem isso a limpeza abaixo apagaria o índice inteiro
if (!chunks.size) throw new Error("nenhum chunk gerado, abortando");

const existing = new Set(listIds());
const fresh = [...chunks].filter(([id]) => !existing.has(id));
const stale = [...existing].filter((id) => !chunks.has(id));

const rows = [];
for (let i = 0; i < fresh.length; i += BATCH) {
  const batch = fresh.slice(i, i + BATCH);
  const vecs = await embed(batch.map(([, c]) => embedText(c)));
  batch.forEach(([id, c], k) => rows.push(toRow(id, c, vecs[k])));
}

if (rows.length) {
  // ponytail: um arquivo só; divida em lotes de 5.000 se houver mais chunks novos que isso de uma vez
  writeFileSync("vectors.ndjson", rows.map((r) => JSON.stringify(r)).join("\n"));
  vectorize("upsert", ["--file=vectors.ndjson"], { stdio: "inherit" });
}

// só depois de gravar: se algo acima falhar, os vetores antigos continuam respondendo à busca
for (let i = 0; i < stale.length; i += 100)
  vectorize("delete-vectors", ["--ids", ...stale.slice(i, i + 100)], { stdio: "inherit" });

// Opcional, e por último: uma falha no D1 não atrapalha o índice do Vectorize.
// Compara com o que o D1 já tem, então a primeira execução grava tudo e uma falha é recuperada na seguinte.
if (D1_DATABASE) {
  const d1 = (args, opts) => execFileSync("npx", ["wrangler", "d1", "execute", D1_DATABASE, "--remote", "--yes", ...args], opts);
  const [{ results }] = JSON.parse(d1(["--json", "--command=SELECT id FROM chunks"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
  const saved = new Set(results.map((r) => r.id));
  const missing = [...chunks].filter(([id]) => !saved.has(id)).map(([id, c]) => toRow(id, c));
  const gone = [...saved].filter((id) => !chunks.has(id));
  if (missing.length || gone.length) {
    writeFileSync("chunks.sql", buildFtsSql(missing, gone));
    d1(["--file=chunks.sql"], { stdio: "inherit" });
  }
  console.log(`D1: ${missing.length} chunks gravados, ${gone.length} removidos`);
}

console.log(`${rows.length} chunks novos gravados, ${chunks.size - rows.length} sem mudança, ${stale.length} removidos (frontmatter: ${MODE})`);
