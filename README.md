# MDP Databot

Bot de Telegram para que periodistas de Mar del Plata consulten datos públicos de la ciudad con preguntas en castellano. Cada respuesta trae la cifra verificable, la fuente, el período del dato, la fecha de la última actualización y la consulta SQL exacta que se ejecutó.

Todo corre en planes gratuitos:

| Pieza | Servicio | Costo |
|---|---|---|
| Base de datos, cron y funciones | Supabase Free (Postgres, `pg_cron`, `pg_net`, Edge Functions, Vault) | USD 0 |
| IA (texto → SQL y redacción) | Groq, plan gratuito (no entrena con los datos de los usuarios). Se puede cambiar de proveedor. | USD 0 |
| Gráficos | QuickChart (Chart.js renderizado a PNG) | USD 0 |
| Mensajería | API de bots de Telegram | USD 0 |

Para periodistas hay un instructivo aparte: [docs/INSTRUCTIVO_PERIODISTAS.md](docs/INSTRUCTIVO_PERIODISTAS.md).

---

## Principio de exactitud

**Los números salen siempre de la base de datos, nunca de la IA.**

1. La IA solo traduce la pregunta a **un** `SELECT` sobre el esquema `datos`.
2. El código valida el SQL: una sola sentencia `SELECT`/`WITH`, sin palabras de escritura, sin funciones peligrosas y sin otros esquemas.
3. La consulta corre en una transacción `READ ONLY`, con `SET LOCAL ROLE databot_lector`, con `statement_timeout` de 8 s y un máximo de 500 filas. Ese rol es `NOLOGIN` y solo tiene `SELECT` sobre `datos`: no puede ver `bot`, `vault`, `auth` ni `datos.cargas`, ni escribir nada.
4. La IA redacta la respuesta con las filas devueltas y la consigna de no calcular nada.
5. **Verificación automática**: cada número del texto tiene que aparecer en las filas, sea tal cual o redondeado. Si alguno no aparece, se descarta la redacción y se responde con la tabla de resultados tal cual (`verificacion = 'fallback_tabla'`).
6. El **pie** lo arma el código, no la IA: fuente (según las tablas que usa el SQL), período de las filas devueltas y última actualización (`datos.fuentes`).
7. Si el dato no está, el bot lo dice (`sin_datos`). No estima.
8. **Auditoría**: cada pregunta, SQL, filas, respuesta, modelo y resultado de la verificación queda en `bot.consultas`.

Los comandos fijos (`/desempleo`, `/pobreza`, `/pesca`, `/clima`, `/fuentes`) no usan IA: tienen SQL y textos armados por código.

---

## Arquitectura

```
Telegram ──webhook──▶ Edge Function telegram-bot ──▶ Groq (texto→SQL, redacción)
                              │                  └─▶ QuickChart (PNG)
                              ▼
                      Postgres (Supabase)
                       ├─ datos.*   datos públicos + metadatos de fuentes (lectura: databot_lector)
                       └─ bot.*     usuarios, auditoría, cola de cargas
                              ▲
pg_cron ─▶ bot.encolar() ─▶ bot.cola_cargas ─▶ bot.procesar_cola() (cada 15 s, de a uno)
                                                   │ pg_net
                                                   ▼
                                    Edge Function cargar-datos ──▶ INDEC / Ministerio / SMN
```

- **`supabase/functions/cargar-datos`**: descarga, valida y guarda cada fuente. Es idempotente (`upsert` por clave primaria), registra cada corrida en `datos.cargas`, actualiza la cobertura en `datos.fuentes` y, si entró un período nuevo, avisa a los usuarios con alertas activas.
- **`supabase/functions/telegram-bot`**: webhook. Maneja la autorización por teléfono, los comandos, las preguntas libres, el botón «Ver SQL», los gráficos y la auditoría.
- **`supabase/functions/_shared`**:
  - parsers por fuente (`fuentes/eph.ts`, `fuentes/pesca.ts`, `fuentes/clima.ts`), que son funciones puras y se prueban sin red;
  - acceso a la base (`db.ts`);
  - ejecución segura y verificación (`consulta.ts`);
  - IA intercambiable (`ia.ts`), gráficos (`grafico.ts`) y Telegram (`telegram.ts`).
- **Cola de cargas** (`bot.cola_cargas`): en el plan gratuito cada invocación tiene unos 2 s de CPU, y varias cargas en paralelo se quedan sin recursos. Por eso todo pasa por una cola que procesa un pedido por vez y reintenta hasta 3 veces.

### Seguridad

- **Webhook**: Telegram envía `X-Telegram-Bot-Api-Secret-Token` con un secreto generado en Vault; sin ese header la función responde 401.
- **Usuarios**: el bot responde solo a quienes figuran en `bot.usuarios`. El periodista comparte su contacto desde Telegram y el bot compara los últimos 10 dígitos con el teléfono que cargó el administrador. Se acepta únicamente el contacto propio.
- **Secretos**: `TELEGRAM_BOT_TOKEN` y `GROQ_API_KEY` son secrets de Edge Functions. `cargas_token` y `telegram_webhook_secret` se generan dentro de Vault. Ninguno está en el repositorio.
- Los esquemas `datos` y `bot` no están expuestos a los roles `anon` ni `authenticated` de la API REST.

---

## Fuentes del MVP

| Id | Fuente | Tablas | Cobertura | Actualización |
|---|---|---|---|---|
| `indec_eph_tasas` | INDEC, EPH: tasas por aglomerado (cuadro «Principales indicadores por áreas geográficas») | `eph_tasas` | 1T2018 → último trimestre | diaria (17:20 y 21:20 ART) |
| `indec_eph_pobreza` | INDEC, pobreza e indigencia (cuadros 4.3 y 4.4) | `eph_pobreza` | 2S2016 → último semestre | diaria |
| `magyp_desembarques` | Ministerio, tablas oficiales de desembarques | `pesca_especie_puerto_anual`, `pesca_puerto_mensual` | 2014/2015 → corte vigente | lunes y jueves |
| `magyp_desembarques_csv` | Ministerio, CSV histórico (datos abiertos, CC BY 4.0) | `pesca_detalle_2010_2019` | 2010–2019 | histórico |
| `smn_temperaturas` | SMN, temperaturas extremas diarias (365 días) | `clima_diario` | se acumula desde la primera carga | diaria |
| `smn_horario` | SMN, datos horarios de Mar del Plata Aero | `clima_horario` | se acumula | diaria |
| `smn_normales` | SMN, normales climatológicas 1981–2010 | `clima_normales` | fija | mensual |

**Limitaciones conocidas** (también están en `datos.fuentes.notas`, que la IA lee):

- El SMN **no publica la lluvia diaria** como dato abierto. Solo hay lluvia media mensual (normales 1981–2010).
- El SMN publica solo los últimos 365 días de temperatura, así que los «récords» valen únicamente para el período cargado.
- Desembarques:
  - El año en curso es parcial y el Ministerio lo revisa.
  - No hay desglose especie × mes por puerto desde 2020.
  - El CSV 2010–2019 es una versión anterior: el total de 2019 en Mar del Plata da −0,4 % respecto de la tabla oficial.
- EPH:
  - Desde 3T2013 el aglomerado Mar del Plata excluye Batán.
  - Falta Gran Resistencia en 3T2019 y Ushuaia–Río Grande en 3T2020.
  - Los archivos de tasas de INDEC con este formato empiezan en 1T2018.

### Verificación contra la fuente original

`scripts/verificar_fuentes.py` lee los archivos originales con Python, sin usar los parsers del bot. Resultado del 03/12/2026:

| Dato | Archivo original | Base |
|---|---|---|
| Desocupación Mar del Plata 1T2018 | 8,5 (`cuadros_tasas_indicadores_eph_06_18.xls`) | 8,5 |
| Desocupación Mar del Plata 2T2026 | 9,9 (`cuadros_tasas_indicadores_eph_09_26.xls`) | 9,9 |
| Pobreza Mar del Plata 1S2026 (% personas) | 20,4 (`cuadros_informe_pobreza_09_26.xls`) | 20,4 |
| Desembarques puerto Mar del Plata 2025 | 401.297,4 t (columna Total, `puerto_mes_2025`) | 401.297,4 t |
| Desembarques puerto Mar del Plata 2019 | 361.261,7 t (suma de meses; la tabla no tiene Total) | 361.261,7 t |
| Precipitación normal Mar del Plata Aero (ene…dic) | 94,9 93,9 95,7 85,5 66,4 57,4 55,7 55,9 57,3 89,3 81,3 92,8 | ídem |

---

## Cómo ponerlo en marcha

Requisitos: un proyecto de Supabase (plan Free), un bot de Telegram creado con @BotFather y una API key de Groq.

1. **Base de datos**: aplicar las migraciones de `supabase/migrations/` en orden. Con la CLI es `supabase db push`; si no, se pegan en el editor SQL. Crean los esquemas, el rol de solo lectura, los secretos internos en Vault, la cola y las tareas de `pg_cron`.
   - Si el proyecto no es `umsvyefgcjxsprswvaws`, cambiar la URL en `bot.url_funcion()` (migración 005).
2. **Funciones** (las dos con `verify_jwt = false`, porque se autentican solas):
   ```bash
   supabase functions deploy cargar-datos --no-verify-jwt
   ```
   ```bash
   supabase functions deploy telegram-bot --no-verify-jwt
   ```
3. **Secrets**, en el panel: *Edge Functions → Secrets*. También se pueden cargar con `supabase secrets set`.
   - `TELEGRAM_BOT_TOKEN`: el token de @BotFather.
   - `GROQ_API_KEY`: la clave de https://console.groq.com.
   - Opcionales:
     - `IA_PROVEEDOR`, `IA_BASE_URL`, `IA_API_KEY` y `IA_MODELOS`, para cambiar de proveedor de IA (ver abajo);
     - `QUICKCHART_URL`, para usar una instancia propia de QuickChart.
4. **Carga histórica**, con encolado desde SQL:
   ```sql
   select bot.encolar(jsonb_build_object('fuente','eph_tasas','archivo', a))
   from unnest(array['cuadros_tasas_indicadores_eph_06_18.xls', /* … */ 'cuadros_tasas_indicadores_eph_09_26.xls']) a;
   select bot.encolar('{"fuente":"eph_pobreza"}');
   select bot.encolar(jsonb_build_object('fuente','pesca','anio', y)) from generate_series(2014, 2026) y;
   select bot.encolar(jsonb_build_object('fuente','pesca_csv','archivo','captura-puerto-flota-2010-2018.csv','anio', y)) from generate_series(2010, 2018) y;
   select bot.encolar('{"fuente":"pesca_csv","archivo":"captura-puerto-flota-2019.csv"}');
   select bot.encolar(jsonb_build_object('fuente','clima_diario','mes', to_char(d,'YYYY-MM')))
     from generate_series(current_date - 365, current_date, interval '1 month') d;
   select bot.encolar('{"fuente":"clima_normales"}');
   -- estado:
   select estado, count(*) from bot.cola_cargas group by 1;
   ```
5. **Webhook de Telegram**: también se configura desde SQL. El secreto sale de Vault y no se ve.
   ```sql
   select net.http_post(bot.url_funcion('telegram-bot'),
     '{"accion":"configurar"}'::jsonb, '{}'::jsonb,
     jsonb_build_object('Content-Type','application/json','x-cargas-token', bot.secreto('cargas_token')));
   ```
6. **Usuarios autorizados**: solo por SQL. Los teléfonos no se guardan en el repositorio.
   ```sql
   insert into bot.usuarios (nombre, telefono, es_admin) values ('Nombre Apellido', '5492231234567', false);
   -- dar de baja:
   update bot.usuarios set activo = false where nombre = 'Nombre Apellido';
   ```

### Probar sin Telegram

La función `telegram-bot` acepta pedidos de administración con el header `x-cargas-token`:

```sql
select net.http_post(bot.url_funcion('telegram-bot'),
  jsonb_build_object('accion','preguntar','pregunta','¿Cuál fue la desocupación en Mar del Plata en el último trimestre?'),
  '{}'::jsonb,
  jsonb_build_object('Content-Type','application/json','x-cargas-token', bot.secreto('cargas_token')));
-- respuesta (unos segundos después):
select content::jsonb from net._http_response order by id desc limit 1;
```

Las acciones disponibles son `configurar`, `info` (estado del webhook y del proveedor de IA) y `preguntar`.

Pruebas locales, sin red ni base:

```bash
deno run -A scripts/pruebas/probar_seguridad.ts
```

```bash
deno run -A scripts/pruebas/probar_eph.ts
```

La segunda (al igual que `probar_pesca.ts` y `probar_clima.ts`) necesita archivos descargados; ver el encabezado de cada script.

### Cambiar de proveedor de IA

`_shared/ia.ts` habla con cualquier API compatible con OpenAI (`/chat/completions`). Se configura con secrets, sin tocar código:

```
IA_PROVEEDOR=openrouter            # o groq (por defecto), openai, u otro nombre
IA_BASE_URL=https://openrouter.ai/api/v1
IA_API_KEY=...                     # para groq alcanza con GROQ_API_KEY
IA_MODELOS=modelo-principal,modelo-de-respaldo
```

Si un modelo falla (cupo agotado o dado de baja), el bot prueba el siguiente de la lista.

---

## Cómo agregar una fuente

1. **Tabla**: escribir una migración nueva en `supabase/migrations/` con:
   - una tabla en el esquema `datos`, con clave primaria natural (para que la carga sea idempotente) y las columnas `archivo_origen` y `cargado_en`;
   - `COMMENT` en la tabla y en cada columna, en castellano: la IA arma el SQL leyendo esos comentarios, así que hay que explicar unidades, valores posibles y advertencias;
   - un `insert into datos.fuentes (...)` con organismo, URL, licencia, descripción, `tablas`, frecuencia y notas metodológicas.

   `databot_lector` recibe permiso de lectura automáticamente, por los default privileges.
2. **Parser**: en `supabase/functions/_shared/fuentes/<fuente>.ts`, una función pura `bytes → filas`. Tiene que fallar ruidosamente si el formato cambia (columnas faltantes, títulos distintos). Agregar un script en `scripts/pruebas/` que la pruebe con un archivo descargado.
3. **Cargador**: una función en `cargar-datos/index.ts` que use `iniciarCarga`, `upsert`, `actualizarFuente` y `terminarCarga`, y `alertarDatoNuevo` si corresponde. Registrarla en `CARGADORES`.
4. **Programación**: `select cron.schedule('mi-fuente', '17 12 * * *', $$select bot.encolar('{"fuente":"mi_fuente","modo":"actualizar"}')$$);`
5. **Verificación**: comparar 2 o 3 cifras de la base contra el archivo original y sumarlas a `scripts/verificar_fuentes.py`.
6. **Opcional**: un comando fijo en `telegram-bot/comandos.ts` y en `configurarComandos()`.

Fuentes candidatas para la próxima etapa:

- datos.mardelplata.gob.ar
- Censo 2022 (INDEC)
- EMTUR (turismo)
- Concejo Deliberante
- catalogo.datos.gba.gob.ar

---

## Estructura

```
supabase/
  migrations/                 esquema, seguridad, fuentes, cola, cron
  functions/
    cargar-datos/index.ts     cargadores por fuente
    telegram-bot/             webhook, comandos, preguntas libres
    _shared/                  parsers, db, IA, consulta segura, gráficos, Telegram
scripts/
  pruebas/                    pruebas locales (Deno)
  verificar_fuentes.py        verificación independiente contra archivos originales
docs/
  INSTRUCTIVO_PERIODISTAS.md
  PRUEBAS_BOT.md              10 preguntas reales de redacción con sus respuestas
```
