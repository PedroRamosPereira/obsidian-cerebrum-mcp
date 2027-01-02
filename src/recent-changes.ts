export type CommitDetail = {
  sha: string;
  date: string;
  message: string;
  files: { filename: string; status?: string }[];
};

export type NoteChange = {
  path: string;
  date: string;
  origin: "mcp" | "manual";
  status: string;
  message: string;
};

export function normalizeSince(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const candidate = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00.000Z` : s;
  const ms = Date.parse(candidate);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

export function normalizeFolderPrefix(folder?: string): string {
  if (!folder) return "";
  const clean = folder
    .split("/")
    .filter((seg) => seg && seg !== ".")
    .join("/");
  return clean ? `${clean}/` : "";
}

export function isMcpCommit(message: string): boolean {
  return message.trimStart().startsWith("mcp:");
}

// Espera commits em ordem decrescente de data (como devolve a API do GitHub) e mantém a alteração mais recente por nota.
export function summarizeChanges(
  commits: CommitDetail[],
  options: { folder?: string; isAllowed?: (path: string) => boolean } = {},
): NoteChange[] {
  const prefix = normalizeFolderPrefix(options.folder);
  const isAllowed = options.isAllowed ?? ((p: string) => p.endsWith(".md"));
  const seen = new Set<string>();
  const out: NoteChange[] = [];

  for (const commit of commits) {
    const firstLine = commit.message.split(/\r?\n/, 1)[0]?.trim() ?? "";
    const origin: "mcp" | "manual" = isMcpCommit(firstLine) ? "mcp" : "manual";
    for (const file of commit.files) {
      if (!isAllowed(file.filename)) continue;
      if (prefix && !file.filename.startsWith(prefix)) continue;
      if (seen.has(file.filename)) continue;
      seen.add(file.filename);
      out.push({
        path: file.filename,
        date: commit.date,
        origin,
        status: file.status ?? "modified",
        message: firstLine,
      });
    }
  }
  return out;
}

export function formatRecentChanges(changes: NoteChange[]): string {
  if (!changes.length) return "Nenhuma nota alterada no período.";
  return changes
    .map((c) => `- ${c.path} | ${c.date} | ${c.origin} | ${c.status} | ${c.message}`)
    .join("\n");
}
