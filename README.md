Português (BR) · [English](README.en.md)

# obsidian-cerebrum-mcp

Servidor [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) remoto para busca semântica e edição segura de notas em um vault do Obsidian versionado no Git, rodando em Cloudflare Workers e GitHub Actions.

![Arquitetura do obsidian-cerebrum-mcp](./docs/assets/hero.svg)

Construí este projeto para o meu vault pessoal do Obsidian (`obsidian-cerebrum`), para que clientes em nuvem e agentes remotos consigam ler, buscar e editar notas sem depender de um plugin local aberto nem de uma VPS ligada o tempo todo. O código principal tem cerca de 300 linhas no total: 172 linhas no Worker (`src/index.ts`) e 127 linhas no indexador em Node.js (`indexer/index.mjs`).

## Como funciona

As requisições chegam em `/mcp` no Cloudflare Worker e seguem por um de dois caminhos, dependendo da ferramenta chamada:

- Leituras e escritas diretas (`get_note`, `list_notes`, `create_note`, `edit_note`, `append_note`) falam direto com a API REST do GitHub (`contents` e `git/trees`) na branch `main`. As leituras sempre trazem o arquivo atual, e as escritas geram commits com prefixo `mcp:`.
- A busca semântica (`search_notes`) gera o embedding da consulta na borda via Workers AI (`@cf/google/embeddinggemma-2`, 768 dimensões) e consulta o índice `obsidian` no Cloudflare Vectorize.

A atualização do índice roda fora do caminho de requisição, em `.github/workflows/indexar.yml`. A cada duas horas (`17 */2 * * *`) ou sob disparo manual (`workflow_dispatch`), o GitHub Actions faz checkout do vault privado com Node 22, executa `indexer/index.mjs`, envia `vectors.ndjson` para o Vectorize e remove IDs órfãos de notas apagadas ou encurtadas.

## Ferramentas MCP

O servidor registra seis ferramentas em `/mcp` usando `@modelcontextprotocol/server`, o pacote `agents` da Cloudflare (`createMcpHandler`) e schemas `zod`:

| Ferramenta | Modo | Origem | Parâmetros | Comportamento |
| :--- | :--- | :--- | :--- | :--- |
| `search_notes` | Leitura | Workers AI + Vectorize | `query`, `project?`, `folder?`, `tag?`, `top_k?` (1 a 20, padrão 8) | Busca semântica com filtros opcionais de metadados; retorna score, caminho, título da seção e trecho |
| `get_note` | Leitura | GitHub Contents API | `path` | Busca o Markdown bruto e atual direto de `GITHUB_REF` |
| `list_notes` | Leitura | GitHub Git Trees API | `folder?` | Lista arquivos `.md` recursivamente, com filtro opcional por pasta |
| `create_note` | Escrita | GitHub Contents API | `path`, `content`, `message?` | Cria uma nota `.md` nova na `main`; falha se o arquivo já existir |
| `edit_note` | Escrita | GitHub Contents API | `path`, `old_text`, `new_text`, `message?` | Troca `old_text` por `new_text` apenas se ocorrer uma única vez, com trava por SHA do blob |
| `append_note` | Escrita | GitHub Contents API | `path`, `text`, `message?` | Acrescenta texto ao fim de uma nota existente, com trava por SHA do blob |

## Detalhes técnicos

A autenticação em `/mcp` valida `Authorization: Bearer <MCP_TOKEN>` usando `crypto.subtle.timingSafeEqual` sobre bytes UTF-8. Se `MCP_TOKEN` não estiver definido, o Worker responde `401 Unauthorized` para qualquer requisição, para impedir que uma variável ausente deixe passar `Bearer undefined`.

As ferramentas de escrita evitam reescrever arquivos inteiros e previnem sobrescrita silenciosa. A função `okPath()` bloqueia caminhos que não terminam em `.md`, começam com `/`, têm segmentos vazios ou `..`, ou apontam para pastas de configuração (`.obsidian`, `.claude`, `.claudian`, `.agents`, `.git`, `.github`). Cada segmento do caminho passa por `encodeURIComponent`, e o conteúdo usa conversão base64 compatível com UTF-8 para lidar com espaços e acentos em português. Em atualizações, `edit_note` aborta se `old_text` não aparecer exatamente uma vez no arquivo, e tanto `edit_note` quanto `append_note` enviam o `sha` atual do blob no `PUT /contents` para que o GitHub recuse edições concorrentes com `409` ou `422`.

O indexador (`indexer/index.mjs`) usa apenas módulos nativos do Node.js (`node:fs`, `node:path`, `node:crypto`, `node:child_process` e `fetch`) e delega as operações no Vectorize para `npx wrangler vectorize`. Ele percorre `projetos/`, `estudos/` e `notas/`, deixando `linkedin/` e outras pastas da raiz de fora. O corte do Markdown respeita títulos de `H1` a `H3` e acompanha blocos cercados por três crases para que comentários com `#` dentro de código não quebrem seções. Os parágrafos são agrupados entre 40 e 400 tokens estimados (`caracteres / 3.5`), juntando trechos curtos ao bloco anterior quando cabem no limite.

Os embeddings seguem o formato assimétrico esperado pelo `embeddinggemma-2`: os chunks são enviados em lotes de 16 como `title: {path} > {title} | text: {text}`, enquanto as consultas usam `task: search result | query: {query}`. Antes de gravar, o script confere se o tamanho do lote retornado bate com a entrada e se cada vetor tem 768 dimensões. O ID de cada chunk é determinístico (`sha1("{path}#{index}").slice(0, 32)`). Se nenhum chunk for gerado (por exemplo, em um checkout vazio), o script aborta antes de tocar no índice. Depois do upsert de `vectors.ndjson`, ele pagina `wrangler vectorize list-vectors` e apaga IDs obsoletos em lotes de 100.

## Estrutura do repositório

```text
obsidian-cerebrum-mcp/
├── src/
│   └── index.ts                  # Cloudflare Worker: auth Bearer, 6 ferramentas MCP, GitHub + Vectorize
├── indexer/
│   └── index.mjs                 # Chunker em Node.js, embeddings em lote, upsert e limpeza de vetores
├── eval/
│   └── perguntas.json            # Fixture inicial de avaliação (pergunta -> caminho esperado)
├── .github/workflows/
│   └── indexar.yml               # Sincronização agendada do vault (cron: 17 */2 * * * e workflow_dispatch)
├── wrangler.jsonc                # Bindings do Worker (AI, Vectorize "obsidian", variáveis do repo)
├── package.json                  # Dependências e scripts de deploy/typecheck
└── tsconfig.json                 # TypeScript strict (ES2022, resolução bundler)
```

## Limitações conhecidas

O repositório foi feito para um único vault pessoal e aceita algumas limitações:

- O índice de busca tem consistência eventual. Notas criadas ou editadas aparecem na hora em `get_note` e `list_notes`, mas só entram em `search_notes` na próxima execução da Action (a cada duas horas) ou em um disparo manual.
- O parser de frontmatter (`indexer/frontmatter.mjs`) lê `tags: [a, b]` em uma linha e listas YAML em bloco (`tags:` seguido de `- a`), mas o indexador grava só a primeira tag em `metadata.tag`.
- Todos os vetores são gravados em um único `vectors.ndjson`. Se o vault passar de cerca de 5.000 chunks, será preciso dividir o envio em vários arquivos.
- As ferramentas de escrita fazem commit direto na `main`, usando o histórico do Git como registro e reversão. `okPath()` restringe `get_note` e as escritas a notas `.md` fora das pastas de configuração, enquanto `list_notes` não aplica esse filtro e lista todos os `.md` da árvore de `GITHUB_REF`.
- `eval/perguntas.json` tem apenas uma pergunta de exemplo como base inicial e ainda não há um script automatizado para rodar avaliações.

## Configuração e comandos

O Worker exige dois secrets (`MCP_TOKEN` e `GH_TOKEN`) e usa três variáveis definidas em `wrangler.jsonc` (`GITHUB_REPO`, `GITHUB_REF`, `GITHUB_API`). A Action do GitHub exige `VAULT_PAT` (leitura no repositório do vault), `CLOUDFLARE_ACCOUNT_ID` e `CLOUDFLARE_API_TOKEN`.

```bash
# Validar tipos do Worker
npm run typecheck

# Publicar no Cloudflare Workers
npm run deploy

# Rodar o indexador localmente contra um checkout do vault
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... node indexer/index.mjs /caminho/do/vault
```
