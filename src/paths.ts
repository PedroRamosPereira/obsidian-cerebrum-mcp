// Só nota (.md) pode ser lida ou escrita: nunca em pastas de ferramenta nem com travessia de caminho.
const BLOCKED = /(^|\/)(\.obsidian|\.claude|\.claudian|\.agents|\.git|\.github)(\/|$)/i;

export function okPath(p: string): boolean {
  return p.endsWith(".md") && !p.startsWith("/") && !p.includes("\\") && !BLOCKED.test(p) && p.split("/").every((s) => s && s !== "." && s !== "..");
}
