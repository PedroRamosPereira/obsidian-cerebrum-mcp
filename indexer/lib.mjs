// Parte do indexador que não usa rede: ler o vault, cortar as notas e montar os vetores.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { parse, parseFrontmatter, tagMetadata } from "./frontmatter.mjs";
import { assignNoteContexts, formatFrontmatterContext } from "./embed-context.mjs";
import { isFullGitHistory, noteUpdatedAt } from "./dates.mjs";

const MAX_TOK = 400, MIN_TOK = 40;
const tok = (s) => Math.max(1, Math.round(s.length / 3.5));

// As mesmas pastas que okPath() bloqueia no Worker: aqui elas também não entram no índice.
const SKIP_DIRS = new Set([".obsidian", ".claude", ".claudian", ".agents", ".git", ".github"]);

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && SKIP_DIRS.has(e.name.toLowerCase())) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile() && e.name.endsWith(".md")) yield p;
  }
}

// Devolve a marca da cerca de código ainda aberta depois desta linha, ou "" fora de bloco.
// ``` ou ~~~; só fecha com o mesmo caractere, no mesmo tamanho ou maior, sem texto depois
function nextFence(fence, line) {
  const [, mark, rest] = line.match(/^(`{3,}|~{3,})(.*)/) ?? [];
  if (mark && !fence) return mark[0] === "~" || !rest.includes("`") ? mark : "";
  return mark?.startsWith(fence) && !rest.trim() ? "" : fence;
}

// Linha em branco separa parágrafos, menos dentro de bloco de código.
function paragraphs(lines) {
  const paras = [];
  let cur = [], fence = "";
  for (const line of lines) {
    fence = nextFence(fence, line);
    if (fence || line.trim()) cur.push(line);
    else if (cur.length) { paras.push(cur.join("\n")); cur = []; }
  }
  if (cur.length) paras.push(cur.join("\n"));
  return paras;
}

export function chunk(body) {
  const secs = [];
  let cur = { title: "", lines: [] }, fence = "";
  for (const line of body.split("\n")) {
    fence = nextFence(fence, line);
    const h = !fence && line.match(/^#{1,3} (.+)/);
    if (h && cur.lines.join("").trim()) { secs.push(cur); cur = { title: "", lines: [] }; }
    if (h && !cur.title) cur.title = h[1].trim();
    cur.lines.push(line);
  }
  if (cur.lines.join("").trim()) secs.push(cur);

  const out = [];
  for (const s of secs) {
    let buf = "";
    for (const para of paragraphs(s.lines)) {
      if (buf && tok(buf + para) > MAX_TOK) { out.push({ title: s.title, text: buf.trim() }); buf = ""; }
      buf += para + "\n\n";
    }
    if (buf.trim()) out.push({ title: s.title, text: buf.trim() });
  }
  return out.reduce((acc, c) => {
    const prev = acc.at(-1);
    if (prev && tok(c.text) < MIN_TOK && tok(prev.text + c.text) <= MAX_TOK) prev.text += "\n\n" + c.text;
    else acc.push(c);
    return acc;
  }, []);
}

export function readChunks(vault, include, { mode = "off", seed } = {}) {
  // pasta ausente viraria "notas apagadas" e os vetores dela sairiam do índice
  const missing = include.filter((top) => !statSync(join(vault, top), { throwIfNoEntry: false })?.isDirectory());
  if (missing.length) throw new Error(`pasta(s) de INCLUDE ausente(s) no vault: ${missing.join(", ")}. Nada foi gravado nem apagado.`);
  const useGitHistory = isFullGitHistory(vault);
  const notes = [];
  for (const top of include) {
    for (const file of walk(join(vault, top))) {
      const path = relative(vault, file).split(sep).join("/");
      const raw = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
      const { body, tags } = parse(raw);
      const updatedAt = noteUpdatedAt(vault, path, raw, statSync(file).mtimeMs, useGitHistory);
      const { aliases, projeto, tags: allTags } = parseFrontmatter(raw);
      notes.push({ path, tags, updatedAt, body, context: { aliases, projeto, tags: allTags } });
    }
  }
  const contexts = assignNoteContexts(notes, mode, seed);
  return notes.flatMap(({ path, tags, updatedAt, body }) => {
    const context = formatFrontmatterContext(contexts.get(path)); // "" no modo off
    return chunk(body).map((c) => ({ path, tags, updatedAt, ...(context && { context }), ...c }));
  });
}

// c.context (campos do frontmatter) só existe com EMBED_FRONTMATTER_MODE real ou placebo, e não vai para metadata.text.
export const embedText = (c) => `title: ${c.path} > ${c.title || "none"} | ${c.context ? `${c.context} | ` : ""}text: ${c.text}`;

// O ID muda quando o conteúdo muda. Se embedText ou toRow mudarem de formato, aumente FORMAT,
// senão os vetores antigos parecem atuais e não são refeitos.
const FORMAT = 2; // 2: tag2, tag3, tags e updated_at nos metadados
export const chunkId = (model, c) =>
  createHash("sha256").update(JSON.stringify([FORMAT, model, c.path, c.title, c.tags, c.text, ...(c.context ? [c.context] : [])])).digest("hex").slice(0, 32);

// Vectorize limita metadados a 10 KiB (10.240 bytes) por vetor; evita corte em UTF-8 e escape JSON.
function fitText(meta, text, maxBytes = 10240) {
  const chars = Array.from(text).slice(0, 6000);
  let lo = 0, hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (Buffer.byteLength(JSON.stringify({ ...meta, text: chars.slice(0, mid).join("") }), "utf8") <= maxBytes) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join("");
}

export function toRow(id, c, values) {
  const parts = c.path.split("/");
  const meta = {
    path: c.path,
    title: c.title,
    folder: parts[0],
    project: parts[0] === "projetos" && parts.length > 2 ? parts[1] : "-",
    ...tagMetadata(c.tags),
    ...(c.updatedAt && { updated_at: c.updatedAt }),
  };
  return { id, values, metadata: { ...meta, text: fitText(meta, c.text) } };
}
