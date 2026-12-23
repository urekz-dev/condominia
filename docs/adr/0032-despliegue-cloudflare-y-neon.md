# ADR-0032 · Se publica en Cloudflare, con Neon y una vista previa por rama

| Campo | Valor |
|---|---|
| Estado | Aceptado |
| Fecha | 2026-12-22 |
| Sesión | S14 |

Completa el [ADR-0022](0022-cloudflare-workers.md), que dejó pendiente publicar, y el [ADR-0024](0024-postgresql-18.md), que dejó pendiente dónde vive la base.

## Contexto
La aplicación solo corre en local. Ya funciona en un Worker de Cloudflare y sus pruebas usan el mismo motor. El temario del curso nombra Vercel, pero ir allí obligaría a adaptar el servidor y las pruebas.

## Decisión
- **Dos entornos desplegados:** producción, desde `main`, y una vista previa por cada PR. No hay stage: su papel lo hace la vista previa.
- **Las vistas previas usan [Worker Previews](https://developers.cloudflare.com/workers/previews/)** (`wrangler preview`). Cada rama tiene su URL, sus variables y sus secretos, y no hereda los de producción.
- **La base vive en Neon, en dos proyectos separados:** uno para producción y otro para las vistas previas, solo con datos ficticios.
- **Las vistas previas comparten una base.** Como las migraciones solo añaden, la de un PR no debería romper a los demás. Si queda sucia, se crea de nuevo con las migraciones y `seed.sql`.
- **El Worker llega a la base por Hyperdrive, con la caché apagada.** Lo que ve cada quien depende de RLS, y una respuesta guardada podría llegar a otra persona o estar desactualizada.
- **No hay otra conexión a la que recurrir:** sin Hyperdrive, la API falla. El código es el mismo en local, donde Hyperdrive tiene un modo que va directo a la base.
- **La conexión usa `condominia_server`, creado por la migración.** Nunca un rol creado en el panel de Neon: esos se saltan RLS. Con el del propietario solo se migra.
- **Publica GitHub Actions**, en este orden: comprobaciones, migraciones y Worker. Si una falla, no se sigue.
- **Las llaves viven en GitHub Environments,** `preview` y `production`. La vista previa no puede leer las de producción, y un PR desde un fork no recibe ninguna.

## Alternativas descartadas
| Alternativa | Por qué no |
|---|---|
| Vercel | Habría que cambiar el servidor y las pruebas en workerd, sin una ventaja para el producto |
| Una rama de Neon por PR | Aísla mejor, pero cada una necesita su configuración de Hyperdrive, y habría que crearla y borrarla. Se retoma si las migraciones de dos PR chocan |
| La base de vistas previas como rama de la de producción | Una rama de Neon copia los datos de su origen: los de los residentes acabarían en una URL pública |
| Workers Builds, el CI de Cloudflare | Las puertas ya están en GitHub Actions, y el orden con las migraciones quedaría repartido entre dos sitios |
| Publicar sin Hyperdrive | 60 peticiones simultáneas agotaron las conexiones (ADR-0022) |

## Consecuencias
- **Cuesta al menos 5 USD al mes:** es el mínimo del [plan de pago de Workers](https://developers.cloudflare.com/workers/platform/pricing/). El gratuito da 10 ms de CPU por petición, y comprobar una contraseña usa decenas. Neon empieza en su [plan gratuito](https://neon.com/docs/introduction/plans): 1 GB y 100 horas de cómputo al mes por proyecto.
- En el plan gratuito de Neon la base se apaga tras 5 minutos sin uso: la primera petición tarda más. Afecta a los SLO de esta sesión.
- **Las URL de las vistas previas son públicas,** y la contraseña de `seed.sql` también. Por eso `tools/seed` carga los datos ficticios con otra, privada, en una sola transacción, y se niega si la base ya tiene datos. Cloudflare Access se puede añadir después; no se usa ahora porque los E2E necesitarían un permiso aparte.
- `BETTER_AUTH_URL` cambia con cada rama: el pipeline tiene que darle su valor a cada vista previa.
- Las tareas programadas solo corren en producción. El borrado a los 90 días (P-10) se prueba con tests.
- **pgvector va a la versión de Neon, 0.8.7,** también en local y en la CI: con una más nueva, las pruebas aprobarían algo que falle publicado. Dependabot ya no propone sus versiones mayores ni menores; se sube a mano cuando Neon la tenga.
- `site-inspector` sigue sin sitio (P-04). Sin él, el asistente funciona (B-07).
- **Producción empieza solo con datos ficticios.** Todavía no se pueden crear cuentas ni cargar reglamentos desde la aplicación, y no recibe datos reales mientras sigan abiertos PRV-01 a PRV-04 y AST-05 del [reporte de seguridad](../security/reporte.md).

## Cómo se verifica
- `database/tests/constraints.test.sql` falla si pgvector no es la versión de Neon.
- `pnpm run test:seed`, también en la CI, falla si la contraseña pública sigue sirviendo después de cargar los datos.
- `src/server/deployment.test.ts` falla si las vistas previas usan la base de producción, o si `wrangler.jsonc` lleva un secreto entre sus variables.

Lo demás todavía no falla si se incumple, porque no hay despliegue. Al construirlo en esta sesión:
- El pipeline comprueba, antes de publicar, que el rol de la conexión no puede saltarse RLS.
- Los E2E se ejecutan contra la vista previa.
