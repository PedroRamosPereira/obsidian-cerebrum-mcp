import { execFileSync } from "node:child_process";
import { split } from "./frontmatter.mjs";

/**
 * Lê `updated:` ou `created:` do frontmatter YAML em formato `DD-MM-YYYY` ou `YYYY-MM-DD`
 * e devolve timestamp Unix em segundos (UTC), ou null se ausente/inválido.
 */
export function parseFrontmatterDate(rawText) {
  const { fm } = split(rawText);
  const raw =
    fm.match(/^updated:[ \t]*["']?([^"'\n#]+)["']?/m)?.[1]?.trim() ??
    fm.match(/^created:[ \t]*["']?([^"'\n#]+)["']?/m)?.[1]?.trim();
  if (!raw) return null;

  let iso = raw;
  const br = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (br) iso = `${br[3]}-${br[2]}-${br[1]}T00:00:00Z`;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) iso = `${raw}T00:00:00Z`;

  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
}

export function isFullGitHistory(vaultDir) {
  try {
    const out = execFileSync("git", ["-C", vaultDir, "rev-parse", "--is-shallow-repository"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out === "false";
  } catch {
    return false;
  }
}

export function noteUpdatedAt(vaultDir, relPath, rawText, mtimeMs, useGitHistory = false) {
  if (useGitHistory) {
    try {
      const ts = Number(
        execFileSync("git", ["--literal-pathspecs", "-C", vaultDir, "log", "-1", "--format=%ct", "--", relPath], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim(),
      );
      if (Number.isFinite(ts) && ts > 0) return ts;
    } catch {
      // cai para frontmatter/mtime
    }
  }
  return parseFrontmatterDate(rawText) ?? Math.floor(mtimeMs / 1000);
}
