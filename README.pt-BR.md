<p align="center">
  <img src="./docs/assets/banner.svg" alt="obsidian-cerebrum-mcp — Servidor MCP Serverless na Edge para Vaults do Obsidian" width="100%" />
</p>

<p align="center">
  <a href="./README.md">English</a> · <strong>Português (BR)</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Cloudflare_Workers-Edge-F38020?style=flat-square&logo=cloudflareworkers&logoColor=white" alt="Cloudflare Workers" />
  <img src="https://img.shields.io/badge/Workers_AI-EmbeddingGemma--2-7C3AED?style=flat-square&logo=cloudflare&logoColor=white" alt="Workers AI" />
  <img src="https://img.shields.io/badge/MCP-6_Tools-0EA5E9?style=flat-square" alt="Servidor MCP" />
  <img src="https://img.shields.io/badge/Core-~300_LOC-10B981?style=flat-square" alt="Tamanho do Core" />
</p>

---

**obsidian-cerebrum-mcp** é um servidor pessoal e 100% serverless no padrão [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) que transforma um vault do Obsidian versionado em Git em uma base de conhecimento com **busca semântica** e **edição segura**, acessível a partir de qualquer cliente de IA remoto.

Projetado como uma arquitetura enxuta na edge (~300 linhas somando o Worker e um indexador Node.js sem dependências externas), o sistema combina **Cloudflare Workers**, **Workers AI (`@cf/google/embeddinggemma-2`)**, **Cloudflare Vectorize**, **GitHub REST API** e **GitHub Actions** para operar com custo operacional praticamente zero e rastreabilidade completa via Git.

> **Nota de Portfólio:** Este repositório foi construído e calibrado para o meu próprio vault do Obsidian (`obsidian-cerebrum`) e suas convenções de pastas e frontmatter. Ele está documentado aqui como um estudo de caso de engenharia de sistemas e ferramentas de IA, e não como um produto genérico multi-tenant.

---

## Motivação e Restrições de Projeto

Plugins locais de MCP para Obsidian funcionam muito bem em um único computador, mas deixam de atender quando você quer que clientes de IA na nuvem, apps mobile ou agentes remotos consultem e atualizem suas notas com segurança. O objetivo foi desenhar uma solução remota sob quatro restrições claras:

1. **Nenhum servidor sempre ligado para manter** — arquitetura totalmente serverless rodando na edge da Cloudflare e no GitHub Actions.
2. **Busca semântica de verdade, não apenas busca por nome de arquivo** — embeddings de 768 dimensões com filtros estruturados por metadados (`project`, `folder`, `tag`).
3. **Zero perda silenciosa de dados em escritas feitas por IA** — edições cirúrgicas, validação estrita de caminhos e controle otimista de concorrência nativo do Git, evitando reescritas cegas de notas inteiras.
4. **Complexidade mínima** — base de código pequena e legível, sem ORM, sem frameworks pesados de orquestração e com zero dependências npm no pipeline de indexação.

---

## Fluxo de Ponta a Ponta

<p align="center">
  <img src="./docs/assets/mcp-flow.gif" alt="Demonstração animada do protocolo MCP e do pipeline de indexação do obsidian-cerebrum-mcp" width="92%" />
</p>

*Demonstração animada baseada diretamente em `src/index.ts`, `indexer/index.mjs` e `eval/perguntas.json`: (1) busca semântica autenticada via Workers AI + Vectorize, (2) leitura em tempo real no GitHub e edição cirúrgica com trava por SHA e (3) reindexação agendada com remoção automática de vetores obsoletos.*

---

## Arquitetura

<p align="center">
  <img src="./docs/assets/architecture.svg" alt="Diagrama de Arquitetura Dual-Path Serverless Edge RAG" width="100%" />
</p>

### Modelo de Consistência em Dois Caminhos

Uma separação arquitetural intencional mantém a latência baixa e evita leituras defasadas:

- **Caminho em Tempo Real (`get_note`, `list_notes`, `create_note`, `edit_note`, `append_note`)** — Comunica-se diretamente com a GitHub REST API (`contents` e `git/trees`). Leituras sempre retornam o Markdown exato e atual da branch `main`, e escritas geram commits atômicos com prefixo `mcp:` imediatamente.
- **Caminho de Busca com Consistência Eventual (`search_notes`)** — Gera o embedding da pergunta em linguagem natural na edge com Workers AI e consulta o índice `obsidian` no Cloudflare Vectorize. Um workflow do GitHub Actions (`indexar-vault`) roda a cada 2 horas (`17 */2 * * *`) ou sob demanda (`workflow_dispatch`) para fatiar notas, gerar embeddings, atualizar o índice e limpar vetores órfãos.

---

## Principais Decisões de Engenharia

Mesmo em uma base de ~300 linhas, diversas escolhas voltadas à confiabilidade previnem modos de falha comuns em servidores MCP:

### 1. Autenticação Fail-Closed em Tempo Constante
`src/index.ts` protege `/mcp` usando `crypto.subtle.timingSafeEqual` sobre buffers UTF-8 e recusa todas as requisições caso `MCP_TOKEN` não esteja definido — evitando explicitamente a vulnerabilidade clássica de aceitar `Authorization: Bearer undefined`.

### 2. Concorrência Otimista e Edições Cirúrgicas
Pedir para um LLM reescrever uma nota inteira abre margem para regressões silenciosas e conflitos com edições locais no Obsidian. Em vez disso:
- **`edit_note`** faz substituição exata (`old_text` → `new_text`) e aborta caso `old_text` não apareça **exatamente uma vez** no arquivo.
- Toda escrita envia o `sha` atual do blob Git no `PUT /contents` do GitHub, garantindo que edições concorrentes falhem de forma segura (`409`/`422`) em vez de sobrescrever alterações mais recentes.

### 3. Proteção contra Path Traversal e Pastas de Ferramentas
Antes de qualquer escrita chegar ao GitHub, `okPath()` valida:
- Apenas arquivos `.md`, sem barra inicial (`/`), sem segmentos vazios e sem traversal (`..`).
- Lista explícita de bloqueio para diretórios de ferramentas e configuração (`.obsidian`, `.claude`, `.claudian`, `.agents`, `.git`, `.github`).
- Codificação por segmento com `encodeURIComponent` para lidar corretamente com espaços e acentos em português nos nomes das notas.

### 4. Chunking Consciente de Títulos e Blocos de Código (Zero Dependências)
`indexer/index.mjs` usa exclusivamente módulos nativos do Node.js (`node:fs`, `node:path`, `node:crypto`, `node:child_process` e `fetch` nativo):
- Quebra o Markdown por cabeçalhos `H1–H3` monitorando cercas de código (```` ``` ````), impedindo que comentários `#` dentro de snippets quebrem uma seção.
- Agrupa parágrafos entre `40` e `400` tokens estimados, mesclando fragmentos curtos ao chunk anterior sempre que couberem no limite.
- Extrai `tags: [a, b]` do frontmatter e deriva automaticamente os metadados `folder` e `project` a partir da hierarquia do vault (`projetos/<slug>/...`, `estudos/`, `notas/`).

### 5. Prompt Assimétrico para `embeddinggemma-2` e Validação de Dimensão
Chunks de documentos são vetorizados como `title: {path} > {title} | text: {text}` em lotes de `16`, enquanto consultas usam `task: search result | query: {query}`. Antes de gravar qualquer vetor, o indexador valida a quantidade retornada e o formato de `768` dimensões.

### 6. IDs Determinísticos, Trava contra Clone Vazio e Garbage Collection
Cada chunk recebe um ID determinístico (`sha1("${path}#${index}").slice(0, 32)`). Para evitar que uma falha de checkout do vault apague todo o índice, o script aborta imediatamente se nenhum chunk for gerado (`if (!rows.length) throw`). Após o upsert via `vectors.ndjson`, ele pagina `wrangler vectorize list-vectors` e remove IDs órfãos de notas apagadas ou reduzidas em lotes de `100`.

---

## Ferramentas MCP Expostas

As 6 ferramentas são registradas em `/mcp` com `@modelcontextprotocol/server`, SDK `agents` da Cloudflare (`createMcpHandler`) e validação via `zod`:

| Ferramenta | Modo | Origem / Destino | Parâmetros | Garantia / Comportamento |
| :--- | :---: | :--- | :--- | :--- |
| `search_notes` | Leitura | Workers AI + Vectorize | `query`, `project?`, `folder?`, `tag?`, `top_k?` (`1–20`, padrão `8`) | Busca semântica com filtros de metadados e score de relevância |
| `get_note` | Leitura | GitHub Contents API | `path` | Busca o Markdown bruto e atualizado direto de `GITHUB_REF` |
| `list_notes` | Leitura | GitHub Git Trees API | `folder?` | Lista recursivamente os arquivos `.md` com filtro opcional por pasta |
| `create_note` | Escrita | GitHub Contents API | `path`, `content`, `message?` | Falha se o arquivo já existir; valida caminho via `okPath()` |
| `edit_note` | Escrita | GitHub Contents API | `path`, `old_text`, `new_text`, `message?` | Exige ocorrência única (`n === 1`) + trava otimista por SHA do Git |
| `append_note` | Escrita | GitHub Contents API | `path`, `text`, `message?` | Acrescenta conteúdo ao final de uma nota existente com trava por SHA |

---

## Estrutura do Repositório

```text
obsidian-cerebrum-mcp/
├── src/
│   └── index.ts                  # Cloudflare Worker: auth, 6 tools MCP, GitHub API e Vectorize
├── indexer/
│   └── index.mjs                 # Indexador Node.js zero-deps: chunking, embeddings, upsert e GC
├── eval/
│   └── perguntas.json            # Base inicial de avaliação de retrieval (pergunta → notas esperadas)
├── .github/workflows/
│   └── indexar.yml               # Sincronização agendada (cron: 17 */2 * * * + workflow_dispatch)
├── wrangler.jsonc                # Bindings do Worker (AI, Vectorize "obsidian", vars do GitHub)
├── package.json                  # Dependências de runtime e scripts de deploy/typecheck
└── tsconfig.json                 # Configuração TypeScript estrita (ES2022, bundler resolution)
```

---

## Trade-offs e Limitações Conhecidas

Simplificações intencionais adotadas para a escala de um vault pessoal:

- **Consistência eventual no índice de busca** — Notas criadas ou editadas ficam imediatamente legíveis via `get_note` e `list_notes`, enquanto a busca semântica reflete as mudanças na próxima execução da Action (a cada 2 horas) ou via disparo manual.
- **Upsert em arquivo NDJSON único** — O indexador gera um único `vectors.ndjson` por execução; para vaults acima de ~5.000 chunks, o envio precisaria ser fatiado em lotes (ponto já documentado no código em `indexer/index.mjs`).
- **Parser de frontmatter sob medida** — Faz parsing de `tags: [a, b]` em linha única seguindo a convenção do próprio vault, evitando adicionar um parser YAML completo.
- **Commits diretos na `main`** — Adequado para um vault individual onde o histórico do Git funciona como trilha de auditoria e rollback imediato; em ambiente colaborativo, escritas passariam por pull requests.

---

<details>
<summary><strong>Referência: Configuração e Deploy</strong></summary>

### Stack
- **Runtime:** Cloudflare Workers (`nodejs_compat`, TypeScript strict)
- **SDK MCP:** `@modelcontextprotocol/server`, `agents` (`createMcpHandler`), `zod`
- **Embeddings e Índice:** `@cf/google/embeddinggemma-2` (768 dimensões) + Cloudflare Vectorize (`obsidian`)
- **Sincronização CI/CD:** GitHub Actions (Node 22)

### Segredos e Variáveis Necessárias

| Destino | Variável | Finalidade |
| :--- | :--- | :--- |
| Secret do Worker | `MCP_TOKEN` | Token Bearer exigido nas chamadas a `/mcp` |
| Secret do Worker | `GH_TOKEN` | PAT do GitHub com permissão de leitura/escrita no repositório do vault |
| `wrangler.jsonc` | `GITHUB_REPO`, `GITHUB_REF`, `GITHUB_API` | Repositório alvo do vault e branch (`main`) |
| GitHub Actions | `VAULT_PAT` | Permissão de leitura para checkout do vault privado do Obsidian |
| GitHub Actions | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Inferência na API REST de Workers AI e upsert/limpeza no Vectorize |

### Comandos
```bash
# Verificação de tipos do Worker
npm run typecheck

# Deploy do servidor MCP no Cloudflare Workers
npm run deploy

# Execução local do indexador sobre uma cópia do vault
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... node indexer/index.mjs /caminho/do/vault
```

</details>

---

<p align="center">
  Desenvolvido por <a href="https://github.com/PedroRamosPereira">Pedro Ramos Pereira</a>
</p>
