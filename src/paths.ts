// Só nota (.md) pode ser lida ou escrita: nunca em pastas de ferramenta nem com travessia de caminho.
const BLOCKED = /(^|\/)(\.obsidian|\.claude|\.claudian|\.agents|\.git|\.github)(\/|$)/i;

export function okPath(p: string): boolean {
  return p.endsWith(".md") && !p.startsWith("/") && !p.includes("\\") && !BLOCKED.test(p) && p.split("/").every((s) => s && s !== "." && s !== "..");
}

// Converte ALLOWED_READ_FOLDERS ("projetos,estudos,notas") em lista normalizada.
// Vazio ou "*" desativa a restrição por pasta (mantém apenas okPath).
export function parseAllowedFolders(raw?: string): string[] | null {
  if (!raw || !raw.trim()) return null;
  const items = raw
    .split(",")
    .map((s) => s.trim().replace(/^\/+|\/+$/g, ""))
    .filter(Boolean);
  if (!items.length || items.includes("*")) return null;
  return items;
}

// Restringe leitura de conteúdo (get_note, get_links e recursos) a okPath e, quando configurado, apenas às pastas permitidas.
export function okReadPath(p: string, allowedFolders?: string[] | null): boolean {
  if (!okPath(p)) return false;
  if (allowedFolders == null) return true;
  return allowedFolders.some((folder) => p.startsWith(`${folder}/`));
}
