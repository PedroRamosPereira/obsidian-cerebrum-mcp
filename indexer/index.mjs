// uso: node indexer/index.mjs <pasta-do-vault> [--frontmatter-mode=off|real|placebo] [--placebo-seed=42]
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { parseFrontmatter } from "./frontmatter.mjs";
import { assignNoteContexts, buildEmbedText, chunkEmbedHash, parseFrontmatterMode } from "./embed-context.mjs";

const cliArgs = process.argv.slice(2);
const VAULT = cliArgs.find((a) => !a.startsWith("--"));
const cliMode = cliArgs.find((a) => a.startsWith("--frontmatter-mode="))?.slice("--frontmatter-mode=".length);
const cliSeed = cliArgs.find((a) => a.startsWith("--placebo-seed="))?.slice("--placebo-seed=".length);
const FRONTMATTER_MODE = parseFrontmatterMode(cliMode ?? process.env.EMBED_FRONTMATTER_MODE);
const PLACEBO_SEED = cliSeed ?? process.env.EMBED_PLACEBO_SEED ?? "42";
const INDEX = "obsidian";
const MODEL = "@cf/google/embeddinggemma-2";
const INCLUDE = ["projetos", "estudos", "notas"]; // linkedin/ fica fora até você decidir
const MAX_TOK = 400, MIN_TOK = 40, BATCH = 16;
const { CLOUDFLARE_ACCOUNT_ID: ACC, CLOUDFLARE_API_TOKEN: TOKEN } = process.env;
const tok = (s) => Math.max(1, Math.round(s.length / 3.5));

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith(".md")) yield p;
  }
}

function chunk(body) {
  const secs = [];
  let cur = { title: "", lines: [] }, fence = false;
  for (const line of body.split("\n")) {
    if (/^```/.test(line)) fence = !fence;
    const h = !fence && line.match(/^#{1,3} (.+)/);
    if (h && cur.lines.join("").trim()) { secs.push(cur); cur = { title: "", lines: [] }; }
    if (h && !cur.title) cur.title = h[1].trim();
    cur.lines.push(line);
  }
  if (cur.lines.join("").trim()) secs.push(cur);

  const out = [];
  for (const s of secs) {
    let buf = "";
    for (const para of s.lines.join("\n").trim().split(/\n\s*\n/)) {
      if (buf && tok(buf + para) > MAX_TOK) { out.push({ title: s.title, text: buf.trim() }); buf = ""; }
      buf += para + "\n\n";
    }
    if (buf.trim()) out.push({ title: s.title, text: buf.trim() });
  }
  return out.reduce((acc, c) => {
    const prev = acc.at(-1);
    if (prev && tok(c.text) < MIN_TOK && tok(prev.text + c.text) <= MAX_TOK) prev.text += "\n" + c.text;
    else acc.push(c);
    return acc;
  }, []);
}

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

const notes = [];
for (const top of INCLUDE) {
  let files = [];
  try { files = [...walk(join(VAULT, top))]; } catch { continue; } // pasta pode não existir
  for (const file of files) {
    const path = relative(VAULT, file).split(sep).join("/");
    const parsed = parseFrontmatter(readFileSync(file, "utf8").replace(/\r\n/g, "\n"));
    notes.push({
      path,
      body: parsed.body,
      tags: parsed.tags,
      context: { aliases: parsed.aliases, projeto: parsed.projeto, tags: parsed.tags },
    });
  }
}

const noteContexts = assignNoteContexts(notes, FRONTMATTER_MODE, PLACEBO_SEED);
const chunks = [];
for (const note of notes) {
  const parts = note.path.split("/");
  const fmCtx = noteContexts.get(note.path);
  chunk(note.body).forEach((c, i) => {
    const embedText = buildEmbedText({ path: note.path, title: c.title, text: c.text }, fmCtx, FRONTMATTER_MODE);
    const metadata = {
      path: note.path,
      title: c.title,
      folder: parts[0],
      project: parts[0] === "projetos" && parts.length > 2 ? parts[1] : "-",
      tag: note.tags[0] ?? "-",
      text: c.text.slice(0, 6000),
    };
    chunks.push({
      path: note.path,
      i,
      embedText,
      hash: chunkEmbedHash(embedText, metadata),
      metadata,
    });
  });
}

const rows = [];
for (let i = 0; i < chunks.length; i += BATCH) {
  const batch = chunks.slice(i, i + BATCH);
  const vecs = await embed(batch.map((c) => c.embedText));
  batch.forEach((c, k) => {
    rows.push({
      id: createHash("sha1").update(`${c.path}#${c.i}`).digest("hex").slice(0, 32),
      values: vecs[k],
      metadata: c.metadata,
    });
  });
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

console.log(`${rows.length} chunks gravados, ${stale.length} removidos (frontmatter: ${FRONTMATTER_MODE})`);