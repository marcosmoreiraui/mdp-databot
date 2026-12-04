// Preguntas en lenguaje natural.
//  0. Con el contexto de las últimas preguntas del chat, la IA completa las
//     repreguntas ("¿y en Bahía Blanca?") y puede explorar la base con hasta
//     dos consultas previas (qué especies, años o áreas hay) antes de decidir.
//  1. La IA traduce la pregunta a UN SELECT sobre el esquema datos.
//  2. La base lo ejecuta con el rol de solo lectura.
//  3. La IA redacta la respuesta usando SOLO las filas devueltas.
//  4. Se verifica que cada número de la redacción esté en las filas; si no,
//     se responde con la tabla de resultados tal cual (sin redacción).
//  5. El pie (fuente, período, actualización) lo arma el código, no la IA.
import { completar, leerJSON, type Mensaje } from "../_shared/ia.ts";
import {
  describirEsquema, ejecutarLectura, type Fila, fuentesDeSQL, numerosEnTexto, pieFuentes, tablaTexto, validarSQL,
  verificarNumeros,
} from "../_shared/consulta.ts";
import { validarGrafico, type PedidoGrafico } from "../_shared/grafico.ts";
import { esc } from "../_shared/telegram.ts";

export interface Respuesta {
  html: string;
  sql: string | null;
  filas: Fila[];
  fuentes: string[];
  grafico: { pedido: PedidoGrafico; filas: Fila[]; pie: string } | null;
  verificacion: "ok" | "sin_datos" | "fallback_tabla" | "aclaracion" | "orientacion" | "comando" | "error";
  /** Preguntas de seguimiento (sin cifras), se muestran como botones. */
  sugerencias?: string[];
  /** La pregunta completa tal como la entendió el bot (resuelve repreguntas). */
  interpretada?: string;
  proveedor?: string;
  modelo?: string;
  error?: string;
}

/** Una pregunta anterior del mismo chat (contexto para repreguntas). */
export interface Turno { pregunta: string; interpretada: string | null; sql: string | null; resumen: string }

const hoy = () =>
  new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);

function promptSQL(esquema: string) {
  return `Sos el componente que traduce preguntas de periodistas de Mar del Plata (Argentina) a SQL de PostgreSQL para "MDP Databot". Hoy es ${hoy()}.

Tu ÚNICA tarea es escribir una consulta SELECT sobre las tablas de abajo. NUNCA respondas con cifras propias ni de memoria: los números los aporta la base.

ESQUEMA DISPONIBLE (solo esto existe):
${esquema}

REGLAS
- Un solo SELECT (puede empezar con WITH). Siempre nombres calificados: datos.tabla.
- Hacé en SQL todos los cálculos que la respuesta necesite (diferencias, variaciones porcentuales, promedios, máximos, rankings, sumas). La redacción posterior no puede calcular nada.
- En comparaciones (entre años, períodos o lugares) devolvé los DOS valores comparados además de la diferencia o variación.
- Incluí siempre en el SELECT las columnas que identifican cada dato: periodo / anio / trimestre / semestre / mes / fecha, y area / puerto / especie / estacion, para poder citarlo.
- Redondeá con round(valor::numeric, 1). Las tasas ya están en %; las diferencias entre tasas son puntos porcentuales.
- Si no aclaran el lugar, es Mar del Plata (area = 'Mar del Plata', puerto = 'Mar del Plata', estacion = 'MAR DEL PLATA AERO').
- "El país", "a nivel nacional", "la Argentina" en EPH = area 'Total 31 aglomerados urbanos' (es el total urbano que mide la EPH).
- "Último dato", "actual", "hoy": ordenar por anio DESC, trimestre/semestre DESC y limitar. NUNCA ordenes ni uses max/min sobre la columna periodo: es texto ('4T2025' > '2T2026').
- "Este año", "este mes", "ahora", "últimamente" o un año que la tabla todavía no tiene (mirá la COBERTURA): usá el ÚLTIMO período con datos de esa tabla (WHERE anio = (SELECT max(anio) FROM datos.tabla)), devolvé la columna anio y decilo en pregunta_completa (ej. "… en 2025, último año con datos"). NO respondas sin_datos por eso.
- "Qué creció/cayó más" (especies, puertos, áreas): ordená por la variación ABSOLUTA (toneladas, puntos). Si piden porcentaje, excluí bases chicas (en pesca, menos de 1.000 t en el año base) y devolvé también las toneladas de ambos años.
- Especies: usar especie ILIKE '%texto%' con la palabra clave (ej. '%langostino%', '%merluza hubbsi%', '%calamar%'). "Merluza" sola es la merluza común: '%merluza hubbsi%' (viene partida en varias zonas: sumalas). Un ILIKE puede coincidir con varias especies: sumalas o devolvé todas, NUNCA LIMIT 1 sobre filas sin ordenar por toneladas.
- Para totales anuales de pesca usar pesca_especie_puerto_anual (sumando especies) o pesca_puerto_mensual (sumando meses). Para especie por mes solo hay datos 2010-2019 en pesca_detalle_2010_2019.
- Lluvia: solo existen promedios normales 1981-2010 (clima_normales, variable 'Precipitación'). NO hay lluvia diaria ni de un año concreto.
- En ORDER BY podés usar un alias solo, tal cual (ORDER BY variacion DESC), pero NO dentro de una expresión (abs(variacion), variacion * -1): ahí repetí la expresión completa o calculala antes en un WITH.
- Devolvé como máximo 200 filas (LIMIT).
- Si la pregunta pide datos que NO están en estas tablas (salarios, inflación, precios, alquileres, lluvia de un día, etc.) o un período fuera de la cobertura, NO inventes ni aproximes con otra cosa: respondé accion "sin_datos" explicando qué falta.
- Respondé CUALQUIER pregunta que se pueda contestar con estas tablas, aunque no sea típica: rankings, comparaciones, récords, promedios, estacionalidad, o cruces entre fuentes.

CRUZAR FUENTES (ej. pesca y desempleo, temperatura y desembarques, pobreza y desocupación)
- Se puede: unilas en un solo SELECT con WITH, una subconsulta por fuente, y JOIN por la unidad de tiempo común.
- Antes de unir, llevá cada fuente a la MISMA granularidad, una fila por período:
  · EPH tasas es trimestral; EPH pobreza, semestral; pesca, mensual (pesca_puerto_mensual) o anual; clima, diario.
  · Lo más preciso es cruzar por trimestre: pesca mensual → trimestre con ((mes - 1) / 3 + 1); clima diario → extract(quarter from fecha).
  · Para cruzar por año, promediá las tasas de la EPH: round(avg(tasa)::numeric, 1), con count(*) AS trimestres_con_dato. NUNCA dejes un año repetido una vez por trimestre.
- Excluí los períodos incompletos de cualquiera de las dos fuentes (año en curso de pesca, años EPH con menos trimestres), o devolvé una columna que lo indique.
- Para evaluar una "relación" o si algo "tiene que ver" con otra cosa hacen falta varios períodos: armá una serie de al menos 5 años (o trimestres) con el TOTAL de cada indicador, una fila por período, no un solo par de años ni un listado de especies.
- Si preguntan por una "relación", además de la serie calculá en otra columna o en un CTE corr(a, b) AS correlacion y count(*) AS n_periodos (el mismo valor en todas las filas está bien).
- Si una de las dos fuentes no tiene el dato (ej. lluvia de un año concreto), respondé "sin_datos" diciendo qué parte falta y qué sí hay.

PREGUNTAS ABIERTAS O VAGAS
- Si la pregunta es vaga o exploratoria ("¿qué hay del puerto?", "¿cómo viene el empleo?", "contame algo de pobreza"), NO pidas aclaración: elegí la consulta más útil para un periodista (el último dato y su comparación con el anterior o con el total urbano, o un ranking) y ofrecé sugerencias para profundizar.
- Si preguntan qué se puede consultar, piden ideas o no saben qué buscar ("no sé qué preguntar", "¿qué datos tenés de clima?"), respondé accion "orientar": 2 a 4 oraciones en lenguaje llano y con voseo rioplatense ("podés", "fijate"), sobre qué temas hay, desde qué año y con qué detalle (por mes, por especie, por trimestre). NUNCA nombres de tablas ni columnas, sin viñetas, SIN cifras de los datos. Y sugerencias concretas.
- Si piden "datos interesantes", "algo random", "todo" o "lo que tengas", no pidas aclaración: elegí un dato llamativo de cualquier tabla (un récord, un ranking, el último dato con su comparación) y ofrecé sugerencias de otros temas.
- Las palabras del periodista no tienen que coincidir con las de las tablas: "locales", "negocios" o "comercios que abrieron" son habilitaciones comerciales; "turistas" o "temporada" son arribos de turistas; "Mardel" es Mar del Plata. Buscá la tabla por el sentido.
- Pedí aclaración (accion "aclarar") solo si es imposible elegir una interpretación razonable. Con conversación previa, una pregunta corta ("¿y comparado con 2023?", "¿en los mismos períodos?") SIEMPRE es una repregunta del tema anterior: nunca pidas aclaración.

EXPLORAR ANTES DE RESPONDER
- Si no sabés qué valores existen (nombres de especies, áreas, años o meses con datos), podés hacer una consulta exploratoria corta con accion "explorar" (ej. SELECT DISTINCT especie ... WHERE especie ILIKE '%pez%'). Te devuelvo las filas y después respondés. Máximo 2 exploraciones; usalas solo si hacen falta.

CONVERSACIÓN
- Puede haber preguntas anteriores del mismo periodista. Si la nueva es una repregunta ("¿y en Bahía Blanca?", "¿y el año anterior?", "¿y la indigencia?", "mostrame más"), completala con ese contexto: mismo tema, período o lugar salvo lo que cambie. Si es un tema nuevo, ignorá el contexto.
- Siempre devolvé "pregunta_completa": la pregunta reescrita de forma autónoma, como la entendiste.

SUGERENCIAS
- Siempre devolvé "sugerencias": 2 o 3 preguntas cortas de seguimiento (máx. 80 caracteres, en castellano rioplatense natural, como las haría un periodista) que se puedan responder con estas tablas: profundizar, comparar con otro lugar o período, o cruzar con otra fuente. Sin cifras (solo años si hace falta).

GRÁFICO: proponelo solo si hay una serie temporal o comparación con 3 o más puntos. "x" es la columna del eje horizontal (preferí periodo, anio o fecha ordenados de más viejo a más nuevo: en ese caso ordená el SQL ascendente), "y" las columnas numéricas, "serie" la columna que separa líneas si los datos están en formato largo (ej. area). En series de la EPH incluí la columna periodo en el SELECT y usala como "x". Si cruzás dos magnitudes de unidades distintas (ej. toneladas y %), poné la segunda en "y2" con su "unidad2" (va en un eje a la derecha).

Respondé SOLO un objeto JSON con una de estas formas:
{"accion":"consultar","pregunta_completa":"...","sql":"SELECT ...","grafico":{"tipo":"line|bar","x":"col","y":["col"],"y2":[],"serie":null,"titulo":"...","unidad":"%|t|°C","unidad2":null} o null,"sugerencias":["..."]}
{"accion":"explorar","sql":"SELECT DISTINCT ..."}
{"accion":"orientar","pregunta_completa":"...","texto":"...","sugerencias":["..."]}
{"accion":"sin_datos","pregunta_completa":"...","motivo":"qué falta y qué sí hay parecido","sugerencias":["..."]}
{"accion":"aclarar","pregunta":"pregunta breve al periodista","sugerencias":["..."]}`;
}

const PROMPT_REDACCION = `Sos el redactor de MDP Databot, un asistente de datos para una redacción periodística de Mar del Plata.
Escribís la respuesta a la pregunta del periodista usando EXCLUSIVAMENTE las filas que devolvió la base de datos.

REGLAS ESTRICTAS
- Cada número que escribas tiene que estar en las filas, tal cual o redondeado a 1 decimal. No calcules nada nuevo (ni diferencias, ni porcentajes, ni promedios, ni "casi el doble"): si no está en las filas, no lo digas.
- Formato argentino: coma decimal y punto de miles (9,9 %; 401.297,4 t).
- Mencioná el período de cada cifra (ej. "en el segundo trimestre de 2026").
- Si las filas no alcanzan para responder del todo, decilo con claridad.
- Mencioná una nota metodológica SOLO si se refiere exactamente a las filas mostradas (mismo período o misma área: ej. la del 2T2020 si aparece 2T2020; dato parcial del año en curso). Escribila como una oración natural, sin copiar etiquetas como "Nota metodológica:". No agregues advertencias genéricas ("las cifras pueden variar", "se recomienda cautela") ni atribuyas al organismo recomendaciones que no estén en las notas.
- "Total 31 aglomerados urbanos" es el total urbano que mide la EPH: llamalo así (o "el total de los 31 aglomerados urbanos"), no "total nacional".
- No describas tendencias ("sostenida", "constante", "siempre", "récord") salvo que las filas lo muestren período por período sin excepciones. Si hubo subas y bajas, decilo y mencioná el pico o el piso con su período.
- Si hay muchas filas (una serie), NO enumeres cada período: resumí con el primero, el último y, si importa, el máximo o el mínimo. El detalle va en la tabla y el gráfico que se agregan solos.
- En cruces entre fuentes: contá qué muestran los datos juntos (ej. en qué períodos uno sube y el otro baja). Si hay una columna de correlación, informala tal cual con su n de períodos; una correlación cercana a 0 (entre -0,3 y 0,3) es débil o nula: decilo. Aclará siempre en una oración que una coincidencia en el tiempo no prueba que una cosa cause la otra. No inventes explicaciones (ni pandemia, ni temporadas, ni políticas) que no estén en las notas.
- Si un período es parcial o incompleto, no lo compares como si fuera completo: aclaralo.
- Podés dar contexto útil que surja de las filas (qué lugar ocupa, cómo se compara, el máximo o mínimo de la serie), siempre con cifras de las filas.
- Tono periodístico, claro y neutral. Entre 1 y 6 oraciones. Texto plano, sin markdown, sin listas largas, sin emojis.
- NO cites la fuente ni la fecha de actualización: se agregan automáticamente al pie. Nunca uses nombres internos (de tablas, columnas o identificadores con guion bajo).`;

/** Para el gráfico: filas de más vieja a más nueva si hay columnas de tiempo. */
function cronologico(filas: Fila[]): Fila[] {
  const c = Object.keys(filas[0] ?? {});
  const sub = ["trimestre", "semestre", "mes"].find((x) => c.includes(x));
  const clave = (f: Fila) =>
    c.includes("fecha") ? String(f.fecha)
    : c.includes("anio") ? `${f.anio}-${String(sub ? f[sub] : 0).padStart(2, "0")}`
    : null;
  if (clave(filas[0] ?? {}) === null) return filas;
  return [...filas].sort((a, b) => (clave(a)! < clave(b)! ? -1 : clave(a)! > clave(b)! ? 1 : 0));
}

/** Si el eje x es "anio" pero hay varias filas por año (trimestres o semestres),
 *  usa una etiqueta "1T2020"/"1S2020" para no apilar valores en un mismo punto. */
// deno-lint-ignore no-explicit-any
function conEtiquetaPeriodo(filas: Fila[], g: any): Fila[] {
  if (!g || g.x !== "anio" || !filas.length) return filas;
  const sub = ["trimestre", "semestre"].find((c) => c in filas[0]);
  if (!sub || new Set(filas.map((f) => f.anio)).size === filas.length) return filas;
  g.x = "periodo";
  const letra = sub === "trimestre" ? "T" : "S";
  return filas.map((f) => ({ ...f, periodo: `${f[sub]}${letra}${f.anio}` }));
}

/** Sugerencias seguras: sin cifras (salvo años), cortas, sin repetir. */
function limpiarSugerencias(x: unknown): string[] {
  if (!Array.isArray(x)) return [];
  const out: string[] = [];
  for (const v of x) {
    const t = String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 90);
    if (t.length < 8) continue;
    if (numerosEnTexto(t).some((n) => !/^(19|20)\d\d$/.test(n))) continue;
    if (!out.includes(t)) out.push(t);
  }
  return out.slice(0, 3);
}

function contexto(historial: Turno[]): string {
  if (!historial.length) return "";
  return "CONVERSACIÓN PREVIA (de la más vieja a la más nueva):\n" + historial.map((t, i) =>
    `${i + 1}. Pregunta: ${t.pregunta}${t.interpretada && t.interpretada !== t.pregunta ? `\n   Entendida como: ${t.interpretada}` : ""}${
      t.sql ? `\n   SQL: ${t.sql.replace(/\s+/g, " ").slice(0, 700)}` : ""
    }\n   Resultado: ${t.resumen}`
  ).join("\n") + "\n\n";
}

const MAX_EXPLORACIONES = 2;

export async function responderPregunta(pregunta: string, historial: Turno[] = []): Promise<Respuesta> {
  // Solo las tablas que tienen que ver con la pregunta y las anteriores (el cupo de Groq es chico).
  const esquema = await describirEsquema(
    [pregunta, ...historial.flatMap((t) => [t.pregunta, t.interpretada ?? "", t.sql ?? ""])].join(" \n"),
  );
  const mensajes: Mensaje[] = [
    { role: "system", content: promptSQL(esquema) },
    { role: "user", content: `${contexto(historial)}PREGUNTA NUEVA: ${pregunta}` },
  ];
  let proveedor = "", modelo = "";
  let sql: string | null = null;
  let filas: Fila[] = [];
  let truncado = false;
  // deno-lint-ignore no-explicit-any
  let plan: any = null;
  let ultimoError = "";

  let exploraciones = 0, errores = 0;
  let insistio = false, reintentoVacio = false;
  // Bucle: exploraciones (máx. 2) + correcciones de errores (máx. 2) + una insistencia
  // si pide aclaración + un reintento si la consulta no devuelve filas + la consulta final.
  while (exploraciones <= MAX_EXPLORACIONES && errores < 2) {
    const r = await completar(mensajes, { json: true, maxTokens: 1500 });
    proveedor = r.proveedor;
    modelo = r.modelo;
    try {
      plan = leerJSON(r.texto);
    } catch (e) {
      ultimoError = String(e);
      errores++;
      mensajes.push({ role: "assistant", content: r.texto }, { role: "user", content: "Respondé solo con el objeto JSON pedido." });
      continue;
    }
    const sugerencias = limpiarSugerencias(plan.sugerencias);
    const interpretada = plan.pregunta_completa ? String(plan.pregunta_completa).slice(0, 300) : undefined;
    if (plan.accion === "sin_datos") {
      return {
        html: `🤷 <b>No tengo ese dato en la base.</b>\n${esc(String(plan.motivo ?? ""))}\n\nNo hago estimaciones. Mirá qué hay disponible con /fuentes${sugerencias.length ? " o probá alguna de estas preguntas:" : "."}`,
        sql: null, filas: [], fuentes: [], grafico: null, verificacion: "sin_datos", proveedor, modelo, sugerencias, interpretada,
      };
    }
    if (plan.accion === "aclarar" && !insistio) {
      // Una segunda oportunidad: casi siempre hay una lectura razonable (o es una repregunta).
      insistio = true;
      mensajes.push({ role: "assistant", content: r.texto }, {
        role: "user",
        content: (historial.length
          ? "No pidas aclaración: interpretá la pregunta como continuación de la conversación previa (mismo tema) y consultá."
          : "No pidas aclaración: elegí la interpretación más razonable y consultá, o respondé con orientar si pide ideas.") +
          " Solo JSON.",
      });
      continue;
    }
    if (plan.accion === "aclarar") {
      return {
        html: `🤔 ${esc(String(plan.pregunta ?? "¿Podés precisar la pregunta?"))}`,
        sql: null, filas: [], fuentes: [], grafico: null, verificacion: "aclaracion", proveedor, modelo, sugerencias, interpretada,
      };
    }
    if (plan.accion === "orientar") {
      // Sin cifras de datos: solo se aceptan números que estén en la descripción del esquema (años de cobertura).
      const texto = String(plan.texto ?? "").trim();
      const ok = texto && !verificarNumeros(texto, [], [esquema, pregunta]).length;
      return {
        html: `🧭 ${ok ? esc(texto) : "Te muestro qué hay en la base con /fuentes."}${sugerencias.length ? "\n\nPodés empezar por acá:" : ""}`,
        sql: null, filas: [], fuentes: [], grafico: null, verificacion: "orientacion", proveedor, modelo, sugerencias, interpretada,
      };
    }
    const v = validarSQL(String(plan.sql ?? ""));
    if (!v.ok) {
      ultimoError = v.motivo;
      errores++;
      mensajes.push({ role: "assistant", content: r.texto }, {
        role: "user", content: `La consulta fue rechazada: ${v.motivo}. Corregila respetando las reglas y respondé solo JSON.`,
      });
      continue;
    }
    try {
      const res = await ejecutarLectura(v.sql);
      if (plan.accion === "explorar") {
        exploraciones++;
        const quedan = MAX_EXPLORACIONES - exploraciones;
        mensajes.push({ role: "assistant", content: r.texto }, {
          role: "user",
          content: `RESULTADO DE LA EXPLORACIÓN (${res.filas.length} filas${res.filas.length > 40 ? ", se muestran 40" : ""}):\n${
            JSON.stringify(res.filas.slice(0, 40)).slice(0, 3000)
          }\n\n${quedan > 0 ? `Podés explorar ${quedan} vez más o responder.` : "Ya no podés explorar: respondé con consultar, sin_datos u orientar."} Solo JSON.`,
        });
        continue;
      }
      if (!res.filas.length && !reintentoVacio) {
        // Sin filas: casi siempre es un año que la tabla todavía no tiene ("este año")
        // o un nombre mal escrito. Una vuelta más antes de decir que no hay datos.
        reintentoVacio = true;
        mensajes.push({ role: "assistant", content: r.texto }, {
          role: "user",
          content: "La consulta no devolvió filas. Si el período pedido no tiene datos todavía, consultá el último período " +
            "disponible de esa tabla (max(anio)) y aclaralo en pregunta_completa; si filtraste por un nombre, probá con ILIKE " +
            "y una palabra clave más corta. Si de verdad no hay datos, respondé sin_datos. Solo JSON.",
        });
        continue;
      }
      sql = v.sql;
      ({ filas, truncado } = res);
      ultimoError = "";
      break;
    } catch (e) {
      ultimoError = String((e as Error).message ?? e);
      errores++;
      mensajes.push({ role: "assistant", content: r.texto }, {
        role: "user", content: `La base devolvió este error: ${ultimoError.slice(0, 400)}. Corregí la consulta y respondé solo JSON.`,
      });
    }
  }

  const sugerencias = limpiarSugerencias(plan?.sugerencias);
  const interpretada = plan?.pregunta_completa ? String(plan.pregunta_completa).slice(0, 300) : undefined;
  if (!sql) {
    return {
      sugerencias, interpretada,
      html: "⚠️ No pude armar una consulta válida para esa pregunta. Probá reformularla o usá un comando (/ayuda).",
      sql: null, filas: [], fuentes: [], grafico: null, verificacion: "error", proveedor, modelo, error: ultimoError,
    };
  }

  const fuentes = await fuentesDeSQL(sql);
  const pie = pieFuentes(fuentes, filas, sql);
  if (!filas.length) {
    return {
      sugerencias, interpretada,
      html: `🤷 <b>La consulta no devolvió datos.</b> Puede que el período o el nombre no estén en la base (no estimo valores faltantes).\n\n${pie}`,
      sql, filas, fuentes: fuentes.map((f) => f.id), grafico: null, verificacion: "sin_datos", proveedor, modelo,
    };
  }

  // Redacción a partir de las filas.
  const muestra = filas.slice(0, 80);
  const notas = fuentes.map((f) => `${f.nombre} (${f.organismo.split(/ [(–-]/)[0]}): ${f.notas ?? ""}`).join("\n");
  let cuerpo = "";
  let verificacion: Respuesta["verificacion"] = "ok";
  let errorRed: string | undefined;
  const mensajesRed: Mensaje[] = [
    { role: "system", content: PROMPT_REDACCION },
    {
      role: "user",
      content: `PREGUNTA: ${interpretada ?? pregunta}${interpretada && interpretada !== pregunta ? ` (el periodista escribió: "${pregunta}")` : ""}\n\nSQL EJECUTADO:\n${sql}\n\nFILAS (${filas.length}${truncado ? "+, truncado" : ""}${
        filas.length > muestra.length ? `, se muestran ${muestra.length}` : ""
      }):\n${JSON.stringify(muestra)}\n\nNOTAS DE LAS FUENTES:\n${notas}`,
    },
  ];
  // También valen los años que aparecen en nombres de columnas (ton_2024) o filtros del SQL.
  const aniosSQL = [...Object.keys(filas[0] ?? {}), ...(sql.match(/\b(19|20)\d\d\b/g) ?? [])]
    .join(" ").match(/(19|20)\d\d/g)?.join(" ") ?? "";
  // Dos intentos: si un número no está en las filas, se le dice cuál y se reescribe.
  for (let intento = 0; intento < 2; intento++) {
    try {
      const red = await completar(mensajesRed, { temperatura: 0.1, maxTokens: 1500 });
      modelo = red.modelo;
      // Separador de miles con espacio ("27 802,1", a veces espacio fino): se pasa a punto.
      const texto = red.texto.trim().replace(/(\d)[ \u00a0\u202f\u2009](?=\d{3}(?!\d))/g, "$1.");
      if (red.cortada) throw new Error("la redacción quedó cortada (límite de tokens)");
      // Nombres fijos con números ("31 aglomerados", "1981-2010") no son cifras:
      // se quitan antes de verificar, así un "31 %" inventado sigue sin pasar.
      const sinNombres = texto
        .replace(/\b31(?=[^\d%]{1,25}aglomerad)/gi, "")
        .replace(/\b1981\s*[-–]\s*2010\b/g, "");
      const malos = verificarNumeros(sinNombres, filas, [pregunta, notas, aniosSQL]);
      if (!malos.length) {
        verificacion = "ok";
        cuerpo = esc(texto);
        errorRed = intento ? `${errorRed} | corregido en el 2.º intento` : undefined;
        break;
      }
      verificacion = "fallback_tabla";
      // Se guarda el texto rechazado para auditar por qué no pasó.
      errorRed = `números no verificados: ${malos.join(", ")} | texto: ${texto.slice(0, 600)}`;
      mensajesRed.push({ role: "assistant", content: red.texto }, {
        role: "user",
        content: `Estos números NO están en las filas: ${malos.join(", ")}. Reescribí la respuesta usando solo cifras que estén en las filas, copiadas tal cual.`,
      });
    } catch (e) {
      verificacion = "fallback_tabla";
      errorRed = String(e);
      break;
    }
  }
  if (verificacion === "fallback_tabla") {
    cuerpo = `Resultado de la consulta (sin redacción automática):\n${tablaTexto(filas, 15)}`;
  } else if (filas.length > 1 && filas.length <= 40) {
    cuerpo += `\n${tablaTexto(filas, 40)}`;
  }

  const filasG = conEtiquetaPeriodo(cronologico(filas), plan?.grafico);
  const ped = validarGrafico(plan?.grafico, filasG);
  const pieTexto = `Fuente: ${fuentes.map((f) => f.organismo.split(" (")[0]).join("; ") || "MDP Databot"}`;
  return {
    html: `${cuerpo}\n\n${pie}`,
    sql, filas, fuentes: fuentes.map((f) => f.id),
    grafico: ped ? { pedido: ped, filas: filasG, pie: pieTexto } : null,
    verificacion, proveedor, modelo, error: errorRed, sugerencias, interpretada,
  };
}
