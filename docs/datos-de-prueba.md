# Datos de prueba

Datos ficticios para desarrollar en local ([`database/seed.sql`](../database/seed.sql)). Se cargan en cada `pnpm run db:reset`, que **borra todo lo demás** de la base local.

Todos los usuarios tienen la contraseña `condominia` en local. En una base publicada tienen otra, privada ([`llaves.md`](llaves.md), paso 10).

| Correo | Quién es | Privadas que ve | Viviendas que ve | Cuentas que ve |
|---|---|---|---|---|
| `admin@valle-real.example` | Administración de la residencial Valle Real | 3 | 95 | 8 |
| `norte@valle-real.example` | Administración de la sección Norte de Valle Real | 2 | 65 | 7 |
| `robles@valle-real.example` | Administración de la privada Los Robles de Valle Real | 1 | 41 | 4 |
| `admin@lago-azul.example` | Administración de la residencial Lago Azul | 2 | 36 | 2 |
| `ana@valle-real.example` | Residente de la vivienda 1 de Los Robles | 1 | 1 | 1 |
| `gus@valle-real.example` | Guardia de la sección Norte de Valle Real | 2 | 65 | 1 |
| `cira@lago-azul.example` | Residente de la vivienda 1 de Los Robles, pero de Lago Azul | 1 | 1 | 1 |
| `gabo@lago-azul.example` | Guardia de la sección Norte de Lago Azul | 2 | 36 | 1 |
| `dan@valle-real.example` | Residente desactivado | 0 | 0 | 0 |
| `eva@valle-real.example` | Residente invitada: todavía no puede iniciar sesión | — | — | — |

También existen `beto`, `luz` y `sol` (residentes activos) y `gil` (guardia desactivado), todos `@valle-real.example`.

Las dos residenciales repiten nombres a propósito: la sección Norte, la privada Los Robles y las viviendas 1 a 20. Si una pantalla los mezcla, hay una fuga de datos.

Los Robles (las dos) y Los Sauces tienen una copia de los mismos reglamentos ficticios, "Interno" y "Áreas comunes", con horas distintas para notar una fuga. Los dos hablan de mascotas y se contradicen a propósito. Las demás privadas no tienen ninguno.

Esos artículos están **pendientes de indexar**: ninguna búsqueda los encuentra hasta que su administración publique o edite alguno, con `VOYAGE_API_KEY` configurada.
