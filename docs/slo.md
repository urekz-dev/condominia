# Objetivos de servicio (SLO)

Qué significa que CondominIA funciona bien, cómo se mide y qué se hace si no se cumple.

| Campo | Valor |
|---|---|
| Versión | 0.1, aprobada por el estudiante (2026-12-23) |
| Periodo | 30 días móviles |
| Se mide en | Producción. Las vistas previas registran lo mismo, pero no cuentan |
| Estado | La aplicación ya registra los datos. Faltan el despliegue, las alertas y el tablero |

Son un punto de partida: se revisan con los primeros 30 días de datos reales.

## Los cuatro objetivos

| ID | Qué se promete | Objetivo | Se cuenta como bueno | Sobre el total de | Origen |
|---|---|---|---|---|---|
| SLO-1 | La API responde sin errores del servidor | 99.5 % | Estado menor que 500 | Registros `request` | *Sugerido* |
| SLO-2 | La API responde rápido | 95 % en menos de 1 s | `ms` menor que 1000 | Registros `request`, sin `/v1/assistant/answers` | *Sugerido* |
| SLO-3 | El asistente empieza a responder pronto | 95 % en menos de 5 s | `firstMs` menor que 5000 | Registros `answer` con `firstMs` | RNF-07 |
| SLO-4 | El asistente contesta sin fallo técnico | 98 % | `answered`, `approval` o `no_answer` | Los buenos más `failed` | *Sugerido* |

**Presupuesto de error:** lo que cada objetivo permite fallar. En SLO-1, 5 de cada 1,000 peticiones; en SLO-4, 2 de cada 100 preguntas.

## Qué no es un SLO

- **Que alguien vea datos ajenos:** no se tolera ni una vez. Lo impiden RLS y las puertas de la CI.
- **`no_answer`:** el reglamento no lo dice. No es un fallo, pero si sube, falta contenido o la búsqueda funciona mal. Va en el tablero.
- **`rejected` y `abandoned`:** la persona pidió algo que no se puede hacer, o se fue. No cuentan ni a favor ni en contra.
- **La validación de pases en menos de 2 s (RNF-02):** se añadirá cuando exista.

## Qué se registra

Una línea JSON por petición y otra por respuesta del asistente (`src/api/records.ts`, [spec de la API](../specs/api.md), API-10 y API-11):

```json
{"type":"request","method":"GET","route":"/v1/units","status":200,"ms":48}
{"type":"answer","outcome":"answered","firstMs":1830,"ms":4210}
```

- **El asistente tiene su propio registro** porque siempre responde con HTTP 200: si el modelo falla, el error va dentro de la respuesta. Mirando solo los estados, una caída del modelo se vería en verde.
- **Nunca** lleva la pregunta, la respuesta, la búsqueda, la dirección completa ni quién pregunta.
- **Cloudflare guardaría la dirección completa** de cada petición, y una búsqueda puede ser un correo. Está apagado en `wrangler.jsonc`, y `src/server/deployment.test.ts` falla si se enciende.

## Límites de la medida

- **Lo que no llega al Worker no se registra:** una caída de Cloudflare o de la red de la persona no se ve aquí. La cubrirá la prueba E2E programada contra producción.
- **`ms` se mide en el servidor,** sin la red ni el navegador. Lo que nota la persona lo dirán las Core Web Vitals.
- **En un Worker el reloj solo avanza cuando se espera algo,** como la base o el modelo: el tiempo de cálculo puro no se ve.
- **SLO-3 no cuenta las respuestas que fallan antes de empezar:** esas las cuenta SLO-4.
- **La base gratuita de Neon se apaga tras 5 minutos sin uso,** y la primera petición tarda más. Con poco tráfico puede incumplir SLO-2.
- **Con pocas peticiones los porcentajes engañan:** un solo fallo en 50 preguntas ya es un 98 %. Las alertas exigirán un mínimo.

## Si no se cumple

1. **Se gasta rápido:** es un incidente. Primero se vuelve a la versión anterior y después se busca la causa.
2. **Se agotó en el periodo:** lo siguiente que se construye es lo que lo arregla, antes que una función nueva.
3. **Sobra siempre:** el objetivo se revisa. Puede ser demasiado fácil.
