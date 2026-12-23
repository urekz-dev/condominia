# Decisiones de arquitectura (ADR)

Un ADR registra una decisión técnica que **cuesta revertir** o que **no se deduce leyendo el código**. Va en el mismo PR que el cambio que decide.

**No llevan ADR:**
- Las reglas de negocio (por ejemplo, el máximo de residentes por vivienda): viven en la spec de su historia.
- Lo que se revierte en minutos o se explica con un comentario junto al código (renombrar un archivo, quitar código redundante).

Mientras su PR no está fusionado, un ADR se corrige en el mismo PR. Ya fusionado, no se edita: si la decisión cambia, se escribe uno nuevo que lo **reemplaza** y se marca el anterior como `Reemplazado por ADR-NNNN`.

| ADR | Decisión | Estado |
|---|---|---|
| [0001](0001-vitest.md) | Vitest como runner, con umbrales de cobertura como piso | Aceptado, enmendado por 0028 |
| [0002](0002-mutation-testing.md) | Mutation testing con Stryker para medir si los tests comprueban algo | Aceptado |
| [0003](0003-piramide-y-contratos.md) | Pirámide de test con suites de contrato por puerto | Aceptado |
| [0004](0004-guardarrailes-tdd.md) | El ciclo TDD lo hacen cumplir hooks del harness | Aceptado |
| [0005](0005-mcp-site-inspector.md) | El harness lee sitios con un servidor MCP propio, local y de solo lectura | Aceptado, enmendado por 0027 |
| [0006](0006-skill-con-validador.md) | Una skill que produce hallazgos entrega un reporte que valida un script, y un hook lo hace obligatorio | Aceptado |
| [0007](0007-guardarrailes-en-ci.md) | Las reglas que un script puede comprobar las impone la CI, con checks obligatorios en `main` | Aceptado |
| [0008](0008-revisor-de-excepciones.md) | Un modelo juzga las excepciones de G3 y lo comenta en el PR, sin bloquear | Aceptado |
| [0009](0009-cada-commit-en-verde.md) | Cada commit se comprueba por sí solo, con un hook `pre-commit` de git | Aceptado |
| [0010](0010-supabase-local.md) | Supabase corre en local con Docker, desde una CLI fijada en el proyecto | Reemplazado por 0024 |
| [0011](0011-adaptadores-pg.md) | Los adaptadores hablan con Postgres mediante `pg`, con una transacción por operación | Reemplazado por 0025 |
| [0012](0012-rls-con-rol-propio.md) | RLS aísla los datos, con un rol de Postgres propio de la aplicación | Aceptado, enmendado por 0026 |
| [0013](0013-web-con-nextjs.md) | La web es Next.js 16: lee y escribe desde el servidor, y Supabase solo identifica al usuario | Reemplazado por 0031 |
| [0014](0014-design-system.md) | El design system es Tailwind con componentes de Shadcn/UI copiados al repo | Reemplazado por 0030 |
| [0015](0015-storybook.md) | El catálogo se muestra con Storybook y un test obliga a usarlo | Aceptado, enmendado por 0030 |
| [0016](0016-e2e-playwright.md) | Los flujos principales se prueban con Playwright antes de cada push | Aceptado |
| [0017](0017-embeddings-voyage.md) | Los embeddings se calculan con `voyage-4`, en 1024 dimensiones | Aceptado |
| [0018](0018-bucle-con-langgraph.md) | El bucle del asistente se construye con LangGraph, mediante `createAgent` | Aceptado, enmendado por 0027 |
| [0019](0019-recortar-no-resumir.md) | Una conversación larga se recorta al enviarla, no se resume | Aceptado |
| [0020](0020-memoria-con-postgressaver.md) | Las conversaciones del asistente se guardan con `PostgresSaver`, en un esquema propio | Aceptado |
| [0021](0021-pnpm-y-vite-plus.md) | pnpm instala las dependencias y Vite+ revisa y formatea el código | Aceptado |
| [0022](0022-cloudflare-workers.md) | La web y su API corren en un solo Worker de Cloudflare | Aceptado |
| [0023](0023-api-con-hono.md) | El navegador lee y escribe a través de una API propia, con Hono, en `/v1` | Aceptado |
| [0024](0024-postgresql-18.md) | La base es PostgreSQL 18 sin Supabase, con migraciones de `drizzle-kit` | Aceptado |
| [0025](0025-drizzle.md) | Los adaptadores consultan con Drizzle, con una transacción por operación | Aceptado |
| [0026](0026-sesion-con-better-auth.md) | better-auth identifica a las personas, y el servidor se conecta sin acceso a sus datos | Aceptado |
| [0027](0027-asistente-en-workers.md) | El asistente se adapta a un Worker: proveedores por su nombre, contexto explícito y MCP por HTTP | Aceptado |
| [0028](0028-pruebas-en-workerd.md) | Las pruebas de integración corren dentro de workerd | Aceptado |
| [0029](0029-seguridad-en-ci.md) | La CI busca secretos y workflows inseguros, y Dependabot propone las versiones nuevas | Aceptado |
| [0030](0030-scss-modules-y-reka-ui.md) | El design system son componentes propios de Vue, con SCSS Modules y Reka UI | Aceptado |
| [0031](0031-web-con-vue.md) | La web es una aplicación de Vue que corre en el navegador y solo habla con la API | Aceptado, enmendado por 0022 |
| [0032](0032-despliegue-cloudflare-y-neon.md) | Se publica en Cloudflare, con Neon y una vista previa por rama | Propuesto |

Para uno nuevo, copia [`plantilla.md`](plantilla.md) con el siguiente número.
