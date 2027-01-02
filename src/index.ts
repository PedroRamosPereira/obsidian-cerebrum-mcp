import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { formatRecentChanges, normalizeSince, summarizeChanges, type CommitDetail } from "./recent-changes.js";
import { okPath, okReadPath, parseAllowedFolders } from "./paths.js";
import { authenticate, READ_ONLY_ERROR } from "./auth.js";
import { applyBoost, isBoostEnabled, parseFolderWeights } from "./boost.js";
import { buildDispatchRequest } from "./dispatch.js";
import { fuseRrf, isHybridEnabled, searchFts, type HybridCandidate } from "./hybrid.js";
import { applyRerank, buildRerankContexts, isRerankEnabled, RERANK_MODEL, type RerankResponse } from "./rerank.js";
import { registerVaultPrompts, registerVaultResources } from "./resources-prompts.js";
import { buildCacheHints } from "./mcp-config.js";
import { hasTag, mergeTagMatches, parseTagSlots } from "./tags.js";
import { TOOL_ANNOTATIONS } from "./annotations.js";
import { extractWikilinks, findBacklinks, formatLinksResult, prioritizeCandidates, resolveWikilink } from "./links.js";

const MODEL = "@cf/google/embeddinggemma-2";
const CANDIDATES = 20; // quantos trechos buscar quando algo reordena depois (híbrida, rerank, boost); é também o máximo de top_k
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

const gh = (path: string, accept: string, init: RequestInit = {}) =>
  fetch(`${env.GITHUB_API}/repos/${env.GITHUB_REPO}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: accept, "User-Agent": "cerebrum-mcp" },
  });

const J = "application/vnd.github+json";
const fail = (t: string) => ({ isError: true, ...text(t) });

// ALLOWED_READ_FOLDERS limita de quais pastas o conteúdo das notas pode sair; escrita usa só okPath
const canRead = (p: string) => okReadPath(p, parseAllowedFolders(env.ALLOWED_READ_FOLDERS));

const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/"); // há nomes com espaço e acento
const b64 = (s: string) => btoa(Array.from(new TextEncoder().encode(s), (b) => String.fromCharCode(b)).join(""));
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), (c) => c.charCodeAt(0)));

async function current(path: string) {
  const r = await gh(`contents/${enc(path)}?ref=${env.GITHUB_REF}`, J);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub respondeu ${r.status} ao ler ${path}`);
  const j = (await r.json()) as { type?: string; encoding?: string; content?: string; sha?: string } | unknown[];
  if (Array.isArray(j) || j.type !== "file" || j.encoding !== "base64" || typeof j.content !== "string" || !j.sha)
    throw new Error(`Conteúdo não suportado ao ler ${path} (pasta ou arquivo > 1 MB).`);
  return { body: unb64(j.content), sha: j.sha };
}

// Avisa a Action de indexação, se INDEX_DISPATCH_REPO estiver definido. A nota já foi gravada: nada aqui vira erro.
async function requestReindex(path: string) {
  const req = buildDispatchRequest({
    githubApi: env.GITHUB_API,
    dispatchRepo: env.INDEX_DISPATCH_REPO,
    token: env.INDEX_DISPATCH_TOKEN ?? env.GH_TOKEN,
    path,
  });
  if (!req) return "O índice de busca atualiza na próxima execução da Action.";
  try {
    const r = await fetch(req.url, req.init);
    return r.ok
      ? "A atualização do índice de busca foi pedida e leva alguns minutos."
      : `Aviso: não deu para pedir a atualização do índice (HTTP ${r.status}); ela acontece na próxima execução agendada.`;
  } catch {
    return "Aviso: erro de rede ao pedir a atualização do índice; ela acontece na próxima execução agendada.";
  }
}

// commit direto na branch; o sha faz o GitHub recusar (409/422) se a nota mudou desde a leitura
async function commit(path: string, content: string, sha: string | undefined, msg: string) {
  const r = await gh(`contents/${enc(path)}`, J, {
    method: "PUT",
    body: JSON.stringify({ message: `mcp: ${msg}`, content: b64(content), branch: env.GITHUB_REF, ...(sha ? { sha } : {}) }),
  });
  if (!r.ok) return fail(`GitHub respondeu ${r.status} ao gravar ${path}: ${(await r.text()).slice(0, 200)}`);
  const j = (await r.json()) as { commit: { html_url: string } };
  return text(`Commit feito: ${j.commit.html_url}\n${await requestReindex(path)}`);
}

function createServer(readOnly = false) {
  const server = new McpServer(
    { name: "cerebrum", version: "1.0.0" },
    { cacheHints: buildCacheHints(env) },
  );

  server.registerTool(
    "search_notes",
    {
      description:
        "Busca semântica no vault, em linguagem natural. Filtros opcionais: project (slug em projetos/), folder (projetos, estudos, notas) e tag (uma das três primeiras tags da nota).",
      annotations: TOOL_ANNOTATIONS.search_notes,
      inputSchema: {
        query: z.string(),
        project: z.string().optional(),
        folder: z.string().optional(),
        tag: z.string().optional(),
        top_k: z.number().int().min(1).max(20).optional(),
      },
    },
    async ({ query, project, folder, tag, top_k }) => {
      const limit = top_k ?? 8;
      const useHybrid = isHybridEnabled(env.ENABLE_HYBRID, Boolean(env.DB));
      const useRerank = isRerankEnabled(env.ENABLE_RERANK);
      const useBoost = isBoostEnabled(env.ENABLE_BOOST);
      const emb: any = await env.AI.run(MODEL as any, { input: [`task: search result | query: ${query}`] });
      const filter = Object.fromEntries(
        Object.entries({ project, folder }).filter(([, v]) => v),
      ) as Record<string, string>;
      const wanted = useHybrid || useRerank || useBoost ? CANDIDATES : limit;
      const search = async (topK: number, extra: Record<string, string> = {}) => {
        const f = { ...filter, ...extra };
        const res = await env.VECTORIZE.query(emb.data[0].embedding ?? emb.data[0], {
          topK,
          returnMetadata: "all",
          ...(Object.keys(f).length ? { filter: f } : {}),
        });
        return res.matches;
      };

      const ftsPromise = useHybrid ? searchFts(env.DB, query, { project, folder, tag }, wanted) : Promise.resolve([]);

      let matches: HybridCandidate[];
      if (!tag) matches = await search(wanted);
      else {
        // o filtro do Vectorize compara um campo por vez: uma consulta para cada posição de tag
        const slots = parseTagSlots(env.TAG_METADATA_SLOTS);
        const lists = await Promise.all(
          slots
            ? slots.map((slot) => search(wanted, { [slot]: tag }))
            : [search(wanted, { tag }), search(50).then((all) => all.filter((m) => hasTag(m.metadata, tag)))],
        );
        matches = mergeTagMatches(lists, wanted);
      }

      const ftsMatches = await ftsPromise;
      if (ftsMatches.length) matches = fuseRrf(matches, ftsMatches, { topK: wanted });

      if (useRerank && matches.length > 1) {
        try {
          const ranked = (await env.AI.run(RERANK_MODEL as any, {
            query,
            contexts: buildRerankContexts(matches),
            top_k: matches.length,
          } as any)) as RerankResponse;
          matches = applyRerank(matches, ranked, matches.length);
        } catch (e) {
          console.error("rerank falhou, mantendo a ordem da busca:", e);
        }
      }

      if (useBoost) {
        const recencyWeight = Number(env.BOOST_RECENCY_WEIGHT || 0.05);
        matches = applyBoost(matches, {
          topK: matches.length,
          folderWeights: parseFolderWeights(env.BOOST_FOLDER_WEIGHTS),
          recencyWeight: Number.isFinite(recencyWeight) ? recencyWeight : 0.05,
        });
      }

      return text(
        matches
          .slice(0, limit)
          .map((m) => `[${m.score.toFixed(3)}] ${m.metadata?.path} > ${m.metadata?.title}\n${m.metadata?.text}`)
          .join("\n\n---\n\n") || "Nenhum resultado.",
      );
    },
  );

  server.registerTool(
    "get_note",
    {
      description: "Lê uma nota inteira, sempre atual, direto do GitHub. Exemplo de path: pasta/nota.md",
      annotations: TOOL_ANNOTATIONS.get_note,
      inputSchema: { path: z.string() },
    },
    async ({ path }) => {
      if (!canRead(path)) return fail(`Caminho não permitido: ${path}`);
      const r = await gh(`contents/${enc(path)}?ref=${env.GITHUB_REF}`, "application/vnd.github.raw+json");
      return r.ok ? text(await r.text()) : { isError: true, ...text(`GitHub respondeu ${r.status} para ${path}`) };
    },
  );

  server.registerTool(
    "get_links",
    {
      description:
        "Devolve os wikilinks ([[...]]) de saída de uma nota e os backlinks (notas que citam esta nota). Opcional: informe `folder` para focar a busca de backlinks.",
      annotations: TOOL_ANNOTATIONS.get_links,
      inputSchema: {
        path: z.string(),
        folder: z.string().optional(),
      },
    },
    async ({ path, folder }) => {
      if (!canRead(path)) return fail(`Caminho não permitido: ${path}`);
      const [noteRes, treeRes] = await Promise.all([
        gh(`contents/${enc(path)}?ref=${env.GITHUB_REF}`, "application/vnd.github.raw+json"),
        gh(`git/trees/${env.GITHUB_REF}?recursive=1`, J),
      ]);
      if (!noteRes.ok) return fail(`GitHub respondeu ${noteRes.status} para ${path}`);
      if (!treeRes.ok) return fail(`GitHub respondeu ${treeRes.status} ao listar árvore.`);

      const body = await noteRes.text();
      const { tree } = (await treeRes.json()) as { tree: { path: string; type: string }[] };
      const allPaths = tree.filter((t) => t.type === "blob" && okPath(t.path)).map((t) => t.path);

      const outgoing = extractWikilinks(body).map((target) => ({
        target,
        resolved: resolveWikilink(target, allPaths, path),
      }));

      const { candidates, total, truncated } = prioritizeCandidates(path, allPaths.filter(canRead), folder, 40);
      const scannedNotes: { path: string; body: string }[] = [];
      for (let i = 0; i < candidates.length; i += 8) {
        const batch = candidates.slice(i, i + 8);
        const fetched = await Promise.all(
          batch.map(async (p) => {
            const r = await gh(`contents/${enc(p)}?ref=${env.GITHUB_REF}`, "application/vnd.github.raw+json");
            return r.ok ? { path: p, body: await r.text() } : null;
          }),
        );
        for (const item of fetched) if (item) scannedNotes.push(item);
      }

      const backlinks = findBacklinks(path, scannedNotes, allPaths);
      return text(
        formatLinksResult({
          path,
          outgoing,
          backlinks,
          scanned: scannedNotes.length,
          total,
          truncated,
        }),
      );
    },
  );

  server.registerTool(
    "list_notes",
    {
      description: "Lista os arquivos .md do vault, opcionalmente dentro de uma pasta.",
      annotations: TOOL_ANNOTATIONS.list_notes,
      inputSchema: { folder: z.string().optional() },
    },
    async ({ folder }) => {
      const r = await gh(`git/trees/${env.GITHUB_REF}?recursive=1`, "application/vnd.github+json");
      if (!r.ok) return { isError: true, ...text(`GitHub respondeu ${r.status}`) };
      const { tree, truncated } = (await r.json()) as { tree: { path: string; type: string }[]; truncated?: boolean };
      if (truncated) return fail("A árvore do repositório veio truncada pelo GitHub; não é possível garantir a listagem completa.");
      const clean = folder?.split("/").filter((seg) => seg && seg !== ".").join("/");
      const prefix = clean ? `${clean}/` : "";
      return text(
        tree.filter((t) => t.type === "blob" && t.path.endsWith(".md") && t.path.startsWith(prefix)).map((t) => t.path).join("\n"),
      );
    },
  );

  server.registerTool(
    "recent_changes",
    {
      description:
        "Lista notas (.md) alteradas desde uma data (ISO 8601 ou AAAA-MM-DD), lendo os commits direto do GitHub e indicando se o commit veio do MCP (mcp:) ou de edição manual.",
      annotations: TOOL_ANNOTATIONS.recent_changes,
      inputSchema: {
        since: z.string().describe("Data/hora inicial em ISO 8601 (ex.: 2026-12-15 ou 2026-12-15T00:00:00Z)"),
        folder: z.string().optional().describe("Opcional: filtra notas dentro de uma pasta (ex.: projetos/cerebrum-mcp)"),
        limit: z.number().int().min(1).max(20).optional().describe("Máximo de commits a inspecionar (padrão: 15, máx.: 20)"),
      },
    },
    async ({ since, folder, limit }) => {
      const iso = normalizeSince(since);
      if (!iso) return fail(`Data inválida em since: ${since}. Use ISO 8601 (ex.: 2026-12-15).`);

      const perPage = limit ?? 15;
      const listRes = await gh(
        `commits?sha=${encodeURIComponent(env.GITHUB_REF)}&since=${encodeURIComponent(iso)}&per_page=${perPage}`,
        J,
      );
      if (!listRes.ok) return fail(`GitHub respondeu ${listRes.status} ao listar commits.`);

      const items = (await listRes.json()) as {
        sha: string;
        commit?: { message?: string; committer?: { date?: string }; author?: { date?: string } };
      }[];
      if (!items.length) return text("Nenhuma nota alterada no período.");

      const details = await Promise.all(
        items.map(async (item): Promise<CommitDetail> => {
          const r = await gh(`commits/${encodeURIComponent(item.sha)}`, J);
          if (!r.ok) throw new Error(`GitHub respondeu ${r.status} ao ler commit ${item.sha.slice(0, 7)}`);
          const j = (await r.json()) as {
            sha: string;
            commit?: { message?: string; committer?: { date?: string }; author?: { date?: string } };
            files?: { filename: string; status?: string }[];
          };
          return {
            sha: j.sha,
            date: j.commit?.committer?.date ?? j.commit?.author?.date ?? "",
            message: j.commit?.message ?? "",
            files: j.files ?? [],
          };
        }),
      );

      return text(formatRecentChanges(summarizeChanges(details, { folder, isAllowed: okPath })));
    },
  );

  const msg = z.string().optional().describe("Mensagem do commit; opcional");

  server.registerTool(
    "create_note",
    {
      description:
        "Cria uma nota nova (.md) com commit direto na main. Falha se o arquivo já existir; para alterar uma nota existente use edit_note ou append_note. Siga as convenções do vault: nome kebab-case, frontmatter com tags e created.",
      annotations: TOOL_ANNOTATIONS.create_note,
      inputSchema: { path: z.string(), content: z.string(), message: msg },
    },
    async ({ path, content, message }) => {
      if (readOnly) return fail(READ_ONLY_ERROR);
      if (!okPath(path)) return fail(`Caminho não permitido: ${path}`);
      if (await current(path)) return fail(`${path} já existe. Use edit_note ou append_note.`);
      return commit(path, content, undefined, message ?? `cria ${path}`);
    },
  );

  server.registerTool(
    "edit_note",
    {
      description:
        "Altera uma nota existente trocando um trecho exato (old_text) por outro (new_text), com commit direto na main. old_text precisa aparecer exatamente uma vez; inclua contexto suficiente. Não reescreve a nota inteira.",
      annotations: TOOL_ANNOTATIONS.edit_note,
      inputSchema: { path: z.string(), old_text: z.string().min(1), new_text: z.string(), message: msg },
    },
    async ({ path, old_text, new_text, message }) => {
      if (readOnly) return fail(READ_ONLY_ERROR);
      if (!okPath(path)) return fail(`Caminho não permitido: ${path}`);
      const cur = await current(path);
      if (!cur) return fail(`${path} não existe.`);
      let n = 0; // conta também ocorrências sobrepostas, que split() pula
      for (let i = cur.body.indexOf(old_text); i !== -1; i = cur.body.indexOf(old_text, i + 1)) n++;
      if (n !== 1) return fail(`old_text aparece ${n} vezes em ${path}; precisa aparecer exatamente 1.`);
      return commit(path, cur.body.replace(old_text, () => new_text), cur.sha, message ?? `edita ${path}`);
    },
  );

  server.registerTool(
    "append_note",
    {
      description: "Acrescenta texto ao final de uma nota existente, com commit direto na main.",
      annotations: TOOL_ANNOTATIONS.append_note,
      inputSchema: { path: z.string(), text: z.string().min(1), message: msg },
    },
    async ({ path, text: add, message }) => {
      if (readOnly) return fail(READ_ONLY_ERROR);
      if (!okPath(path)) return fail(`Caminho não permitido: ${path}`);
      const cur = await current(path);
      if (!cur) return fail(`${path} não existe.`);
      const next = cur.body ? cur.body.replace(/\n*$/, "\n") + add.replace(/^\n*/, "\n") : add;
      return commit(path, next, cur.sha, message ?? `acrescenta em ${path}`);
    },
  );

  registerVaultResources(server, {
    isAllowedPath: canRead,
    listPaths: async () => {
      const r = await gh(`git/trees/${env.GITHUB_REF}?recursive=1`, J);
      if (!r.ok) throw new Error(`GitHub respondeu ${r.status} ao listar notas`);
      const { tree, truncated } = (await r.json()) as { tree: { path: string; type: string }[]; truncated?: boolean };
      if (truncated) throw new Error("A árvore do repositório veio truncada pelo GitHub; não é possível listar todas as notas.");
      return tree.filter((t) => t.type === "blob").map((t) => t.path);
    },
    readRawNote: async (path) => {
      const r = await gh(`contents/${enc(path)}?ref=${env.GITHUB_REF}`, "application/vnd.github.raw+json");
      return r.ok ? { ok: true as const, text: await r.text() } : { ok: false as const, status: r.status };
    },
  });

  registerVaultPrompts(server);

  return server;
}

const mcpRW = createMcpHandler(() => createServer(), { route: "/mcp" });
const mcpRO = createMcpHandler(() => createServer(true), { route: "/mcp" });

export default {
  fetch(request, e, ctx) {
    const role = authenticate(request.headers.get("Authorization"), e);
    if (!role) return new Response("Unauthorized", { status: 401 });
    return (role === "ro" ? mcpRO : mcpRW)(request, e, ctx);
  },
} satisfies ExportedHandler<Env>;
