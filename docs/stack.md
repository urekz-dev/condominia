# Stack

Qué usa CondominIA, para qué y qué no usar en su lugar. Léelo antes de añadir una dependencia o elegir una tecnología.

Es un índice: las versiones están en [`package.json`](../package.json), los porqués en los [ADR](adr/README.md) y cómo encajan las piezas en [`arquitectura.md`](arquitectura.md). El front y el back viven en **un solo repositorio**: una web en el navegador y la API que usa.

## Base común

| Capa | Usamos | Para qué | No usar | Decisión |
|---|---|---|---|---|
| Lenguaje | `typescript` 6, sobre Node, y `vue-tsc` | Todo el código, en modo estricto; `vue-tsc` revisa los tipos, también en los `.vue` | TypeScript 7, hasta que `vue-tsc` lo admita; `tsc`, que no lee los `.vue` | [0021](adr/0021-pnpm-y-vite-plus.md), [0031](adr/0031-web-con-vue.md) |
| Paquetes | pnpm, con versiones exactas | Instalar dependencias, con 24 h de espera por versión nueva | npm; rangos `^` | [0021](adr/0021-pnpm-y-vite-plus.md) |
| Toolchain | `vite-plus` | Servidor de desarrollo, compilación, `vp lint` (Oxlint) y `vp fmt` (Oxfmt) | ESLint, Prettier, Biome | [0021](adr/0021-pnpm-y-vite-plus.md) |
| Validación | `zod` y `@hono/zod-validator` | Datos que llegan de fuera: peticiones a la API, `tools/`, las respuestas de Voyage y lo que pide el modelo a sus herramientas | Interpretar texto libre de un modelo | [0008](adr/0008-revisor-de-excepciones.md) |

## Backend

| Capa | Usamos | Para qué | No usar | Decisión |
|---|---|---|---|---|
| API | `hono` | Leer y escribir desde `/v1`, en `src/api/` | Reglas de negocio en una ruta | [0023](adr/0023-api-con-hono.md) |
| Servidor | `wrangler` y `@cloudflare/vite-plugin` | Un Worker de Cloudflare con la API y los archivos de la web; hoy, solo en local | Node, procesos o disco en `src/server/`; compartir una conexión entre peticiones; la línea 2 del plugin, con `cf` | [0022](adr/0022-cloudflare-workers.md) |
| Frontera con el navegador | Una regla de Oxlint y un plugin de Vite | Que falle si la web importa del servidor algo que no sean tipos | — | [0031](adr/0031-web-con-vue.md) |
| Base de datos | PostgreSQL 18, en Docker | Datos. Se maneja con `db:start` y `db:reset` | Supabase; compartir la base con otro producto | [0024](adr/0024-postgresql-18.md) |
| Conexión | Hyperdrive, con la caché apagada; en local, su modo local | Repartir conexiones entre peticiones | Una conexión alternativa si falta; su caché, porque lo que ve cada quien depende de RLS | [0032](adr/0032-despliegue-cloudflare-y-neon.md) |
| Acceso a datos | `drizzle-orm`, sobre `pg` | Consultas tipadas, con una transacción por operación | Consultar fuera de `transactAs(userId)`; `drizzle-kit push` | [0025](adr/0025-drizzle.md) |
| Migraciones | `drizzle-kit` | Generar las de tablas; roles, RLS y funciones, a mano. Solo añaden | Editar una ya fusionada | [0024](adr/0024-postgresql-18.md) |
| Aislamiento | RLS, con dos roles propios | Que `condominia_app` no vea datos ajenos, y que `condominia_server`, la conexión, no vea ninguno | Conectarse con el dueño de las tablas | [0012](adr/0012-rls-con-rol-propio.md), [0026](adr/0026-sesion-con-better-auth.md) |
| Vectores | pgvector, extensión de PostgreSQL, en la versión que tenga Neon | Buscar en los reglamentos por su significado | Un índice vectorial: con RLS, descarta resultados válidos | [0032](adr/0032-despliegue-cloudflare-y-neon.md) |
| Embeddings | API de Voyage AI, con fetch | Convertir textos en vectores | El SDK de Voyage | [0017](adr/0017-embeddings-voyage.md) |
| Modelo del asistente | `@langchain/anthropic`, `@langchain/xai`, `@langchain/google-genai` y `@langchain/ollama` | Claude, Grok, Gemini o un modelo local, elegido con `ASSISTANT_MODEL`; el de respaldo, con `ASSISTANT_FALLBACK_MODEL` | `initChatModel`, que en un Worker no encuentra los proveedores; los reintentos de un proveedor; importar uno fuera de `model.ts` | [0018](adr/0018-bucle-con-langgraph.md), [0027](adr/0027-asistente-en-workers.md) |
| Asistente | `langchain`, `@langchain/langgraph`, `@langchain/core` y `@langchain/mcp-adapters` | El bucle, las herramientas (también las de un servidor MCP) y el modelo, en `src/assistant/` | El SDK de un proveedor; LangChain fuera de `src/assistant/` | [0018](adr/0018-bucle-con-langgraph.md) |
| Memoria del asistente | `@langchain/langgraph-checkpoint-postgres` | Guarda cada conversación en el esquema `assistant_memory`, cuyas tablas crea la migración `0003_assistant_memory.sql` | Llamar a su `setup()` fuera de su test; abrir una conversación sin pasar por `assistant_threads` (B-15) | [0020](adr/0020-memoria-con-postgressaver.md) |
| Sesión | `better-auth` | Identificar a las personas, solo en el servidor; los usuarios viven en nuestra base | Registro abierto; decidir permisos con él; `auth.api.signInEmail`, que no cuenta los intentos | [0026](adr/0026-sesion-con-better-auth.md) |

## Frontend

| Capa | Usamos | Para qué | No usar | Decisión |
|---|---|---|---|---|
| Interfaz | `vue` y `@vitejs/plugin-vue` | Pantallas, en `src/client/`, con script setup y sin render en el servidor | Nuxt; la Options API | [0031](adr/0031-web-con-vue.md) |
| Rutas y datos | `vue-router` | Navegar; los datos se leen con el cliente tipado de Hono | Sus cargadores de datos, experimentales; autorizar en el navegador | [0031](adr/0031-web-con-vue.md) |
| Estilos | SCSS Modules, con `sass-embedded` | Los de cada componente, en su `<style module lang="scss">`, con los colores de los tokens | Tailwind; colores literales; estilos sin `module` | [0030](adr/0030-scss-modules-y-reka-ui.md) |
| Componentes | Propios | Toda la interfaz, en `src/ui/`; las variantes, con atributos `data-*` | Vuetify, PrimeVue; piezas propias en una pantalla | [0030](adr/0030-scss-modules-y-reka-ui.md) |
| Piezas de los componentes | `reka-ui` y `@lucide/vue` | Comportamiento accesible, sin estilos, e iconos | Importar `reka-ui` desde una pantalla; su `Select` | [0030](adr/0030-scss-modules-y-reka-ui.md) |
| Tema | Cookie, aplicada antes de pintar | Claro u oscuro | `localStorage` | [0030](adr/0030-scss-modules-y-reka-ui.md) |
| Catálogo | `storybook`, `@storybook/vue3-vite` y `@storybook/addon-a11y` | Ver cada componente y sus estados | Una página `/catalogo`; Markdown con capturas | [0015](adr/0015-storybook.md) |

## Pruebas

| Capa | Usamos | Para qué | No usar | Decisión |
|---|---|---|---|---|
| Tests y cobertura | `vitest` y `@vitest/coverage-v8` | `pnpm run check` | Jest, `node:test` | [0001](adr/0001-vitest.md) |
| Integración | `@cloudflare/vitest-plugin` y `@vitest/coverage-istanbul` | La API y los adaptadores dentro de workerd, contra PostgreSQL | Simular la base; correrlos en Node | [0028](adr/0028-pruebas-en-workerd.md) |
| Aserciones | La función expect de Vitest | Comprobar resultados | El módulo assert de Node en tests nuevos | [0028](adr/0028-pruebas-en-workerd.md) |
| Mutantes | `@stryker-mutator/core` y `@stryker-mutator/vitest-runner` | Saber si los tests comprueban algo | La cobertura como prueba | [0002](adr/0002-mutation-testing.md) |
| Base de datos | pgTAP | Esquema y RLS | — | [0012](adr/0012-rls-con-rol-propio.md) |
| E2E | `@playwright/test` | Flujos principales en un navegador | El servidor de desarrollo | [0016](adr/0016-e2e-playwright.md) |

## CI y seguridad

| Capa | Usamos | Para qué | No usar | Decisión |
|---|---|---|---|---|
| Guardarraíles | Checks obligatorios en GitHub Actions, y CodeQL | Que no se fusione un PR que baje la calidad o la seguridad | Saltarse un hook con `--no-verify` | [0007](adr/0007-guardarrailes-en-ci.md) |
| Seguridad | gitleaks, actionlint y zizmor, en Docker | Secretos en el historial y workflows inseguros, con `pnpm run security` | Actions o imágenes sin fijar por su huella | [0029](adr/0029-seguridad-en-ci.md) |
| Versiones nuevas | Dependabot | Un PR a la semana, con 7 días de espera | Fusionarlos sin mirar la CI | [0029](adr/0029-seguridad-en-ci.md) |

## Herramientas del harness

Viven en `tools/` y `evals/`: no forman parte de la app.

| Capa | Usamos | Para qué | No usar | Decisión |
|---|---|---|---|---|
| Servidor MCP | `@modelcontextprotocol/sdk` | `site-inspector`: por stdio para Claude Code, por HTTP para el asistente | Arrancarlo desde la aplicación | [0005](adr/0005-mcp-site-inspector.md), [0027](adr/0027-asistente-en-workers.md) |
| Lectura de sitios | `parse5` y `fast-xml-parser` | HTML y sitemap | Expresiones regulares para el XML | [0005](adr/0005-mcp-site-inspector.md) |
| Modelo | `@anthropic-ai/sdk` | Revisor de excepciones de G3 | `claude-code-action` | [0008](adr/0008-revisor-de-excepciones.md) |

## Cómo se mantiene

- **Al añadir o quitar una dependencia:** actualiza su fila y escribe el ADR que pide G3, en el mismo PR.
- **En la columna «Usamos»**, los nombres de paquete van entre comillas invertidas, y solo ellos. `src/stack.test.ts` los compara con `package.json` (menos los `@types/*`) y falla si no coinciden.
- **Solo lo que ya está instalado:** lo planificado vive en su spec o en un ADR propuesto.
