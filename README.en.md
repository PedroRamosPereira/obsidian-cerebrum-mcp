[Português (BR)](README.md) · English

# obsidian-cerebrum-mcp

Remote [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server that gives AI clients semantic search and safe note editing over a Git-backed Obsidian vault, running on Cloudflare Workers and GitHub Actions.

![obsidian-cerebrum-mcp architecture](./docs/assets/hero.svg)

I built this for my own Obsidian vault (`obsidian-cerebrum`) so cloud clients and remote agents can read, search, and edit notes without keeping a local desktop plugin or VPS running. The whole implementation sits in about 1,600 lines of code, not counting tests and evaluation: 1,184 in the Cloudflare Worker (`src/`) and 436 in the Node.js indexer (`indexer/`).

## How it works

Requests hit `/mcp` on a Cloudflare Worker and follow one of two paths depending on the tool:

- Live reads and writes (`get_note`, `list_notes`, `create_note`, `edit_note`, `append_note`) go straight to the GitHub REST API (`contents` and `git/trees`) on branch `main`. Reads always return the current file, and writes create commits prefixed with `mcp:`.
- Semantic search (`search_notes`) embeds the query at the edge using Workers AI (`@cf/google/embeddinggemma-2`, 768 dimensions) and queries a Cloudflare Vectorize index named `obsidian`.

`.github/workflows/indexar.yml` keeps the search index updated out of band. Every two hours (`17 */2 * * *`), on manual dispatch, or when it receives the `vault-updated` event (`repository_dispatch`), GitHub Actions checks out the private vault on Node 22, runs `indexer/index.mjs`, embeds only new or changed chunks, upserts those vectors into Vectorize, and then removes the ones that no longer exist in the vault.

## MCP tools

The server registers eight tools on `/mcp` using `@modelcontextprotocol/server`, Cloudflare's `agents` package (`createMcpHandler`), and `zod` input schemas:

| Tool | Access | Backend | Parameters | Behavior |
| :--- | :--- | :--- | :--- | :--- |
| `search_notes` | Read | Workers AI + Vectorize | `query`, `project?`, `folder?`, `tag?`, `top_k?` (1 to 20, default 8) | Semantic search with optional metadata filters; returns score, path, section title, and chunk text |
| `get_note` | Read | GitHub Contents API | `path` | Fetches the live raw Markdown file from `GITHUB_REF` |
| `get_links` | Read | GitHub Contents API + Git Trees API | `path`, `folder?` | Lists the wikilinks in a note and the notes that link to it; scans up to 40 notes per call for backlinks |
| `list_notes` | Read | GitHub Git Trees API | `folder?` | Lists all `.md` blobs recursively, optionally scoped to a folder prefix |
| `recent_changes` | Read | GitHub Commits API | `since`, `folder?`, `limit?` (1 to 20, default 15) | Lists notes changed since a date, looking at up to `limit` commits, and tells MCP changes from manual ones |
| `create_note` | Write | GitHub Contents API | `path`, `content`, `message?` | Creates a new `.md` file on `main`; fails if the path already exists |
| `edit_note` | Write | GitHub Contents API | `path`, `old_text`, `new_text`, `message?` | Replaces `old_text` with `new_text` only when it matches once, locked by Git blob SHA |
| `append_note` | Write | GitHub Contents API | `path`, `text`, `message?` | Appends text to the end of an existing note, locked by Git blob SHA |

Besides the tools, the server publishes resources and prompts for the MCP clients that use them:

- Each allowed note shows up as a `cerebrum://<path>` resource, behind the same checks as `get_note`. Listing fails with an error if GitHub returns a truncated tree.
- Three prompts build a request for the model from a project `slug`: `resumir-projeto` (summarize), `ideias-de` (ideas), and `proximos-passos` (next steps). They only produce the request text, in Portuguese; the client reads the notes.

## Technical details

Authentication on `/mcp` checks `Authorization: Bearer <MCP_TOKEN>` with `crypto.subtle.timingSafeEqual` over UTF-8 byte arrays. A second token, `MCP_TOKEN_RO`, is optional and gives read-only access: with it, `create_note`, `edit_note`, and `append_note` return an error. A token that is missing or empty never matches, so a misconfigured deployment cannot accept `Bearer undefined`; with neither set, the Worker returns `401 Unauthorized` to every request.

Write tools avoid full-file rewrites and silent overwrites. `okPath()` rejects anything that does not end in `.md`, starts with `/`, contains `\`, contains empty segments or `..`, or goes through config directories at any level (`.obsidian`, `.claude`, `.claudian`, `.agents`, `.git`, `.github`). Every path segment is encoded with `encodeURIComponent`, and file contents use UTF-8 safe base64 encoding so Portuguese accents and spaces round-trip properly. The optional `ALLOWED_READ_FOLDERS` variable further limits which folders `get_note` and `get_links` can read content from; without it, or with `*`, only `okPath()` applies. For updates, `edit_note` aborts unless `old_text` appears once in the note, and both `edit_note` and `append_note` send the current blob `sha` to `PUT /contents` so GitHub rejects concurrent edits with `409` or `422`.

With `ENABLE_RERANK` on, `search_notes` fetches 20 chunks from Vectorize, sends the question and the chunks (up to 2,000 characters each) to `@cf/baai/bge-reranker-base`, and returns the best `top_k`. The score shown is then the reranker score, which cannot be compared with cosine similarity. If the call fails, the Vectorize order is kept and the error goes to the Worker log. Each search then makes two Workers AI calls.

With `ENABLE_BOOST` on, `search_notes` adds a folder bonus and a note date bonus (`updated_at`) to the score and shows the resulting sum. The date comes from the last commit that touched the note; without full Git history, it comes from `updated` or `created` in the frontmatter and, last, from the file date. It lives only in the metadata and is not part of the chunk ID. So an unchanged chunk keeps the date from when it was written, and vectors written before this version get no date bonus until they are rebuilt.

To update the index right after a push to the vault, copy `docs/vault-dispatch.yml` to the vault repository and add the `INDEXER_DISPATCH_PAT` secret there, a fine-grained token with `Contents: Read and write` on this repository only. Notes written by the Worker are commits to the vault too, so they take the same path. If you would rather not touch the vault, set `INDEX_DISPATCH_REPO`: the Worker then sends the event after each write, with the `INDEX_DISPATCH_TOKEN` secret or, without it, with `GH_TOKEN`. Using both only repeats the request. Action runs are queued, one at a time.

The indexer stores the first three tags in `tag`, `tag2`, and `tag3`, and all of them in `tags`. With the `tag` filter, `search_notes` runs one Vectorize query for each field in `TAG_METADATA_SLOTS` and merges the results. Each field needs a metadata index created **before** the vectors are written. Without the variable, it uses the `tag` index and looks for the other tags among the 50 chunks closest to the query.

With `ENABLE_HYBRID` on, `search_notes` also looks for the words of the question in a D1 FTS5 table (`DB` binding), ignoring accents and case, and merges the two lists of 20 chunks by the position of each one (RRF). The score shown goes from 0 to 1 and measures that position, not similarity. The other optional steps come after it. If D1 fails, the search continues with Vectorize only. To fill the table, create the `D1_DATABASE` variable (`cerebrum-fts`) in the GitHub repository: at the end of each run, the indexer compares the IDs and writes only the difference. The `CLOUDFLARE_API_TOKEN` of the Action then needs D1 edit permission. The database stores the text of the chunks.

The indexer (`indexer/index.mjs`) uses only Node.js built-ins (`node:fs`, `node:path`, `node:crypto`, `node:child_process`, native `fetch`) and delegates Vectorize writes to `npx wrangler vectorize`. It walks `projetos/`, `estudos/`, and `notas/`, leaving `linkedin/` and other root folders out, and skips the same config directories `okPath()` blocks, at any level. If any of those three folders is missing from the checkout, the script aborts with an error before writing anything, so a renamed or missing folder cannot wipe its vectors. Markdown is split on `H1` to `H3` headings while tracking backtick and `~~~` code fences so `#` comments inside code blocks do not break sections. Paragraphs are grouped into chunks of 40 to 400 estimated tokens (`chars / 3.5`), merging short trailing pieces into the previous chunk when they fit.

Embeddings follow the asymmetric format expected by `embeddinggemma-2`: chunks are sent in batches of 16 as `title: {path} > {title} | text: {text}`, while queries run as `task: search result | query: {query}`. Before upserting, the indexer checks that the returned batch size matches the input and that vectors have 768 dimensions.

To test whether frontmatter fields help search, `EMBED_FRONTMATTER_MODE` (or `--frontmatter-mode`) changes only the text that becomes the embedding. The default, `off`, keeps the format above. `real` adds the note's `aliases`, `projeto`, and all its tags; `placebo` adds the fields of another note, picked with `EMBED_PLACEBO_SEED` (default `42`), to separate the effect of the content from the effect of having more text. The chunk returned by search does not change. **Warning:** `real` and `placebo` rebuild every vector of notes with those fields in the `obsidian` index, the same one the Worker uses, and the next scheduled run, in `off`, rebuilds them again.

Each chunk ID is the first 32 hex characters of the SHA-256 of format version, model, path, title, tags, and text, plus the frontmatter context when it is on. Changing any of them produces a new ID, and unchanged chunks keep theirs. The script lists the IDs in the index with `wrangler vectorize list-vectors`, embeds only the missing ones, upserts `vectors.ndjson`, and only then deletes the old ones in batches of 100. If embedding or uploading fails, nothing is deleted. With nothing new, it skips the embeddings API and the upsert, but still removes leftovers from deleted notes. If zero chunks are produced (for example, after a broken checkout), it throws before touching Vectorize.

## Repository layout

```text
obsidian-cerebrum-mcp/
├── src/
│   ├── index.ts                  # Cloudflare Worker: Bearer auth, 8 MCP tools, resources, prompts, GitHub + Vectorize calls
│   ├── annotations.ts            # Hints for each tool (read-only, destructive)
│   ├── auth.ts                   # Who gets in: full or read-only token
│   ├── boost.ts                  # search_notes: optional folder and date bonus, no network
│   ├── dispatch.ts               # Indexing request after writing a note, network-free
│   ├── env.d.ts                  # Types for the optional variables
│   ├── hybrid.ts                 # search_notes: D1 keyword search, merged with Vectorize
│   ├── links.ts                  # get_links: wikilinks and backlinks, network-free
│   ├── mcp-config.ts             # MCP 2026-07-28 cache lifetimes
│   ├── paths.ts                  # okPath() and okReadPath(): which paths can be read and written
│   ├── recent-changes.ts         # recent_changes: commit summary, network-free
│   ├── rerank.ts                 # search_notes: optional reranking, no network
│   ├── resources-prompts.ts      # cerebrum:// resources and prompts, network-free
│   └── tags.ts                   # search_notes: filter by any of the indexed tags, no network
├── indexer/
│   ├── index.mjs                 # Lists IDs, embeds what is new, upserts, and cleans up the index
│   ├── lib.mjs                   # Network-free functions: vault reader, chunker, IDs, and metadata
│   ├── frontmatter.mjs           # Frontmatter tag parser
│   ├── fts-export.mjs            # SQL that syncs the chunks with D1 (keyword search)
│   ├── dates.mjs                 # Date of each note: last commit, frontmatter, or file
│   ├── embed-context.mjs         # Frontmatter fields in the embedding text (off, real, placebo)
│   └── *.test.mjs                # Indexer tests, with a fake index and fake embeddings
├── eval/
│   ├── run.mjs                   # npm run eval: recall@5 and MRR against the deployed Worker
│   ├── metrics.mjs               # Metric calculations, network-free
│   ├── run.test.mjs              # Evaluation tests, with a fake Worker
│   └── perguntas.json            # Evaluation questions (query -> expected note paths)
├── test/
│   └── *.test.ts                 # Worker tests: paths, annotations, cache, links, recent changes, resources, prompts, and search
├── migrations/0001_chunks_fts.sql # D1 table and keyword index (FTS5)
├── docs/assets/hero.svg          # Architecture diagram
├── docs/vault-dispatch.yml       # Optional workflow for the vault repository: notifies the indexer on each push
├── .github/workflows/
│   ├── indexar.yml               # Scheduled vault sync (cron: 17 */2 * * *, workflow_dispatch, and repository_dispatch)
│   └── testes.yml                # Typecheck and tests on PRs and pushes to master
├── wrangler.jsonc                # Worker bindings (AI, Vectorize "obsidian", D1 "cerebrum-fts", GitHub repo vars)
├── worker-configuration.d.ts     # Binding types generated by wrangler
├── package.json                  # Dependencies and scripts (deploy, typecheck, test, eval)
├── tsconfig.json                 # Strict TypeScript config (ES2022, bundler resolution)
└── LICENSE                       # ISC
```

## Known limits

This repository is tuned for a single personal vault and accepts a few trade-offs:

- Search results are eventually consistent. New or edited notes show up immediately in `get_note` and `list_notes`, while `search_notes` picks them up after the next scheduled Action run (every two hours), a manual trigger, or a few minutes after the push if the vault has the workflow from `docs/vault-dispatch.yml`.
- The frontmatter parser (`indexer/frontmatter.mjs`) reads inline single-line `tags: [a, b]` and YAML block lists (`tags:` followed by `- a`). The search `tag` filter only sees the first three tags of a note.
- The indexer writes each run's new vectors into a single `vectors.ndjson` file. More than roughly 5,000 new chunks at once would need batched upload files.
- Write tools commit directly to `main`, relying on Git history for review and rollback. `okPath()` limits `get_note`, `get_links`, and the write tools to `.md` notes outside the config directories, and `ALLOWED_READ_FOLDERS` limits only content reads. Write tools ignore that list, `recent_changes` shows paths outside it, and `list_notes` applies no filter at all and lists every `.md` in the `GITHUB_REF` tree.
- `eval/perguntas.json` holds a single sample question, so the output of `npm run eval` says nothing about search quality yet. The script asks `search_notes` for 20 chunks, the tool's maximum, and counts distinct notes: an expected note missing from them scores zero in MRR.

## Setup and commands

The Worker expects two secrets (`MCP_TOKEN` and `GH_TOKEN`), accepts an optional third (`MCP_TOKEN_RO`, read-only), and uses three public vars defined in `wrangler.jsonc` (`GITHUB_REPO`, `GITHUB_REF`, `GITHUB_API`). The GitHub Actions workflow expects `VAULT_PAT` (read access to the vault repo), `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN`.

Optional Worker variables, also in `wrangler.jsonc`:

| Variable | Value in this repo | Effect |
| :--- | :--- | :--- |
| `ALLOWED_READ_FOLDERS` | `projetos,estudos,notas` | Folders `get_note`, `get_links`, and resources can read content from |
| `ENABLE_RERANK` | `false` | With `true`, `search_notes` fetches 20 chunks and `bge-reranker-base` reorders them |
| `ENABLE_BOOST` | `false` | With `true`, `search_notes` adds a folder and a date bonus to the score of 20 chunks and reorders them |
| `BOOST_FOLDER_WEIGHTS` | not set (`projetos:0.05,estudos:0.02,notas:0.01`) | Bonus of each folder; only used with `ENABLE_BOOST` |
| `BOOST_RECENCY_WEIGHT` | not set (`0.05`) | Maximum bonus of a note changed today; decays with a 30-day constant |
| `INDEX_DISPATCH_REPO` | not set | Repository (`owner/name`) whose indexing Action the Worker notifies after writing a note; not needed with the vault workflow |
| `TAG_METADATA_SLOTS` | `tag,tag2,tag3` | Tag fields with a Vectorize metadata index, used by the `tag` filter |
| `ENABLE_HYBRID` | `false` | With `true`, `search_notes` combines the D1 keyword search with the Vectorize one |

```bash
# Type-check the Worker
npm run typecheck

# Run the tests (no network)
npm test

# Create a read-only token (optional; the command asks for the value and redeploys the Worker)
npx wrangler secret put MCP_TOKEN_RO

# Deploy to Cloudflare Workers
npm run deploy

# Create the metadata indexes for the filters (once, before the first indexing run)
for field in project folder tag tag2 tag3; do
  npx wrangler vectorize create-metadata-index obsidian --property-name=$field --type=string
done

# Create the D1 keyword search table (once, before turning ENABLE_HYBRID on)
npx wrangler d1 migrations apply cerebrum-fts --remote

# Run the indexer locally against a vault checkout
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... node indexer/index.mjs /path/to/vault

# The same, with frontmatter fields in the embedding (rewrites the real index; see Technical details)
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... node indexer/index.mjs /path/to/vault --frontmatter-mode=real

# Measure the deployed Worker's search with eval/perguntas.json (recall@5 and MRR; read-only)
MCP_URL=https://<your-worker>/mcp MCP_TOKEN=... npm run eval
```

## License

[ISC](LICENSE)
