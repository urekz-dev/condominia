# Spec · API · `/v1`

| Campo | Valor |
|---|---|
| Versión | 0.2 |
| Fecha | 2026-12-23 |
| Historia | Transversal: expone lo que ya deciden [acceso](acceso.md), [consultas](consultas.md), [HU-01](hu-01-alta-privada-viviendas.md) y el [asistente](asistente-reglamento.md) |
| Implementa | RNF-05 en la frontera con el navegador |
| Estado | v0.2, con API-10 y API-11: la aprueba el estudiante al fusionar su PR. v0.1: la aprueba el estudiante al fusionar el PR de la pieza 4 de la migración |
| Código | `src/api/` · verificación: `pnpm run test:integration` |

## 1. Contexto

La web nueva corre en el navegador y no puede leer la base: necesita una API ([ADR-0023](../docs/adr/0023-api-con-hono.md)). Esta spec dice cómo se llama y qué responde. Las reglas de negocio siguen en las specs de cada historia.

**Alcance:** lo que hoy hacen las páginas y los formularios. **Fuera de alcance:** el tema claro u oscuro, que es del navegador; un límite de peticiones por persona (P-01); entrar sin cookies, desde una app móvil (P-02).

## 2. Reglas

| ID | Regla | Origen |
|---|---|---|
| API-01 | Salvo iniciar y cerrar sesión, toda ruta exige sesión y acceso, comprobados en cada petición. Sin sesión, 401; sin acceso, 403 con el mensaje de acceso L-04. | acceso L-03, L-04 |
| API-02 | Los datos de una pantalla solo los recibe un rol que puede abrirla. | consultas C-01 |
| API-03 | Ninguna petición dice quién pregunta: sale de la sesión. | RNF-05 |
| API-04 | Una respuesta incluye solo lo que muestra la pantalla. El guardia no recibe las cifras de cuentas. | consultas C-04, C-10 |
| API-05 | Un rechazo del dominio conserva su tipo y su mensaje. Su estado HTTP: 403 sin permiso, 404 si no existe o no es suyo, 409 si ya existe, y 422 los demás. | HU-01 §5 |
| API-06 | Un fallo inesperado responde 503 con el mensaje de consultas C-14, sin detalles. El registro no lleva la búsqueda, que puede ser un correo. | consultas C-14 |
| API-07 | Ninguna respuesta se guarda en una caché. | RNF-05 |
| API-08 | Otro sitio no puede hacer que el navegador de una persona escriba en su nombre. | Spec |
| API-09 | Una petición de más de 1 MB se rechaza. | Spec |
| API-10 | Cada petición deja un registro con su ruta, su método, su estado y su duración, y nada más: ni la dirección completa, ni quién pregunta, ni lo que envía. Una ruta que no existe se registra sin su nombre, porque puede llevar cualquier cosa. | [SLO](../docs/slo.md) · RNF-05 |
| API-11 | Cada respuesta del asistente deja un registro con cómo terminó, su código de error si lo hay, cuánto tardó en empezar y cuánto duró. Termina como contestada, sin respuesta en el reglamento, en espera de aprobación, rechazada, fallida o abandonada. Solo «fallida» es un fallo técnico. Nunca lleva la pregunta ni la respuesta. | [SLO](../docs/slo.md) · RNF-07 · asistente B-14 |

## 3. Rutas

| Ruta | Qué hace | Quién |
|---|---|---|
| `POST /v1/session` | Inicia sesión con `{ email, password }`: 204 y la cookie | Cualquiera |
| `DELETE /v1/session` | La cierra: 204 | Cualquiera |
| `GET /v1/me` | `{ role, residentials }` | Con acceso |
| `GET /v1/home` | Lo que muestra Inicio, según el rol (C-09, C-10) | Con acceso |
| `GET /v1/subdivisions`, `/v1/units` | Una página de la tabla, con `?q=` y `?page=` | Administración y guardia |
| `GET /v1/accounts`, `/v1/activity` | Una página de la tabla, con `?q=` y `?page=` | Administración |
| `GET /v1/manageable-sections`, `/v1/manageable-subdivisions` | Dónde puede dar de alta; vacío si en ningún sitio (C-12) | Administración y guardia |
| `POST /v1/subdivisions` | Crea con `{ sectionId, name }`: 201 y `{ id, name }` | Lo decide HU-01 R-14 |
| `POST /v1/units` | Crea con `{ subdivisionId, labels }`: 201 y `{ created }` | Lo decide HU-01 R-14 |
| `GET /v1/assistant/threads/latest` | Su última conversación, o una nueva | Con acceso |
| `POST /v1/assistant/threads` | Empieza otra: 201 y `{ threadId }` | Con acceso |
| `POST /v1/assistant/answers` | Pregunta, o decide un retiro: eventos, uno por línea | Con acceso |

## 4. Criterios de aceptación

```gherkin
Escenario 1: sesión (API-01)
  Cuando una persona envía su correo y su contraseña
  Entonces recibe la cookie, y con ella sus datos
  Cuando cierra sesión
  Entonces esa cookie ya no sirve

Escenario 2: sesión rechazada (API-05)
  Entonces faltar un dato es 422, una contraseña incorrecta 401 y no poder comprobarla 503
  Y cada uno lleva el mensaje de la spec de acceso

Escenario 3: sin sesión (API-01)
  Entonces toda ruta de datos responde 401 y ningún dato

Escenario 4: sin acceso (API-01)
  Dado una persona con la sesión abierta
  Cuando se desactiva su cuenta
  Entonces recibe 403 y "Cuenta desactivada", y todavía puede cerrar sesión

Escenario 5: cada rol recibe lo de sus pantallas (API-02)
  Entonces un guardia recibe 403 en cuentas y actividad
  Y una residente, también en privadas y viviendas

Escenario 6: cada quien ve lo suyo (API-03)
  Cuando la administración de Valle Real busca "ROBLES" en privadas
  Entonces recibe una, la suya, con 41 viviendas, aunque la petición nombre a otra persona

Escenario 7: Inicio (API-04)
  Entonces cada rol recibe lo que muestra su Inicio, y el guardia ninguna cifra de cuentas

Escenario 8: altas (API-05)
  Entonces crear una privada o un lote responde 201
  Y repetirla es 409; en una sección ajena, 404; siendo guardia, 403
  Y un lote rechazado es 422 con todos sus problemas, en orden

Escenario 9: petición mal formada (API-05, API-09)
  Entonces responde 400 si no tiene la forma esperada, 413 si pasa de 1 MB y 404 si la ruta no existe

Escenario 10: un fallo no da detalles (API-06, API-07)
  Dado que la base no responde
  Cuando alguien busca un correo en cuentas
  Entonces recibe 503 y el mensaje de consultas C-14
  Y el registro no tiene el correo

Escenario 11: otro sitio (API-08)
  Cuando la página de otro sitio envía un formulario con la cookie de la persona
  Entonces recibe 403 y no cambia nada

Escenario 12: asistente (API-01, API-03)
  Entonces una persona solo continúa sus conversaciones, y recibe los eventos según ocurren

Escenario 13: registro de cada petición (API-10)
  Cuando la administración busca un correo en cuentas, alguien pide datos sin sesión, otra persona pide una ruta que no existe y la base no responde
  Entonces cada una deja un registro con su ruta, su método, su estado y su duración
  Y ninguno tiene el correo, la ruta inventada ni quién preguntó

Escenario 14: registro de cada respuesta del asistente (API-11)
  Cuando el asistente contesta, no puede seguir una conversación ajena, falla el modelo y la persona se va a la mitad
  Entonces quedan registradas como contestada, rechazada, fallida y abandonada
  Y ningún registro tiene la pregunta ni la respuesta
```

## 5. Errores

```ts
interface ApiError { error: { code: string; message: string; problems?: { reason: string; label: string; message: string }[] } }
```

`message` se muestra tal cual a la persona; `code` es para el programa. Los de la API son `UNAUTHENTICATED`, `DEACTIVATED`, `NO_ACCESS`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_REQUEST`, `TOO_LARGE`, `UNAVAILABLE`, `MISSING_CREDENTIALS` y `REJECTED`; los demás son los del dominio. `POST /v1/assistant/answers` cuenta sus errores como eventos ([asistente](asistente-reglamento.md) §5).

## 6. Seguridad y privacidad

- **Autorización:** API-01 y API-02. **Aislamiento:** API-03; lo hace RLS, no la API.
- **Datos personales:** API-04, API-06, API-07, API-10 y API-11. El correo buscado queda en la dirección (consultas P-04).
- **Otro sitio:** API-08. La cookie es `SameSite=Lax`, un formulario ajeno se rechaza por su origen, y ningún otro origen tiene permiso para enviar JSON.
- **Abuso:** el límite de inicio de sesión es el de acceso §6. No hay otro (P-01).

## 7. Preguntas abiertas

| # | Tema | Estado |
|---|---|---|
| P-01 | Límite de peticiones por persona, junto a P-01 del asistente y P-06 de HU-01. | Planificada (S12) |
| P-02 | ¿Cómo inicia sesión la app móvil? Una app no maneja cookies como un navegador. | Abierta |

## 8. Historial

| Versión | Fecha | Cambio |
|---|---|---|
| 0.2 | 2026-12-23 | Registro de peticiones y respuestas para medir los SLO: API-10, API-11 y escenarios 13 y 14 |
| 0.1 | 2026-12-21 | Primera versión |
