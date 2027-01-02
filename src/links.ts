// Extração de wikilinks [[...]], resolução para caminhos do vault e cálculo de backlinks.

function stripCode(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const kept: string[] = [];
  let fence = "";

  for (const line of lines) {
    const m = line.match(/^\s*(`{3,}|~{3,})(.*)/);
    if (m) {
      const mark = m[1];
      const rest = m[2] ?? "";
      if (!fence) {
        if (mark[0] === "~" || !rest.includes("`")) {
          fence = mark;
          continue;
        }
      } else if (mark[0] === fence[0] && mark.length >= fence.length && !rest.trim()) {
        fence = "";
        continue;
      }
    }
    if (!fence) kept.push(line.replace(/`[^`\n]+`/g, ""));
  }
  return kept.join("\n");
}

export function extractWikilinks(markdown: string): string[] {
  const cleaned = stripCode(markdown);
  const re = /(!)?\[\[([^\[\]\n]+)\]\]/g;
  const seen = new Set<string>();
  const out: string[] = [];
  let match: RegExpExecArray | null;

  while ((match = re.exec(cleaned)) !== null) {
    if (match[1] === "!") continue; // ignora embeds ![[...]]
    const raw = match[2].split("|", 1)[0]?.split("#", 1)[0]?.trim() ?? "";
    if (!raw) continue; // ignora links internos só de cabeçalho [[#secao]]
    if (!seen.has(raw)) {
      seen.add(raw);
      out.push(raw);
    }
  }
  return out;
}

const dirOf = (p: string) => {
  const idx = p.lastIndexOf("/");
  return idx === -1 ? "" : p.slice(0, idx);
};

const baseNoExt = (p: string) => {
  const name = p.slice(p.lastIndexOf("/") + 1);
  return name.replace(/\.md$/i, "");
};

export function resolveWikilink(target: string, allPaths: string[], fromPath?: string): string | null {
  const norm = target.trim().replace(/^\/+/, "").replace(/\.md$/i, "");
  if (!norm) return null;
  const wantMd = `${norm}.md`;
  const wantLower = wantMd.toLowerCase();

  // 1. Caminho exato (ou case-insensitive)
  const exact = allPaths.find((p) => p === wantMd) ?? allPaths.find((p) => p.toLowerCase() === wantLower);
  if (exact) return exact;

  // 2. Relativo à pasta da nota de origem
  const fromDir = fromPath ? dirOf(fromPath) : "";
  if (fromDir) {
    const rel = `${fromDir}/${wantMd}`.toLowerCase();
    const sameDir = allPaths.find((p) => p.toLowerCase() === rel);
    if (sameDir) return sameDir;
  }

  // 3. Sufixo de caminho ou nome de arquivo (estilo Obsidian), priorizando mesma pasta/raiz
  const suffix = `/${wantLower}`;
  const candidates = allPaths.filter((p) => {
    const pl = p.toLowerCase();
    return norm.includes("/") ? pl.endsWith(suffix) : baseNoExt(pl) === norm.toLowerCase();
  });
  if (!candidates.length) return null;
  if (candidates.length === 1 || !fromPath) return candidates[0];

  const fromTop = fromPath.split("/")[0];
  return (
    candidates.find((p) => dirOf(p) === fromDir) ??
    candidates.find((p) => p.split("/")[0] === fromTop) ??
    candidates[0]
  );
}

export function prioritizeCandidates(
  targetPath: string,
  allPaths: string[],
  folder?: string,
  maxScan = 40,
): { candidates: string[]; total: number; truncated: boolean } {
  const cleanFolder = folder
    ? folder
        .split("/")
        .filter((s) => s && s !== ".")
        .join("/")
    : "";
  const prefix = cleanFolder ? `${cleanFolder}/` : "";
  const pool = allPaths.filter((p) => p !== targetPath && (!prefix || p.startsWith(prefix)));

  const targetDir = dirOf(targetPath);
  const targetTop = targetPath.split("/")[0];
  const rank = (p: string) => (dirOf(p) === targetDir ? 0 : p.split("/")[0] === targetTop ? 1 : 2);
  const sorted = [...pool].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const candidates = sorted.slice(0, maxScan);
  return { candidates, total: pool.length, truncated: pool.length > candidates.length };
}

export function findBacklinks(
  targetPath: string,
  notes: { path: string; body: string }[],
  allPaths: string[],
): string[] {
  const backlinks: string[] = [];
  for (const note of notes) {
    if (note.path === targetPath) continue;
    const links = extractWikilinks(note.body);
    if (links.some((t) => resolveWikilink(t, allPaths, note.path) === targetPath)) {
      backlinks.push(note.path);
    }
  }
  return backlinks.sort((a, b) => a.localeCompare(b));
}

export function formatLinksResult(params: {
  path: string;
  outgoing: { target: string; resolved: string | null }[];
  backlinks: string[];
  scanned: number;
  total: number;
  truncated: boolean;
}): string {
  const outLines = params.outgoing.length
    ? params.outgoing.map((l) => (l.resolved ? `- ${l.resolved} ([[${l.target}]])` : `- [[${l.target}]] (não encontrada)`))
    : ["- (nenhum)"];
  const backLines = params.backlinks.length ? params.backlinks.map((p) => `- ${p}`) : ["- (nenhum)"];
  const note = params.truncated
    ? `\n\nNota: varredura de backlinks limitada a ${params.scanned} de ${params.total} notas; informe \`folder\` para focar em uma pasta.`
    : "";
  return `Links de ${params.path}\n\n## Saída (wikilinks)\n${outLines.join("\n")}\n\n## Backlinks\n${backLines.join("\n")}${note}`;
}
