import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

export const NOTE_URI_TEMPLATE = "cerebrum://{+path}";

export interface VaultReadDeps {
  isAllowedPath: (path: string) => boolean;
  listPaths: () => Promise<string[]>;
  readRawNote: (path: string) => Promise<{ ok: true; text: string } | { ok: false; status: number }>;
}

export function noteUri(path: string): string {
  return `cerebrum://${path.split("/").map(encodeURIComponent).join("/")}`;
}

export function parseResourcePath(raw: string | string[] | undefined): string | null {
  const joined = Array.isArray(raw) ? raw.join("/") : raw;
  if (typeof joined !== "string" || !joined) return null;
  try {
    return decodeURIComponent(joined);
  } catch {
    return null;
  }
}

export function okProjectSlug(slug: string): boolean {
  const clean = slug.trim();
  return clean.length > 0 && clean !== "." && clean !== ".." && /^[a-z0-9][a-z0-9._-]*$/i.test(clean);
}

export function registerVaultResources(server: McpServer, deps: VaultReadDeps): void {
  server.registerResource(
    "vault-note",
    new ResourceTemplate(NOTE_URI_TEMPLATE, {
      list: async () => {
        const paths = await deps.listPaths();
        const visible = paths.filter((p) => deps.isAllowedPath(p)).sort((a, b) => a.localeCompare(b));
        return {
          resources: visible.map((p) => ({
            uri: noteUri(p),
            name: p,
            mimeType: "text/markdown",
          })),
        };
      },
    }),
    {
      title: "Nota do cofre",
      description: "Lê uma nota Markdown atual do cofre Obsidian no GitHub, respeitando pastas permitidas.",
      mimeType: "text/markdown",
    },
    async (uri, variables) => {
      const path = parseResourcePath(variables.path);
      if (!path || !deps.isAllowedPath(path)) {
        throw new Error(`Caminho não permitido: ${path ?? uri.href}`);
      }
      const res = await deps.readRawNote(path);
      if (!res.ok) {
        throw new Error(`GitHub respondeu ${res.status} para ${path}`);
      }
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/markdown",
            text: res.text,
          },
        ],
      };
    },
  );
}

export function registerVaultPrompts(server: McpServer): void {
  const slugSchema = z.object({
    slug: z.string().min(1).describe("Slug do projeto em projetos/<slug>/ (ex.: cerebrum-mcp)"),
  });

  server.registerPrompt(
    "resumir-projeto",
    {
      title: "Resumir projeto",
      description: "Lê visão geral, roadmap e log de projetos/<slug>/ e produz um resumo objetivo.",
      argsSchema: slugSchema,
    },
    ({ slug }) => {
      const s = slug.trim();
      if (!okProjectSlug(s)) throw new Error(`Slug de projeto inválido: ${slug}`);
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text:
                `Resuma o estado atual do projeto "${s}". ` +
                `Liste os arquivos em projetos/${s} (usando list_notes com folder "projetos/${s}") e leia ` +
                `projetos/${s}/${s}.md, projetos/${s}/roadmap.md e projetos/${s}/log.md ` +
                `(via get_note ou pelos recursos cerebrum://projetos/${s}/...). ` +
                `Entregue em português: objetivo, últimas atualizações do log, próximos passos do roadmap e bloqueios.`,
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "ideias-de",
    {
      title: "Ideias do projeto",
      description: "Lê projetos/<slug>/ideias-inovador.md e agrupa ideias por status.",
      argsSchema: slugSchema,
    },
    ({ slug }) => {
      const s = slug.trim();
      if (!okProjectSlug(s)) throw new Error(`Slug de projeto inválido: ${slug}`);
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text:
                `Leia projetos/${s}/ideias-inovador.md (via get_note ou recurso cerebrum://projetos/${s}/ideias-inovador.md) ` +
                `e liste as ideias do projeto "${s}" separadas em três grupos: ` +
                `1) aceitas aguardando aplicação (- [x] sem linha aplicada:), ` +
                `2) pendentes (- [ ]), e 3) já aplicadas (com linha aplicada:).`,
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "proximos-passos",
    {
      title: "Próximos passos do projeto",
      description: "Cruza roadmap.md e log.md de projetos/<slug>/ para propor as próximas ações.",
      argsSchema: slugSchema,
    },
    ({ slug }) => {
      const s = slug.trim();
      if (!okProjectSlug(s)) throw new Error(`Slug de projeto inválido: ${slug}`);
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text:
                `Leia projetos/${s}/roadmap.md e projetos/${s}/log.md ` +
                `(via get_note ou recursos cerebrum://projetos/${s}/roadmap.md e cerebrum://projetos/${s}/log.md). ` +
                `Proponha de 3 a 5 próximos passos concretos para "${s}" em ordem de prioridade, apontando dependências e riscos.`,
            },
          },
        ],
      };
    },
  );
}
