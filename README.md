# CondominIA

Control de accesos para privadas residenciales: el residente autoriza visitas conversando con un asistente y el guardia las valida en segundos en la caseta, aun sin buena conectividad.

## Estructura

| Carpeta | Contenido |
|---|---|
| `docs/prd/` | PRD versionado |
| `docs/backlog/` | Historias con criterios G/W/T y tickets |
| `docs/research/` | JTBD y competencia |
| `docs/sdd/` | Criterios del proceso: cuándo no usar SDD |
| `docs/adr/` | Decisiones de arquitectura (ADR) |
| `docs/legal/` | Borrador del aviso de privacidad, pendiente de revisión legal |
| `docs/security/` | Reporte de seguridad: secretos, hallazgos y su remediación |
| `docs/llaves.md` | Llaves y variables: para qué sirve cada una, de dónde sale y dónde se guarda |
| `docs/stack.md` | Qué tecnologías usamos, para qué y qué no usar |
| `docs/arquitectura.md` | Módulos, puertos, adaptadores y niveles de test, con diagramas |
| `specs/` | Specs de historias (contexto, reglas, criterios y contrato) |
| `src/` | Código: dominio y casos de uso por módulo |

## Desarrollo

Requiere Node 24 o superior.

```bash
corepack enable pnpm   # una vez: la versión sale de package.json
pnpm install
pnpm run check      # vue-tsc, lint, formato, tests, cobertura y specs ↔ tests
pnpm run test:e2e   # Playwright; necesita `pnpm run db:start` y reinicia la base local
pnpm run storybook  # catálogo de componentes
pnpm run mutation   # Stryker: ¿los tests comprueban algo? (corte: 85 %)
```

Los guardarraíles del harness de Claude Code están en `.claude/hooks/` (ver [ADR-0004](docs/adr/0004-guardarrailes-tdd.md)). Sus pruebas: `bash .claude/hooks/test-*.sh`.
