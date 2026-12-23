[Português (BR)](README.md) · English

# obsidian-cerebrum-mcp

Remote [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server that gives AI clients semantic search and safe note editing over a Git-backed Obsidian vault, running on Cloudflare Workers and GitHub Actions.

![obsidian-cerebrum-mcp architecture](./docs/assets/hero.svg)

I built this for my own Obsidian vault (`obsidian-cerebrum`) so cloud clients and remote agents can read, search, and edit notes without keeping a local desktop plugin or VPS running. The whole implementation sits in about 300 lines of code: 172 lines in the Cloudflare Worker (`src/index.ts`) and 127 lines in the Node.js indexer (`indexer/index.mjs`).

## How it works

Requests hit `/mcp` on a Cloudflare Worker and follow one of two paths depending on the tool:

- Live reads and writes (`get_note`, `list_notes`, `create_note`, `edit_note`, `append_note`) go straight to the GitHub REST API (`contents` and `git/trees`) on branch `main`. Reads always return the current file, and writes create commits prefixed with `mcp:`.
- Semantic search (`search_notes`) embeds the query at the edge using Workers AI (`@cf/google/embeddinggemma-2`, 768 dimensions) and queries a Cloudflare Vectorize index named `obsidian`.

`.github/workflows/indexar.yml` keeps the search index updated out of band. Every two hours (`17 */2 * * *`) or on manual dispatch, GitHub Actions checks out the private vault on Node 22, runs `indexer/index.mjs`, upserts `vectors.ndjson` into Vectorize, and removes stale chunk IDs from deleted or shortened notes.

## MCP tools

The server registers six tools on `/mcp` using `@modelcontextprotocol/server`, Cloudflare's `agents` package (`createMcpHandler`), and `zod` input schemas:

| Tool | Access | Backend | Parameters | Behavior |
| :--- | :--- | :--- | :--- | :--- |
| `search_notes` | Read | Workers AI + Vectorize | `query`, `project?`, `folder?`, `tag?`, `top_k?` (1 to 20, default 8) | Semantic search with optional metadata filters; returns score, path, section title, and chunk text |
| `get_note` | Read | GitHub Contents API | `path` | Fetches the live raw Markdown file from `GITHUB_REF` |
| `list_notes` | Read | GitHub Git Trees API | `folder?` | Lists all `.md` blobs recursively, optionally scoped to a folder prefix |
| `create_note` | Write | GitHub Contents API | `path`, `content`, `message?` | Creates a new `.md` file on `main`; fails if the path already exists |
| `edit_note` | Write | GitHub Contents API | `path`, `old_text`, `new_text`, `message?` | Replaces `old_text` with `new_text` only when it matches once, locked by Git blob SHA |
| `append_note` | Write | GitHub Contents API | `path`, `text`, `message?` | Appends text to the end of an existing note, locked by Git blob SHA |

## Technical details

Authentication on `/mcp` checks `Authorization: Bearer <MCP_TOKEN>` with `crypto.subtle.timingSafeEqual` over UTF-8 byte arrays. If `MCP_TOKEN` is missing or empty, the Worker returns `401 Unauthorized` to every request so a misconfigured deployment cannot accept `Bearer undefined`.

Write tools avoid full-file rewrites and silent overwrites. `okPath()` rejects anything that does not end in `.md`, starts with `/`, contains empty segments or `..`, or touches config directories (`.obsidian`, `.claude`, `.claudian`, `.agents`, `.git`, `.github`). Every path segment is encoded with `encodeURIComponent`, and file contents use UTF-8 safe base64 encoding so Portuguese accents and spaces round-trip properly. For updates, `edit_note` aborts unless `old_text` appears once in the note, and both `edit_note` and `append_note` send the current blob `sha` to `PUT /contents` so GitHub rejects concurrent edits with `409` or `422`.

The indexer (`indexer/index.mjs`) uses only Node.js built-ins (`node:fs`, `node:path`, `node:crypto`, `node:child_process`, native `fetch`) and delegates Vectorize writes to `npx wrangler vectorize`. It walks `projetos/`, `estudos/`, and `notas/`, leaving `linkedin/` and other root folders out. Markdown is split on `H1` to `H3` headings while tracking triple-backtick code fences so `#` comments inside code blocks do not break sections. Paragraphs are grouped into chunks of 40 to 400 estimated tokens (`chars / 3.5`), merging short trailing pieces into the previous chunk when they fit.

Embeddings follow the asymmetric format expected by `embeddinggemma-2`: chunks are sent in batches of 16 as `title: {path} > {title} | text: {text}`, while queries run as `task: search result | query: {query}`. Before upserting, the indexer checks that the returned batch size matches the input and that vectors have 768 dimensions. Each chunk ID is deterministic (`sha1("{path}#{index}").slice(0, 32)`). If zero chunks are produced (for example, after a broken checkout), the script throws before touching Vectorize. After upserting `vectors.ndjson`, it paginates `wrangler vectorize list-vectors` and deletes orphaned IDs in batches of 100.

## Repository layout

```text
obsidian-cerebrum-mcp/
├── src/
│   └── index.ts                  # Cloudflare Worker: Bearer auth, 6 MCP tools, GitHub + Vectorize calls
├── indexer/
│   └── index.mjs                 # Node.js chunker, batch embedder, Vectorize upsert, stale vector GC
├── eval/
│   └── perguntas.json            # Sample retrieval fixture (query -> expected note path)
├── .github/workflows/
│   └── indexar.yml               # Scheduled vault sync (cron: 17 */2 * * * and workflow_dispatch)
├── wrangler.jsonc                # Worker bindings (AI, Vectorize "obsidian", GitHub repo vars)
├── package.json                  # Dependencies and deploy/typecheck scripts
└── tsconfig.json                 # Strict TypeScript config (ES2022, bundler resolution)
```

## Known limits

This repository is tuned for a single personal vault and accepts a few trade-offs:

- Search results are eventually consistent. New or edited notes show up immediately in `get_note` and `list_notes`, while `search_notes` picks them up after the next scheduled Action run (every two hours) or a manual trigger.
- The frontmatter parser (`indexer/frontmatter.mjs`) reads inline single-line `tags: [a, b]` and YAML block lists (`tags:` followed by `- a`), but the indexer stores only the first tag in `metadata.tag`.
- The indexer writes all chunks into a single `vectors.ndjson` file. Vaults larger than roughly 5,000 chunks would need batched upload files.
- Write tools commit directly to `main`, relying on Git history for review and rollback. `okPath()` limits `get_note` and the write tools to `.md` notes outside the config directories, while `list_notes` does not apply that filter and lists every `.md` in the `GITHUB_REF` tree.
- `eval/perguntas.json` holds one sample question as a starting fixture; there is no automated evaluation runner in this repo yet.

## Setup and commands

The Worker expects two secrets (`MCP_TOKEN` and `GH_TOKEN`) and three public vars defined in `wrangler.jsonc` (`GITHUB_REPO`, `GITHUB_REF`, `GITHUB_API`). The GitHub Actions workflow expects `VAULT_PAT` (read access to the vault repo), `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN`.

```bash
# Type-check the Worker
npm run typecheck

# Deploy to Cloudflare Workers
npm run deploy

# Run the indexer locally against a vault checkout
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... node indexer/index.mjs /path/to/vault
```
