# Arquitectura

Estado en la S11, más las piezas 1 a 6 de la [migración](stack-objetivo.md). Este documento se actualiza en el mismo PR que cambia un módulo, un puerto o un adaptador. Las decisiones detrás de él están en [`docs/adr/`](adr/README.md).

## Módulos, puertos y adaptadores

El dominio es puro: cada caso de uso recibe sus dependencias como puertos (`deps`) y devuelve un `Result`, nunca lanza errores de negocio. Los adaptadores viven en subcarpetas del módulo.

```mermaid
flowchart LR
  subgraph catalog["src/catalog · HU-01"]
    direction TB
    cs["createSubdivision"]
    cub["createUnitBatch"]
    auth["canManageSection<br/>canManageSubdivision"]
    norm["normalize*"]
    pc["SubdivisionRepository<br/>UnitRepository"]
    cs --> auth & norm & pc
    cub --> auth & norm & pc
  end

  subgraph accounts["src/accounts · HU-02"]
    direction TB
    ir["inviteResident"]
    email["normalizeEmail"]
    ir --> email
    pa["AccountRepository<br/>ActivationCodes<br/>InvitationSender"]
    ir --> pa
  end

  ir -. "escenarios 8 y 11: reutilizará canManage*" .-> auth

  subgraph rules["src/rules · HU-12"]
    direction TB
    pai["publishAndIndex<br/>editAndIndex"]
    cr["createRulebook"]
    pub["publishArticle"]
    ed["editArticle<br/>withdrawArticle"]
    ind["indexPendingArticles"]
    split["splitIntoChunks"]
    sr["searchRules"]
    brp["buildRulesPrompt"]
    pr["RulebookRepository<br/>RuleArticleRepository<br/>RuleSearch<br/>Embedder"]
    pai --> pub & ed & ind
    ind --> split
    cr & pub & ed & ind & sr --> pr
  end

  cr & pub & ed & ind --> auth

  subgraph adapters["Adaptadores"]
    direction TB
    imc["InMemoryCatalog"]
    ima["InMemoryAccounts<br/>FakeActivationCodes<br/>RecordingSender"]
    imr["InMemoryRules<br/>FakeEmbedder"]
    voy["VoyageEmbedder"]
    pg["PostgresCatalog<br/>PostgresAccounts<br/>PostgresRules"]
  end

  pc -. implementa .- imc
  pa -. implementa .- ima
  pc -. implementa .- pg
  pa -. implementa .- pg
  pr -. implementa .- imr
  pr -. implementa .- pg
  pr -. implementa .- voy

```

`inviteResident` normaliza el correo, rechaza los correos que ya tienen cuenta y solo envía el código después de guardar (escenarios 1, 4, 5 y 38 de HU-02). Todavía no comprueba rol, ámbito ni formato del correo: ningún escenario implementado lo pide aún (escenarios 8, 12 y 13 a 21). Cuando lo haga, reutilizará `canManageSubdivision` de `catalog`.

## Asistente (`src/assistant/`)

Responde preguntas sobre los reglamentos ([spec](../specs/asistente-reglamento.md)) con un bucle de LangGraph ([ADR-0018](adr/0018-bucle-con-langgraph.md)). La pantalla `/assistant` envía cada pregunta a `POST /v1/assistant/answers`, que responde con eventos (`askAssistant`), uno por línea, según llegan; `chat.ts` decide qué muestra cada uno. `src/server/services.ts` conecta los servicios reales, y el modelo sale de `ASSISTANT_MODEL` (`model.ts`). La aplicación usa `create-agent-loop.ts`; `state-graph-loop.ts`, armada a mano, es una referencia. Las dos pasan el mismo contrato. `toolbox.ts` decide qué herramientas recibe cada rol. Los E2E no usan un modelo: `e2e/local.ts` nombra uno que no existe.

**Fallos del modelo (S12).** `resilient-model.ts` es un middleware del bucle con `createAgent`: ante un fallo temporal (`transient-failure.ts`) repite la llamada una vez y, si vuelve a fallar, responde el modelo de `ASSISTANT_FALLBACK_MODEL`. Antes avisa a la pantalla con `restart`, para que retire el texto parcial. Ningún proveedor reintenta por su cuenta: `model.ts` lo apaga. La búsqueda tiene su propio reintento, en `VoyageEmbedder`, y las herramientas nunca se repiten.

**Inyección de prompt (S12).** Ninguna herramienta acepta un destino, y las del sitio no reciben argumentos del modelo; lo que devuelven llega dentro de `<sitio>`, escapado (`site-inspector.ts`). `prompt-injection.test.ts` ataca con un modelo simulado que obedece siempre al atacante, y falla si aparece una herramienta o un argumento nuevo.

**Trazas (S12).** `askAssistant` las apaga siempre (`tracing.ts`), aunque la configuración las encienda. Las evaluaciones usan el bucle directamente y sí pueden enviarlas a LangSmith.

**Límite de preguntas (S12).** 20 por persona en 24 horas. Lo aplica la base: `private.record_question` atiende las preguntas de cada persona de una en una, así que dos a la vez no pueden pasarse. La app no puede leer ni borrar ese registro, y `Threads.ask` lo llama antes de cambiar la conversación.

**Conversaciones (S11).** Cada pregunta continúa una conversación (`threadId`). El puerto `Threads` (`ports.ts`) dice cuáles son de quien pregunta; sus adaptadores son `InMemoryThreads` y `PostgresThreads`, sobre `assistant_threads` con RLS, y cumplen `threads.contract.ts`. Solo después de esa comprobación se abre el checkpointer, `PostgresSaver` sobre el esquema `assistant_memory` (`postgres/memory.ts`), que no actúa como un usuario: lo construye `src/server/services.ts`. `conversation.ts` reconstruye lo que muestra la pantalla al abrirla. `history.ts` decide lo que recibe el modelo: las 5 últimas preguntas, nunca una petición de herramienta sin su resultado y, en las preguntas, sin correos, teléfonos ni tarjetas (`personal-data.ts`) ([ADR-0019](adr/0019-recortar-no-resumir.md)).

**Aprobación (S11).** La administración tiene `withdraw_article` (`withdraw-article-tool.ts`), que pausa el grafo con `interrupt()` antes de retirar. `postgres/postgres-withdraw.ts` lee el artículo bajo RLS y lo retira con `withdrawArticle` de HU-12. La pregunta termina con un evento `approval`; la ruta acepta después las decisiones (`request.ts`) y `decideApprovals` reanuda. Solo el bucle de `createAgent` pausa (ADR-0018).

```mermaid
flowchart LR
  inicio(("pregunta")) --> model["model<br/>llama al modelo"]
  model -- "pide herramientas" --> tools["tools<br/>search_rules"]
  tools -- "resultados" --> model
  model -- "no pide más" --> fin(("respuesta"))
  model -- "5 vueltas" --> na(("NO_ANSWER"))
  tools -. "solo administración" .-> mcp["site-inspector<br/>MCP por HTTP"]
  tools -- "búsqueda caída" --> un(("UNAVAILABLE"))
  tools --> sr["searchRules<br/>en nombre de quien pregunta"]
  tools -. "withdraw_article" .-> pausa(("approval<br/>interrupt()"))
  pausa -- "decideApprovals" --> tools
```

## Base de datos (`database/`)

PostgreSQL 18 en Docker ([ADR-0024](adr/0024-postgresql-18.md)). `pnpm run db:start` la arranca, `db:reset` la reconstruye desde cero con los datos de prueba y `db:migrate` aplica solo lo nuevo, sin borrar datos.

El esquema se cambia solo con migraciones, y estas solo añaden. Las tablas se declaran en `src/postgres/schema.ts` y se generan con `drizzle-kit`; lo demás se escribe a mano:

| Migración | Contenido |
|---|---|
| `0000_roles.sql` | pgvector y los roles `condominia_app` y `condominia_server` |
| `0001_tables.sql` | Generada: el catálogo, las cuentas, la auditoría, los reglamentos, las conversaciones y el esquema `auth` |
| `0002_security.sql` | RNF-05: permisos, funciones de `private` y políticas ([ADR-0012](adr/0012-rls-con-rol-propio.md)); auditoría de solo inserción |
| `0003_assistant_memory.sql` | El esquema `assistant_memory` de `PostgresSaver`; borrar una conversación borra lo que guardó |
| `0004_assistant_questions.sql` | Generada: quién preguntó al asistente y cuándo |
| `0005_question_limit.sql` | `private.record_question`, que cuenta y registra cada pregunta en un solo paso |

- **Datos de prueba:** usuarios y contraseñas en [`datos-de-prueba.md`](datos-de-prueba.md).
- **Cerrada por defecto:** todas las tablas tienen RLS y nadie tiene privilegios hasta que una migración los concede a `condominia_app`.
- **El servidor se conecta como `condominia_server`** ([ADR-0026](adr/0026-sesion-con-better-auth.md)), que solo alcanza las sesiones y la memoria del asistente. Para leer lo demás tiene que actuar por un usuario, con `asUser`.
- **La normalización vive en el dominio:** la base guarda la forma normalizada y garantiza que no se repita.

Los adaptadores están en `src/<módulo>/postgres/` y comparten `src/postgres/`: `database.ts`, con las transacciones y el usuario de cada una, y `schema.ts`, las tablas para Drizzle ([ADR-0025](adr/0025-drizzle.md)). `schema.integration.test.ts` comprueba que coincida con la base. De las cuentas, solo el repositorio: los códigos y el envío de invitaciones siguen siendo dobles.

## API (`src/api/`)

Lo que el navegador puede leer y escribir, en `/v1`, con Hono ([ADR-0023](adr/0023-api-con-hono.md), [spec](../specs/api.md)). Una ruta no tiene reglas: llama a un caso de uso o a una consulta y traduce el resultado a HTTP.

```mermaid
flowchart LR
  nav["Navegador"] -- "/v1" --> host["src/server<br/>Worker"]
  host --> wa["withAccess<br/>¿quién es y qué puede hacer?"]
  wa --> only["only(pantalla)<br/>¿su rol la abre?"]
  only --> r["ruta"]
  r --> uc["casos de uso<br/>consultas<br/>asistente"]
  uc --> as["transactAs(userId)"]
  as --> db[("Postgres<br/>con RLS")]
```

`createApi` recibe sus servicios (`services.ts`) en cada petición y no sabe quién la sirve; los conecta `src/server/services.ts`.

`records.ts` escribe una línea por petición y otra por respuesta del asistente, sin datos de nadie, para medir los [SLO](slo.md).

`src/access/` decide el acceso de cada persona ([`specs/acceso.md`](../specs/acceso.md)). Quién es lo dice `src/access/postgres/sessions.ts`, con better-auth ([ADR-0026](adr/0026-sesion-con-better-auth.md)).

## Servidor (`src/server/`)

El Worker de Cloudflare ([ADR-0022](adr/0022-cloudflare-workers.md)). `worker.ts` da la API; los archivos de la web los sirve la plataforma. `services.ts` conecta las piezas con la base y las variables de entorno, **de nuevo en cada petición**: un Worker no puede reutilizar una conexión que abrió otra. La conexión llega siempre de Hyperdrive (`database-url.ts`, [ADR-0032](adr/0032-despliegue-cloudflare-y-neon.md)): en local, su modo local va directo a la base, sin repartir conexiones.

En local corre en workerd, el mismo motor, tanto en `pnpm run dev` como en `pnpm run build && pnpm run start`. Para que la administración pueda consultar el sitio con el asistente, arranca aparte `pnpm run site-inspector`.

## Web (`src/client/`)

Una aplicación de Vue que corre entera en el navegador ([ADR-0031](adr/0031-web-con-vue.md)). Para abrirla en local: `pnpm run db:start`, copiar `.dev.vars.example` a `.dev.vars` y `pnpm run dev`.

```mermaid
flowchart LR
  router["router.ts"] --> frame["app-frame<br/>quién ha entrado y menú"]
  frame --> page["pages/*<br/>una por dirección"]
  page --> load["useLoad<br/>leer"]
  page --> form["useForm<br/>escribir"]
  load & form --> call["api.ts<br/>cliente tipado"]
  call -- "/v1" --> api["src/api"]
  call -. "sin sesión o sin acceso" .-> session["session.ts"]
  session -.-> frame
```

- **No autoriza:** lo hace la API en cada petición. El menú solo evita ofrecer lo que no funcionaría.
- **Del servidor solo importa tipos.** Lo impiden el lint y la compilación (`vite.config.ts`).
- **Comparte con el servidor** lo que es puro: `src/dashboards/list-params.ts`, `src/dashboards/pages.ts`, `src/assistant/chat.ts` y `src/assistant/messages.ts`.

`src/dashboards/` decide qué pantallas abre cada rol y lee lo que muestran ([`specs/consultas.md`](../specs/consultas.md)). Todas las tablas son `DataTable`.

`src/ui/` es el catálogo de componentes, con los tokens en `src/ui/global.scss` ([ADR-0030](adr/0030-scss-modules-y-reka-ui.md)). Un componente nuevo lleva su historia. Se ve con `pnpm run storybook`, y `src/design-system.test.ts` obliga a usarlo ([ADR-0015](adr/0015-storybook.md)).

## Herramientas del harness (`tools/`)

`tools/` no es dominio: son piezas que amplían el harness del agente y viven fuera de `src/`. Comparten las reglas de calidad del dominio: `tsc` estricto, los mismos umbrales de cobertura y Stryker.

```mermaid
flowchart LR
  cc["Claude Code<br/>(host)"] -- "stdio · JSON-RPC<br/>.mcp.json" --> main
  subgraph si["tools/site-inspector · ADR-0005"]
    direction TB
    main["main.ts<br/>lee SITE_INSPECTOR_ROOT"]
    server["server.ts<br/>list_public_assets<br/>read_sitemap<br/>inspect_html_pages"]
    assets["assets.ts"]
    sitemap["sitemap.ts"]
    html["html.ts · parse5"]
    main --> server --> assets & sitemap & html
  end
  assets & sitemap & html -- "solo lectura,<br/>sin seguir symlinks" --> dist[("SITE_INSPECTOR_ROOT<br/>p. ej. arlequin-dev/dist")]

  subgraph skill[".claude/skills/auditar-sitio · ADR-0006"]
    direction TB
    md["SKILL.md<br/>hechos → juicio → reporte"]
    rules["reglas.json<br/>20 reglas"]
  end
  cc -. "/auditar-sitio" .-> md
  md -- escribe --> report[("docs/calidad/tech-lead/<br/>&lt;sitio&gt;.json")]

  subgraph tlr["tools/tech-lead-report · ADR-0006"]
    direction TB
    cli["main.ts → run.ts<br/>exit 0 · 1 · 2"]
    validate["validate.ts<br/>gradeFor, validateReport"]
    schema["schema.ts · Zod"]
    cli --> validate --> schema
  end
  hook[".claude/hooks/validar-reporte.sh<br/>PostToolUse + Stop"] --> cli
  cli -- valida --> report
  validate -. "reglas" .-> rules
  validate -. "listAssets: la evidencia existe" .-> assets
```

| Pieza | Qué hace | Cómo se prueba |
|---|---|---|
| `server.ts` | Registra las tools con `outputSchema` y separa un hallazgo (resultado normal) de un fallo de la herramienta (`isError`) | `server.test.ts`: un `Client` real por `InMemoryTransport` |
| `assets.ts`, `sitemap.ts`, `html.ts` | Leen la raíz sin salir de ella y devuelven datos estructurados, nunca el contenido de los archivos. El único texto libre es `untrusted.title`, saneado y truncado | `list-public-assets.test.ts`, `read-sitemap.test.ts`, `inspect-html-pages.test.ts`, con sitios temporales |
| `site-inspector/main.ts` | Punto de entrada: por stdio o, con `--http`, para el asistente (`http.ts`). Los logs van a stderr | `main.test.ts` lanza el proceso real. Queda fuera de la cobertura y de Stryker porque v8 no ve el proceso hijo |
| `tech-lead-report/schema.ts`, `validate.ts` | Contrato del reporte y todo lo que un script puede comprobar de él, incluida la nota calculada | `validate.test.ts` |
| `tech-lead-report/run.ts`, `main.ts` | CLI: 0 válido, 1 reporte inválido (lo corrige el agente), 2 harness mal configurado (lo corrige una persona) | `run.test.ts`; `main.test.ts` lanza el proceso |
| `auditar-sitio/reglas.json` | Catálogo que cita cada hallazgo | `catalog.test.ts`, dentro de `pnpm run check` |
| `guardrails/check-green.sh` | G2: tests apagados por texto, `pnpm run check` y tests saltados según Vitest. Fuente única del hook `exigir-verde.sh` y de la CI. En la CI corre con `--require-check`: sin script `check` o sin resumen de Vitest no hay verde | `test-check-green.sh` (modo CI, también en la CI) y `.claude/hooks/test-exigir-verde.sh` (a través del hook) |
| `guardrails/adr/check.ts`, `run.ts`, `main.ts` | G3: cada dependencia añadida o quitada está nombrada en un ADR del PR, o la descripción declara «Sin ADR: <motivo>». Sale con 0 si cumple, 1 si no (lo corrige quien abre el PR) y 2 si está mal configurado | `check.test.ts`, `run.test.ts` con repos de git temporales (incluido el caso del PR #4) y `main.test.ts` |
| `guardrails/adr-review/` | Revisor de las excepciones de G3: `review.ts` (prompt y comentario), `anthropic-judge.ts` (una petición a la API de Claude, sin herramientas, salida estructurada), `review-run.ts` (solo llama al modelo si hay excepción; política de ADR leída de la base) | `review.test.ts` (contratos exactos), `anthropic-judge.test.ts` (cliente simulado), `review-run.test.ts` (repos de git temporales y juez falso) |

## Qué prueba cada nivel

```mermaid
flowchart TB
  e2e["E2E · Playwright"]
  int["Integración · Postgres con RLS"]
  contract["Contrato · *.contract.ts<br/>el mismo comportamiento para cada adaptador"]
  acc["Aceptación · hu-NN.test.ts<br/>un test por escenario de la spec"]
  unit["Unidad · authorization, normalize"]
  e2e --- int --- contract --- acc --- unit

  specs["specs.test.ts<br/>specs ↔ tests"] -. vigila .-> acc
  stryker["Stryker · pnpm run mutation<br/>¿los tests comprueban algo?"] -. mide .-> unit & acc & contract
```

| Nivel | Archivos | Qué demuestra |
|---|---|---|
| Unidad | `authorization.test.ts`, `normalize.test.ts` | Las funciones puras, sin el caso de uso que las tape |
| Aceptación | `hu-01.test.ts`, `hu-02.test.ts` | Cada escenario implementado de la spec, con su mismo nombre |
| Contrato | `catalog-repository.contract.ts`, `accounts-repository.contract.ts`, `assistant-loop.contract.ts`, `threads.contract.ts` | Que el doble y Postgres se comportan como dice el puerto; en el asistente, que el bucle cumple su spec |
| Integración | `src/**/*.integration.test.ts` | Los contratos contra Postgres, bajo RLS, la concurrencia real y la API entera: `pnpm run test:integration`. Necesita la base arrancada: corre en la CI, no en `pnpm run check` |
| Base de datos | `database/tests/*.test.sql` | Las restricciones del esquema y el aislamiento entre usuarios, con pgTAP: `pnpm run test:db`. Necesita la base arrancada: corre en la CI, no en `pnpm run check` |
| E2E | `e2e/*.spec.ts` | Los flujos principales en un navegador real, con la web compilada: acceso, aislamiento, altas y tablas. `pnpm run test:e2e`. Necesita la base arrancada y **reinicia la base local**: corre antes de cada push y en la CI |
| Sincronía | `specs.test.ts` | Que specs y tests no se separan |

## Guardarraíles

| Dónde | Qué | ADR |
|---|---|---|
| `pnpm run check` | `tsc`, lint y formato con Vite+, la suite completa y los umbrales de cobertura | [0001](adr/0001-vitest.md), [0021](adr/0021-pnpm-y-vite-plus.md) |
| `pnpm run mutation` | Puntuación de mutantes; falla por debajo del 85 %. Clasificación: [`calidad/mutantes-s4.md`](calidad/mutantes-s4.md) | [0002](adr/0002-mutation-testing.md) |
| Revisión adversarial | Informe arbitrado de la S4: [`calidad/revision-adversarial-s4.md`](calidad/revision-adversarial-s4.md) | — |
| `.claude/hooks/` | Commit solo en verde; test antes que código; no debilitar tests; las llaves de `.dev.vars` no llegan al agente ([reporte §5.1](security/reporte.md#51-claude-code-y-las-llaves)) | [0004](adr/0004-guardarrailes-tdd.md) |
| `.githooks/pre-commit` | Cada commit en verde por sí solo: copia el índice a una carpeta temporal y corre ahí `check-green.sh`. Lo lanza git y se activa con `pnpm install` | [0009](adr/0009-cada-commit-en-verde.md) |
| `.github/workflows/guardrails-green.yml` | G2 en cada PR a `main`: el mismo `check-green.sh` del hook, ahora sin depender de la máquina ni del agente. Origen: [`harness/auditoria-reglas.md`](harness/auditoria-reglas.md) | [0007](adr/0007-guardarrailes-en-ci.md) |
| `.github/workflows/database.yml` | Esquema, RLS y adaptadores contra un PostgreSQL real en cada PR a `main`. Obligatorio | [0012](adr/0012-rls-con-rol-propio.md) |
| `tools/seed/` | Los datos ficticios de una base publicada nunca llevan la contraseña pública. `pnpm run test:seed` | [0032](adr/0032-despliegue-cloudflare-y-neon.md) |
| `.githooks/pre-push` | Ni secretos ni workflows inseguros, y los E2E en verde, antes de subir | [0016](adr/0016-e2e-playwright.md), [0029](adr/0029-seguridad-en-ci.md) |
| `.github/workflows/web.yml` | La web compila y pasa los E2E, en cada PR a `main`. Obligatorio | [0013](adr/0013-web-con-nextjs.md) |
| `.github/workflows/guardrails-adr.yml` | G3 en cada PR a `main`, también al editar la descripción. La descripción entra solo por `env:` | [0007](adr/0007-guardarrailes-en-ci.md) |
| Paso «migraciones aditivas» en `guardrails-adr.yml` | Un PR no edita una migración fusionada ni trae una que pierda datos, salvo «Migración no aditiva: motivo» | [0024](adr/0024-postgresql-18.md) |
| Job «Revisor de excepciones (no bloquea)» en `guardrails-adr.yml` | Comenta en el PR si un «Sin ADR» se sostiene. No está en el ruleset | [0008](adr/0008-revisor-de-excepciones.md) |
| `.github/workflows/security.yml` | Secretos en el historial y workflows inseguros en cada PR a `main`, con `tools/security/scan.sh`. Obligatorio | [0029](adr/0029-seguridad-en-ci.md) |
| `tools/security/zap.sh` | Lo que responde la web en marcha, visto desde fuera. Se ejecuta a mano; en la CI, desde la S14 | [0029](adr/0029-seguridad-en-ci.md) |
| Ruleset «main · guardarraíles» (GitHub, en `urekz-dev/condominia`) | Obligatorios, y atados a GitHub Actions: G2, G3, base de datos, seguridad, compilación y E2E. CodeQL bloquea las alertas nuevas de severidad alta o crítica. PR obligatorio; sin borrado ni force-push; sin excepciones | [0007](adr/0007-guardarrailes-en-ci.md) |
| `.claude/settings.json` · `.mcp.json` | `site-inspector` se aprueba por persona; solo sus tres tools de lectura están en `allow` | [0005](adr/0005-mcp-site-inspector.md) |
| `.claude/hooks/validar-reporte.sh` | Un reporte de `docs/calidad/tech-lead/` no se entrega ni se deja inválido: `PostToolUse` lo corrige, `Stop` no deja terminar. Primera auditoría: [`calidad/tech-lead/arlequin-dev.json`](calidad/tech-lead/arlequin-dev.json) | [0006](adr/0006-skill-con-validador.md) |
