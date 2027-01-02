Português (BR) · [English](README.en.md)

# obsidian-cerebrum-mcp

Servidor [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) remoto para busca semântica e edição segura de notas em um vault do Obsidian versionado no Git, rodando em Cloudflare Workers e GitHub Actions.

![Arquitetura do obsidian-cerebrum-mcp](./docs/assets/hero.svg)

Construí este projeto para o meu vault pessoal do Obsidian (`obsidian-cerebrum`), para que clientes em nuvem e agentes remotos consigam ler, buscar e editar notas sem depender de um plugin local aberto nem de uma VPS ligada o tempo todo. O código principal tem cerca de 1.600 linhas no total, sem contar testes e avaliação: 1.184 no Worker (`src/`) e 436 no indexador em Node.js (`indexer/`).

## Como funciona

As requisições chegam em `/mcp` no Cloudflare Worker e seguem por um de dois caminhos, dependendo da ferramenta chamada:

- Leituras e escritas diretas (`get_note`, `list_notes`, `create_note`, `edit_note`, `append_note`) falam direto com a API REST do GitHub (`contents` e `git/trees`) na branch `main`. As leituras sempre trazem o arquivo atual, e as escritas geram commits com prefixo `mcp:`.
- A busca semântica (`search_notes`) gera o embedding da consulta na borda via Workers AI (`@cf/google/embeddinggemma-2`, 768 dimensões) e consulta o índice `obsidian` no Cloudflare Vectorize.

A atualização do índice roda fora do caminho de requisição, em `.github/workflows/indexar.yml`. A cada duas horas (`17 */2 * * *`), sob disparo manual (`workflow_dispatch`) ou quando recebe o evento `vault-updated` (`repository_dispatch`), o GitHub Actions faz checkout do vault privado com Node 22, executa `indexer/index.mjs`, gera embeddings só dos trechos novos ou alterados, envia esses vetores para o Vectorize e depois remove os que não existem mais no vault.

## Ferramentas MCP

O servidor registra oito ferramentas em `/mcp` usando `@modelcontextprotocol/server`, o pacote `agents` da Cloudflare (`createMcpHandler`) e schemas `zod`:

| Ferramenta | Modo | Origem | Parâmetros | Comportamento |
| :--- | :--- | :--- | :--- | :--- |
| `search_notes` | Leitura | Workers AI + Vectorize | `query`, `project?`, `folder?`, `tag?`, `top_k?` (1 a 20, padrão 8) | Busca semântica com filtros opcionais de metadados; retorna score, caminho, título da seção e trecho |
| `get_note` | Leitura | GitHub Contents API | `path` | Busca o Markdown bruto e atual direto de `GITHUB_REF` |
| `get_links` | Leitura | GitHub Contents API + Git Trees API | `path`, `folder?` | Lista os wikilinks de uma nota e as notas que apontam para ela; procura backlinks em até 40 notas por chamada |
| `list_notes` | Leitura | GitHub Git Trees API | `folder?` | Lista arquivos `.md` recursivamente, com filtro opcional por pasta |
| `recent_changes` | Leitura | GitHub Commits API | `since`, `folder?`, `limit?` (1 a 20, padrão 15) | Lista notas alteradas desde uma data, olhando até `limit` commits, e indica se a mudança veio do MCP ou foi manual |
| `create_note` | Escrita | GitHub Contents API | `path`, `content`, `message?` | Cria uma nota `.md` nova na `main`; falha se o arquivo já existir |
| `edit_note` | Escrita | GitHub Contents API | `path`, `old_text`, `new_text`, `message?` | Troca `old_text` por `new_text` apenas se ocorrer uma única vez, com trava por SHA do blob |
| `append_note` | Escrita | GitHub Contents API | `path`, `text`, `message?` | Acrescenta texto ao fim de uma nota existente, com trava por SHA do blob |

Além das ferramentas, o servidor publica recursos e prompts para os clientes MCP que os usam:

- Cada nota permitida aparece como recurso `cerebrum://<caminho>`, com as mesmas travas de `get_note`. A listagem falha com erro se o GitHub devolver a árvore truncada.
- Três prompts montam o pedido para o modelo a partir do `slug` de um projeto: `resumir-projeto`, `ideias-de` e `proximos-passos`. Eles só geram o texto do pedido; quem lê as notas é o cliente.

## Detalhes técnicos

A autenticação em `/mcp` valida `Authorization: Bearer <MCP_TOKEN>` usando `crypto.subtle.timingSafeEqual` sobre bytes UTF-8. Um segundo token, `MCP_TOKEN_RO`, é opcional e dá acesso só de leitura: com ele, `create_note`, `edit_note` e `append_note` respondem com erro. Um token que não estiver definido nunca vale, para impedir que uma variável ausente deixe passar `Bearer undefined`; sem nenhum dos dois, o Worker responde `401 Unauthorized` para qualquer requisição.

As ferramentas de escrita evitam reescrever arquivos inteiros e previnem sobrescrita silenciosa. A função `okPath()` bloqueia caminhos que não terminam em `.md`, começam com `/`, contêm `\`, têm segmentos vazios ou `..`, ou passam, em qualquer nível, por pastas de configuração (`.obsidian`, `.claude`, `.claudian`, `.agents`, `.git`, `.github`). Cada segmento do caminho passa por `encodeURIComponent`, e o conteúdo usa conversão base64 compatível com UTF-8 para lidar com espaços e acentos em português. A variável opcional `ALLOWED_READ_FOLDERS` limita ainda de quais pastas `get_note` e `get_links` podem ler o conteúdo; sem ela, ou com `*`, vale só `okPath()`. Em atualizações, `edit_note` aborta se `old_text` não aparecer exatamente uma vez no arquivo, e tanto `edit_note` quanto `append_note` enviam o `sha` atual do blob no `PUT /contents` para que o GitHub recuse edições concorrentes com `409` ou `422`.

Com `ENABLE_RERANK` ligado, `search_notes` busca 20 trechos no Vectorize, envia a pergunta e os trechos (até 2.000 caracteres cada) ao `@cf/baai/bge-reranker-base` e devolve os `top_k` melhores. O score mostrado passa a ser o do reranker, que não é comparável com a similaridade de cosseno. Se a chamada falhar, a ordem do Vectorize é mantida e o erro vai para o log do Worker. Cada busca passa a fazer duas chamadas ao Workers AI.

Com `ENABLE_BOOST` ligado, `search_notes` soma ao score um bônus da pasta e outro da data da nota (`updated_at`) e mostra o score já somado. A data vem do último commit que tocou a nota; sem o histórico completo do Git, vem de `updated` ou `created` no frontmatter e, por fim, da data do arquivo. Ela fica só nos metadados e não entra no ID do trecho. Por isso um trecho que não mudou mantém a data de quando foi gravado, e os vetores gravados antes desta versão ficam sem o bônus de data até serem refeitos.

Para o índice atualizar logo depois de um push no vault, copie `docs/vault-dispatch.yml` para o repositório do vault e cadastre lá o secret `INDEXER_DISPATCH_PAT`, um token fine-grained com `Contents: Read and write` só neste repositório. Notas gravadas pelo Worker também são commits no vault e passam pelo mesmo caminho. Quem preferir não mexer no vault pode definir `INDEX_DISPATCH_REPO`: o Worker então envia o evento depois de cada gravação, com o secret `INDEX_DISPATCH_TOKEN` ou, na falta dele, com `GH_TOKEN`. Usar os dois juntos só repete o pedido. As execuções da Action entram em fila, uma por vez.

O indexador grava as três primeiras tags em `tag`, `tag2` e `tag3`, e todas em `tags`. Com o filtro `tag`, `search_notes` faz uma consulta ao Vectorize para cada campo de `TAG_METADATA_SLOTS` e junta os resultados. Cada campo precisa de um índice de metadados criado **antes** de os vetores serem gravados. Sem a variável, ele usa o índice de `tag` e procura as outras tags entre os 50 trechos mais próximos da consulta.

Com `ENABLE_HYBRID` ligado, `search_notes` também procura as palavras da pergunta numa tabela FTS5 do D1 (binding `DB`), sem diferenciar acentos nem maiúsculas, e junta as duas listas de 20 trechos pela posição de cada um (RRF). O score mostrado vai de 0 a 1 e mede essa posição, não a similaridade. Os outros passos opcionais vêm depois. Se o D1 falhar, a busca segue só com o Vectorize. Para encher a tabela, crie a variável `D1_DATABASE` (`cerebrum-fts`) no repositório do GitHub: no fim de cada execução, o indexador compara os IDs e grava só a diferença. O `CLOUDFLARE_API_TOKEN` da Action precisa então de permissão de edição no D1. O banco guarda o texto dos trechos.

O indexador (`indexer/index.mjs`) usa apenas módulos nativos do Node.js (`node:fs`, `node:path`, `node:crypto`, `node:child_process` e `fetch`) e delega as operações no Vectorize para `npx wrangler vectorize`. Ele percorre `projetos/`, `estudos/` e `notas/`, deixando `linkedin/` e outras pastas da raiz de fora, e pula as mesmas pastas de configuração que `okPath()` bloqueia, em qualquer nível. Se uma dessas três pastas não existir no checkout, o script aborta com erro antes de qualquer gravação, para que uma pasta renomeada ou ausente não apague os vetores dela. O corte do Markdown respeita títulos de `H1` a `H3` e acompanha blocos de código cercados por crases ou `~~~` para que comentários com `#` dentro de código não quebrem seções. Os parágrafos são agrupados entre 40 e 400 tokens estimados (`caracteres / 3.5`), juntando trechos curtos ao bloco anterior quando cabem no limite.

Os embeddings seguem o formato assimétrico esperado pelo `embeddinggemma-2`: os chunks são enviados em lotes de 16 como `title: {path} > {title} | text: {text}`, enquanto as consultas usam `task: search result | query: {query}`. Antes de gravar, o script confere se o tamanho do lote retornado bate com a entrada e se cada vetor tem 768 dimensões.

Para testar se os campos do frontmatter ajudam a busca, `EMBED_FRONTMATTER_MODE` (ou `--frontmatter-mode`) muda só o texto que vira embedding. O padrão `off` mantém o formato acima. `real` acrescenta `aliases`, `projeto` e todas as tags da nota; `placebo` acrescenta os campos de outra nota, sorteada com `EMBED_PLACEBO_SEED` (padrão `42`), para separar o efeito do conteúdo do efeito de ter mais texto. O trecho devolvido na busca não muda. **Atenção:** `real` e `placebo` refazem todos os vetores de notas com esses campos no índice `obsidian`, o mesmo que o Worker usa, e a próxima execução agendada, em `off`, refaz tudo de novo.

O ID de cada chunk são os 32 primeiros caracteres hexadecimais do SHA-256 de versão do formato, modelo, caminho, título, tags e texto, mais o contexto do frontmatter quando ele está ligado. Qualquer mudança em um deles gera um ID novo, e o que não mudou mantém o seu. O script lista os IDs do índice com `wrangler vectorize list-vectors`, gera embeddings só dos que faltam, grava `vectors.ndjson` e só então apaga os antigos, em lotes de 100. Se a geração ou o envio falhar, nada é apagado. Sem nada novo, ele não chama a API de embeddings nem grava, mas ainda remove o que sobrou de notas apagadas. Se nenhum chunk for gerado (por exemplo, em um checkout vazio), aborta antes de tocar no índice.

## Estrutura do repositório

```text
obsidian-cerebrum-mcp/
├── src/
│   ├── index.ts                  # Cloudflare Worker: auth Bearer, 8 ferramentas MCP, recursos, prompts, GitHub + Vectorize
│   ├── annotations.ts            # Dicas de cada ferramenta (somente leitura, destrutiva)
│   ├── auth.ts                   # Quem pode entrar: token completo ou só de leitura
│   ├── boost.ts                  # search_notes: bônus opcional por pasta e data, sem rede
│   ├── dispatch.ts               # Pedido de indexação depois de gravar uma nota, sem rede
│   ├── env.d.ts                  # Tipos das variáveis opcionais
│   ├── hybrid.ts                 # search_notes: busca por palavras no D1 e junção com o Vectorize
│   ├── links.ts                  # get_links: wikilinks e backlinks, sem rede
│   ├── mcp-config.ts             # Tempos de cache do MCP 2026-07-28
│   ├── paths.ts                  # okPath() e okReadPath(): quais caminhos podem ser lidos e escritos
│   ├── recent-changes.ts         # recent_changes: resumo dos commits, sem rede
│   ├── rerank.ts                 # search_notes: reordenação opcional, sem rede
│   ├── resources-prompts.ts      # Recursos cerebrum:// e prompts, sem rede
│   └── tags.ts                   # search_notes: filtro por qualquer uma das tags indexadas, sem rede
├── indexer/
│   ├── index.mjs                 # Lista IDs, gera embeddings do que é novo, grava e limpa o índice
│   ├── lib.mjs                   # Funções sem rede: leitura do vault, chunker, IDs e metadados
│   ├── frontmatter.mjs           # Parser de tags do frontmatter
│   ├── fts-export.mjs            # SQL que sincroniza os trechos com o D1 (busca por palavras)
│   ├── dates.mjs                 # Data de cada nota: último commit, frontmatter ou arquivo
│   ├── embed-context.mjs         # Campos do frontmatter no texto do embedding (off, real, placebo)
│   └── *.test.mjs                # Testes do indexador, com índice e embeddings falsos
├── eval/
│   ├── run.mjs                   # npm run eval: recall@5 e MRR contra o Worker publicado
│   ├── metrics.mjs               # Cálculo das métricas, sem rede
│   ├── run.test.mjs              # Testes da avaliação, com um Worker falso
│   └── perguntas.json            # Perguntas da avaliação (pergunta -> caminhos esperados)
├── test/
│   └── *.test.ts                 # Testes do Worker: caminhos, anotações, cache, links, mudanças recentes, recursos, prompts e busca
├── migrations/0001_chunks_fts.sql # Tabela e índice de palavras (FTS5) do D1
├── docs/assets/hero.svg          # Diagrama da arquitetura
├── docs/vault-dispatch.yml       # Workflow opcional para o repositório do vault: avisa o indexador a cada push
├── .github/workflows/
│   ├── indexar.yml               # Sincronização agendada do vault (cron: 17 */2 * * *, workflow_dispatch e repository_dispatch)
│   └── testes.yml                # Typecheck e testes em PRs e em push na master
├── wrangler.jsonc                # Bindings do Worker (AI, Vectorize "obsidian", D1 "cerebrum-fts", variáveis do repo)
├── worker-configuration.d.ts     # Tipos dos bindings, gerados pelo wrangler
├── package.json                  # Dependências e scripts (deploy, typecheck, test, eval)
├── tsconfig.json                 # TypeScript strict (ES2022, resolução bundler)
└── LICENSE                       # ISC
```

## Limitações conhecidas

O repositório foi feito para um único vault pessoal e aceita algumas limitações:

- O índice de busca tem consistência eventual. Notas criadas ou editadas aparecem na hora em `get_note` e `list_notes`, mas só entram em `search_notes` na próxima execução da Action (a cada duas horas), em um disparo manual ou poucos minutos depois do push, se o vault tiver o workflow de `docs/vault-dispatch.yml`.
- O parser de frontmatter (`indexer/frontmatter.mjs`) lê `tags: [a, b]` em uma linha e listas YAML em bloco (`tags:` seguido de `- a`). O filtro `tag` da busca só enxerga as três primeiras tags da nota.
- Os vetores novos de cada execução vão em um único `vectors.ndjson`. Se houver mais de cerca de 5.000 chunks novos de uma vez, será preciso dividir o envio em vários arquivos.
- As ferramentas de escrita fazem commit direto na `main`, usando o histórico do Git como registro e reversão. `okPath()` restringe `get_note`, `get_links` e as escritas a notas `.md` fora das pastas de configuração, e `ALLOWED_READ_FOLDERS` restringe só a leitura de conteúdo. As escritas não usam essa lista, `recent_changes` mostra caminhos fora dela, e `list_notes` não aplica filtro nenhum e lista todos os `.md` da árvore de `GITHUB_REF`.
- `eval/perguntas.json` tem apenas uma pergunta de exemplo, então o resultado de `npm run eval` ainda não diz nada sobre a qualidade da busca. O script pede 20 trechos ao `search_notes`, o máximo da ferramenta, e conta notas distintas: uma nota esperada que não apareça neles vale zero no MRR.

## Configuração e comandos

O Worker exige dois secrets (`MCP_TOKEN` e `GH_TOKEN`), aceita um terceiro opcional (`MCP_TOKEN_RO`, só leitura) e usa três variáveis definidas em `wrangler.jsonc` (`GITHUB_REPO`, `GITHUB_REF`, `GITHUB_API`). A Action do GitHub exige `VAULT_PAT` (leitura no repositório do vault), `CLOUDFLARE_ACCOUNT_ID` e `CLOUDFLARE_API_TOKEN`.

Variáveis opcionais do Worker, também em `wrangler.jsonc`:

| Variável | Valor no repositório | Efeito |
| :--- | :--- | :--- |
| `ALLOWED_READ_FOLDERS` | `projetos,estudos,notas` | Pastas de onde `get_note`, `get_links` e os recursos podem ler conteúdo |
| `ENABLE_RERANK` | `false` | Com `true`, `search_notes` busca 20 trechos e o `bge-reranker-base` refaz a ordem |
| `ENABLE_BOOST` | `false` | Com `true`, `search_notes` soma um bônus por pasta e por data ao score de 20 trechos e refaz a ordem |
| `BOOST_FOLDER_WEIGHTS` | ausente (`projetos:0.05,estudos:0.02,notas:0.01`) | Bônus de cada pasta; só vale com `ENABLE_BOOST` |
| `BOOST_RECENCY_WEIGHT` | ausente (`0.05`) | Bônus máximo de uma nota alterada hoje; cai com uma constante de 30 dias |
| `INDEX_DISPATCH_REPO` | ausente | Repositório (`dono/nome`) cuja Action de indexação o Worker avisa depois de gravar uma nota; desnecessário com o workflow do vault |
| `TAG_METADATA_SLOTS` | `tag,tag2,tag3` | Campos de tag com índice de metadados no Vectorize, usados pelo filtro `tag` |
| `ENABLE_HYBRID` | `false` | Com `true`, `search_notes` junta a busca por palavras do D1 com a do Vectorize |

```bash
# Validar tipos do Worker
npm run typecheck

# Rodar os testes (sem rede)
npm test

# Criar um token só de leitura (opcional; o comando pede o valor e republica o Worker)
npx wrangler secret put MCP_TOKEN_RO

# Publicar no Cloudflare Workers
npm run deploy

# Criar os índices de metadados dos filtros (uma vez, antes da primeira indexação)
for campo in project folder tag tag2 tag3; do
  npx wrangler vectorize create-metadata-index obsidian --property-name=$campo --type=string
done

# Criar a tabela da busca por palavras no D1 (uma vez, antes de ligar ENABLE_HYBRID)
npx wrangler d1 migrations apply cerebrum-fts --remote

# Rodar o indexador localmente contra um checkout do vault
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... node indexer/index.mjs /caminho/do/vault

# O mesmo, com os campos do frontmatter no embedding (regrava o índice real; veja Detalhes técnicos)
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... node indexer/index.mjs /caminho/do/vault --frontmatter-mode=real

# Medir a busca do Worker publicado com eval/perguntas.json (recall@5 e MRR; só lê o índice)
MCP_URL=https://<seu-worker>/mcp MCP_TOKEN=... npm run eval
```

## Licença

[ISC](LICENSE)
