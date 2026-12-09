<p align="center">
  <img src="./docs/assets/banner.svg" alt="obsidian-cerebrum-mcp — Serverless Edge MCP Server for Obsidian Vaults" width="100%" />
</p>

<p align="center">
  <strong>English</strong> · <a href="./README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Cloudflare_Workers-Edge-F38020?style=flat-square&logo=cloudflareworkers&logoColor=white" alt="Cloudflare Workers" />
  <img src="https://img.shields.io/badge/Workers_AI-EmbeddingGemma--2-7C3AED?style=flat-square&logo=cloudflare&logoColor=white" alt="Workers AI" />
  <img src="https://img.shields.io/badge/MCP-6_Tools-0EA5E9?style=flat-square" alt="MCP Server" />
  <img src="https://img.shields.io/badge/Core-~300_LOC-10B981?style=flat-square" alt="Core Size" />
</p>

---

**obsidian-cerebrum-mcp** is a personal, zero-server [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server that turns a Git-backed Obsidian vault into a semantically searchable and safely editable knowledge base accessible from any remote AI client.

Built as a compact edge engineering project (~300 lines across the Worker and a zero-dependency Node.js indexer), it combines **Cloudflare Workers**, **Workers AI (`@cf/google/embeddinggemma-2`)**, **Cloudflare Vectorize**, **GitHub REST API**, and **GitHub Actions** to run with near-zero infrastructure overhead and full Git auditability.

> **Portfolio Note:** This repository is built and tuned for my own Obsidian vault (`obsidian-cerebrum`) and its folder/frontmatter conventions. It is documented here as a compact systems & AI-tooling case study rather than a generalized multi-tenant product.

---

## Why I Built This

Local Obsidian MCP plugins work great on a single desktop, but break down once you want cloud AI clients, mobile apps, or remote agents to read and update your notes reliably. I wanted a remote setup with four strict constraints:

1. **No always-on server to maintain** — fully serverless on Cloudflare's edge and GitHub Actions.
2. **Real semantic retrieval, not just filename matching** — 768-dimensional embeddings with structured metadata filters (`project`, `folder`, `tag`).
3. **Zero silent data loss on AI writes** — surgical edits, strict path allowlisting, and Git-native optimistic concurrency instead of blind full-file rewrites.
4. **Minimal moving parts** — small, readable codebase with no ORM, no orchestration framework, and zero external npm dependencies in the indexing pipeline.

---

## End-to-End Walkthrough

<p align="center">
  <img src="./docs/assets/mcp-flow.gif" alt="obsidian-cerebrum-mcp protocol and indexing pipeline walkthrough" width="92%" />
</p>

*Animated walkthrough derived directly from `src/index.ts`, `indexer/index.mjs`, and `eval/perguntas.json`: (1) authenticated semantic search via Workers AI + Vectorize, (2) live GitHub read and SHA-locked surgical edit, and (3) scheduled re-indexing with stale-vector garbage collection.*

---

## Architecture

<p align="center">
  <img src="./docs/assets/architecture.svg" alt="Dual-Path Serverless Edge RAG Architecture" width="100%" />
</p>

### Dual-Path Consistency Model

A deliberate architectural split keeps latency low and avoids stale reads:

- **Live Source Path (`get_note`, `list_notes`, `create_note`, `edit_note`, `append_note`)** — Talks directly to the GitHub REST API (`contents` and `git/trees`). Reads always return the exact current Markdown on `main`, and writes create atomic `mcp:` commits immediately.
- **Eventually-Consistent Search Path (`search_notes`)** — Embeds the natural-language query at the edge via Workers AI and queries Cloudflare Vectorize (`obsidian`). A GitHub Actions workflow (`indexar-vault`) runs every 2 hours (`17 */2 * * *`) or on demand (`workflow_dispatch`) to re-chunk, embed, upsert, and prune deleted vectors.

---

## Key Engineering Decisions

Even in a ~300-line codebase, several production-minded details prevent common failure modes in LLM-facing tools:

### 1. Fail-Closed, Constant-Time Authentication
`src/index.ts` guards `/mcp` using `crypto.subtle.timingSafeEqual` over UTF-8 byte buffers and refuses all requests whenever `MCP_TOKEN` is unset—explicitly preventing the classic `Authorization: Bearer undefined` misconfiguration bypass.

### 2. Optimistic Concurrency & Surgical Edits
Asking an LLM to rewrite an entire note invites silent regressions and conflicts with local Obsidian edits. Instead:
- **`edit_note`** performs exact search-and-replace (`old_text` → `new_text`) and aborts unless `old_text` appears **exactly once** in the file.
- Every write passes the note's current Git blob `sha` to GitHub's `PUT /contents` endpoint, so concurrent edits fail cleanly with `409`/`422` instead of overwriting newer changes.

### 3. Path Traversal & Tooling-Folder Guardrails
Before any write reaches GitHub, `okPath()` enforces:
- `.md` extension only, no leading `/`, no empty path segments, and no `..` traversal.
- Explicit blocklist protecting tooling/config directories (`.obsidian`, `.claude`, `.claudian`, `.agents`, `.git`, `.github`).
- Per-segment `encodeURIComponent` encoding to safely handle spaces and Portuguese accents in note names.

### 4. Heading- & Code-Fence-Aware Chunking (Zero Dependencies)
`indexer/index.mjs` uses only Node.js built-ins (`node:fs`, `node:path`, `node:crypto`, `node:child_process`, native `fetch`):
- Splits Markdown on `H1–H3` headings while tracking triple-backtick code fences so `# comments` inside code blocks never fragment a section.
- Packs paragraphs into `40–400` estimated tokens, merging short trailing fragments into the preceding chunk when they fit within budget.
- Extracts inline frontmatter `tags: [a, b]` and derives `folder` and `project` metadata directly from the vault hierarchy (`projetos/<slug>/...`, `estudos/`, `notas/`).

### 5. Asymmetric `embeddinggemma-2` Prompting & Shape Validation
Document chunks are embedded as `title: {path} > {title} | text: {text}` in batches of `16`, while queries use `task: search result | query: {query}`. Before writing a single vector, the indexer validates both batch length and the `768`-dimension vector shape.

### 6. Deterministic IDs, Empty-Clone Guard & Stale-Vector GC
Each chunk gets a deterministic ID (`sha1("${path}#${index}").slice(0, 32)`). To prevent a broken vault checkout from wiping the vector index, the indexer aborts immediately if zero chunks are generated (`if (!rows.length) throw`). After upserting `vectors.ndjson`, it paginates `wrangler vectorize list-vectors` and deletes orphaned IDs in batches of `100`.

---

## MCP Tool Surface

All 6 tools are registered on `/mcp` using `@modelcontextprotocol/server`, Cloudflare's `agents` SDK (`createMcpHandler`), and `zod` schemas:

| Tool | Mode | Backing Store | Parameters | Safety / Behavior |
| :--- | :---: | :--- | :--- | :--- |
| `search_notes` | Read | Workers AI + Vectorize | `query`, `project?`, `folder?`, `tag?`, `top_k?` (`1–20`, default `8`) | Semantic retrieval with metadata filtering and relevance scores |
| `get_note` | Read | GitHub Contents API | `path` | Fetches live raw Markdown directly from `GITHUB_REF` |
| `list_notes` | Read | GitHub Git Trees API | `folder?` | Recursive listing of `.md` files with optional folder prefix |
| `create_note` | Write | GitHub Contents API | `path`, `content`, `message?` | Fails if file already exists; validates path via `okPath()` |
| `edit_note` | Write | GitHub Contents API | `path`, `old_text`, `new_text`, `message?` | Requires exact single match (`n === 1`) + Git blob SHA lock |
| `append_note` | Write | GitHub Contents API | `path`, `text`, `message?` | Appends cleanly to end of existing note with Git blob SHA lock |

---

## Repository Structure

```text
obsidian-cerebrum-mcp/
├── src/
│   └── index.ts                  # Cloudflare Worker: auth guard, 6 MCP tools, GitHub & Vectorize logic
├── indexer/
│   └── index.mjs                 # Zero-dependency Node.js chunker, batch embedder, upsert & stale GC
├── eval/
│   └── perguntas.json            # Retrieval evaluation fixture (query → expected note paths)
├── .github/workflows/
│   └── indexar.yml               # Scheduled vault sync (cron: 17 */2 * * * + workflow_dispatch)
├── wrangler.jsonc                # Worker bindings (AI, Vectorize "obsidian", GitHub repo vars)
├── package.json                  # Runtime dependencies & deploy/typecheck scripts
└── tsconfig.json                 # Strict TypeScript configuration (ES2022, bundler resolution)
```

---

## Trade-Offs & Known Limitations

Intentional simplifications made for a single-user personal vault:

- **Eventually-consistent search index** — Newly created or edited notes are immediately readable via `get_note` and `list_notes`, while semantic search reflects changes after the next scheduled Actions run (every 2 hours) or manual dispatch.
- **Single-file NDJSON upsert** — The indexer writes one `vectors.ndjson` file per run; for vaults exceeding ~5,000 chunks, upserts would need to be split into batches (already noted inline in `indexer/index.mjs`).
- **Tailored frontmatter parser** — Parses single-line `tags: [a, b]` matching the vault's `CLAUDE.md` convention rather than pulling in a full YAML parser.
- **Direct-to-`main` commits** — Appropriate for a single-author vault where Git history serves as the audit log and instant rollback mechanism; a team workflow would route writes through pull requests.

---

<details>
<summary><strong>Reference: Configuration &amp; Deployment Details</strong></summary>

### Stack
- **Runtime:** Cloudflare Workers (`nodejs_compat`, TypeScript strict mode)
- **MCP SDK:** `@modelcontextprotocol/server`, `agents` (`createMcpHandler`), `zod`
- **Embeddings & Index:** `@cf/google/embeddinggemma-2` (768-dim) + Cloudflare Vectorize (`obsidian`)
- **CI/CD Sync:** GitHub Actions (Node 22)

### Required Secrets & Environment Variables

| Target | Variable | Purpose |
| :--- | :--- | :--- |
| Worker Secret | `MCP_TOKEN` | Bearer token required on `/mcp` requests |
| Worker Secret | `GH_TOKEN` | GitHub PAT with contents read/write access to the vault repo |
| `wrangler.jsonc` | `GITHUB_REPO`, `GITHUB_REF`, `GITHUB_API` | Target vault repository and branch (`main`) |
| GitHub Actions | `VAULT_PAT` | Read access to check out the private Obsidian vault |
| GitHub Actions | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Workers AI REST inference and Wrangler Vectorize upserts/deletes |

### Commands
```bash
# Type-check the Worker
npm run typecheck

# Deploy the MCP server to Cloudflare Workers
npm run deploy

# Run the indexer locally against a checked-out vault folder
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... node indexer/index.mjs /path/to/vault
```

</details>

---

<p align="center">
  Built by <a href="https://github.com/PedroRamosPereira">Pedro Ramos Pereira</a>
</p>
