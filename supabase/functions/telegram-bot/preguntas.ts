// Preguntas en lenguaje natural.
//  1. La IA traduce la pregunta a UN SELECT sobre el esquema datos.
//  2. La base lo ejecuta con el rol de solo lectura.
//  3. La IA redacta la respuesta usando SOLO las filas devueltas.
//  4. Se verifica que cada número de la redacción esté en las filas; si no,
//     se responde con la tabla de resultados tal cual (sin redacción).
//  5. El pie (fuente, período, actualización) lo arma el código, no la IA.
import { completar, leerJSON, type Mensaje } from "../_shared/ia.ts";
import {
  describirEsquema, ejecutarLectura, type Fila, fuentesDeSQL, pieFuentes, tablaTexto, validarSQL,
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
  verificacion: "ok" | "sin_datos" | "fallback_tabla" | "aclaracion" | "comando" | "error";
  proveedor?: string;
  modelo?: string;
  error?: string;
}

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
- Especies: usar especie ILIKE '%texto%' con la palabra clave (ej. '%langostino%', '%merluza hubbsi%', '%calamar%').
- Para totales anuales de pesca usar pesca_especie_puerto_anual (sumando especies) o pesca_puerto_mensual (sumando meses). Para especie por mes solo hay datos 2010-2019 en pesca_detalle_2010_2019.
- Lluvia: solo existen promedios normales 1981-2010 (clima_normales, variable 'Precipitación'). NO hay lluvia diaria ni de un año concreto.
- Devolvé como máximo 200 filas (LIMIT).
- Si la pregunta pide datos que NO están en estas tablas (turismo, inseguridad, salarios, inflación, precios, lluvia de un día, etc.) o un período fuera de la cobertura, NO inventes ni aproximes con otra cosa: respondé accion "sin_datos" explicando qué falta.
- Respondé CUALQUIER pregunta que se pueda contestar con estas tablas, aunque no sea típica: rankings, comparaciones, récords, promedios, estacionalidad, o cruces entre fuentes.

CRUZAR FUENTES (ej. pesca y desempleo, temperatura y desembarques, pobreza y desocupación)
- Se puede: unilas en un solo SELECT con WITH, una subconsulta por fuente, y JOIN por la unidad de tiempo común.
- Antes de unir, llevá cada fuente a la MISMA granularidad, una fila por período:
  · EPH tasas es trimestral; EPH pobreza, semestral; pesca, mensual (pesca_puerto_mensual) o anual; clima, diario.
  · Lo más preciso es cruzar por trimestre: pesca mensual → trimestre con ((mes - 1) / 3 + 1); clima diario → extract(quarter from fecha).
  · Para cruzar por año, promediá las tasas de la EPH: round(avg(tasa)::numeric, 1), con count(*) AS trimestres_con_dato. NUNCA dejes un año repetido una vez por trimestre.
- Excluí los períodos incompletos de cualquiera de las dos fuentes (año en curso de pesca, años EPH con menos trimestres), o devolvé una columna que lo indique.
- Si preguntan por una "relación", además de la serie calculá en otra columna o en un CTE corr(a, b) AS correlacion y count(*) AS n_periodos (el mismo valor en todas las filas está bien).
- Si una de las dos fuentes no tiene el dato (ej. lluvia de un año concreto), respondé "sin_datos" diciendo qué parte falta y qué sí hay.
- Si la pregunta es ambigua de un modo que cambia el resultado, podés pedir una aclaración breve (accion "aclarar"), pero preferí elegir la interpretación más habitual en periodismo y consultar.

GRÁFICO: proponelo solo si hay una serie temporal o comparación con 3 o más puntos. "x" es la columna del eje horizontal (preferí periodo, anio o fecha ordenados de más viejo a más nuevo: en ese caso ordená el SQL ascendente), "y" las columnas numéricas, "serie" la columna que separa líneas si los datos están en formato largo (ej. area). En series de la EPH incluí la columna periodo en el SELECT y usala como "x". Si cruzás dos magnitudes de unidades distintas (ej. toneladas y %), poné la segunda en "y2" con su "unidad2" (va en un eje a la derecha).

Respondé SOLO un objeto JSON con una de estas formas:
{"accion":"consultar","sql":"SELECT ...","grafico":{"tipo":"line|bar","x":"col","y":["col"],"y2":[],"serie":null,"titulo":"...","unidad":"%|t|°C","unidad2":null} o null}
{"accion":"sin_datos","motivo":"explicación breve en castellano"}
{"accion":"aclarar","pregunta":"pregunta breve al periodista"}`;
}

const PROMPT_REDACCION = `Sos el redactor de MDP Databot, un asistente de datos para una redacción periodística de Mar del Plata.
Escribís la respuesta a la pregunta del periodista usando EXCLUSIVAMENTE las filas que devolvió la base de datos.

REGLAS ESTRICTAS
- Cada número que escribas tiene que estar en las filas, tal cual o redondeado a 1 decimal. No calcules nada nuevo (ni diferencias, ni porcentajes, ni promedios, ni "casi el doble"): si no está en las filas, no lo digas.
- Formato argentino: coma decimal y punto de miles (9,9 %; 401.297,4 t).
- Mencioná el período de cada cifra (ej. "en el segundo trimestre de 2026").
- Si las filas no alcanzan para responder del todo, decilo con claridad.
- Mencioná una nota metodológica SOLO si se refiere exactamente a las filas mostradas (mismo período o misma área: ej. la del 2T2020 si aparece 2T2020; dato parcial del año en curso). Escribila como una oración natural, sin copiar etiquetas como "Nota metodológica:". No agregues advertencias genéricas ni atribuyas al organismo recomendaciones que no estén en las notas.
- "Total 31 aglomerados urbanos" es el total urbano que mide la EPH: llamalo así (o "el total de los 31 aglomerados urbanos"), no "total nacional".
- No describas tendencias ("sostenida", "constante", "siempre", "récord") salvo que las filas lo muestren período por período sin excepciones. Si hubo subas y bajas, decilo y mencioná el pico o el piso con su período.
- Si hay muchas filas (una serie), NO enumeres cada período: resumí con el primero, el último y, si importa, el máximo o el mínimo. El detalle va en la tabla y el gráfico que se agregan solos.
- En cruces entre fuentes: contá qué muestran los datos juntos (ej. en qué períodos uno sube y el otro baja). Si hay una columna de correlación, informala tal cual con su n de períodos; una correlación cercana a 0 (entre -0,3 y 0,3) es débil o nula: decilo. Aclará siempre en una oración que una coincidencia en el tiempo no prueba que una cosa cause la otra. No inventes explicaciones (ni pandemia, ni temporadas, ni políticas) que no estén en las notas.
- Si un período es parcial o incompleto, no lo compares como si fuera completo: aclaralo.
- Tono periodístico, claro y neutral. Entre 1 y 5 oraciones. Texto plano, sin markdown, sin listas largas, sin emojis.
- NO cites la fuente ni la fecha de actualización: se agregan automáticamente al pie.`;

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

export async function responderPregunta(pregunta: string): Promise<Respuesta> {
  const esquema = await describirEsquema();
  const mensajes: Mensaje[] = [
    { role: "system", content: promptSQL(esquema) },
    { role: "user", content: pregunta },
  ];
  let proveedor = "", modelo = "";
  let sql: string | null = null;
  let filas: Fila[] = [];
  let truncado = false;
  // deno-lint-ignore no-explicit-any
  let plan: any = null;
  let ultimoError = "";

  for (let intento = 0; intento < 2; intento++) {
    const r = await completar(mensajes, { json: true, maxTokens: 1500 });
    proveedor = r.proveedor;
    modelo = r.modelo;
    try {
      plan = leerJSON(r.texto);
    } catch (e) {
      ultimoError = String(e);
      mensajes.push({ role: "assistant", content: r.texto }, { role: "user", content: "Respondé solo con el objeto JSON pedido." });
      continue;
    }
    if (plan.accion === "sin_datos") {
      return {
        html: `🤷 <b>No tengo ese dato en la base.</b>\n${esc(String(plan.motivo ?? ""))}\n\nNo hago estimaciones. Mirá qué hay disponible con /fuentes.`,
        sql: null, filas: [], fuentes: [], grafico: null, verificacion: "sin_datos", proveedor, modelo,
      };
    }
    if (plan.accion === "aclarar") {
      return {
        html: `🤔 ${esc(String(plan.pregunta ?? "¿Podés precisar la pregunta?"))}`,
        sql: null, filas: [], fuentes: [], grafico: null, verificacion: "aclaracion", proveedor, modelo,
      };
    }
    const v = validarSQL(String(plan.sql ?? ""));
    if (!v.ok) {
      ultimoError = v.motivo;
      mensajes.push({ role: "assistant", content: r.texto }, {
        role: "user", content: `La consulta fue rechazada: ${v.motivo}. Corregila respetando las reglas y respondé solo JSON.`,
      });
      continue;
    }
    try {
      sql = v.sql;
      ({ filas, truncado } = await ejecutarLectura(sql));
      ultimoError = "";
      break;
    } catch (e) {
      ultimoError = String((e as Error).message ?? e);
      sql = null;
      mensajes.push({ role: "assistant", content: r.texto }, {
        role: "user", content: `La base devolvió este error: ${ultimoError.slice(0, 400)}. Corregí la consulta y respondé solo JSON.`,
      });
    }
  }

  if (!sql) {
    return {
      html: "⚠️ No pude armar una consulta válida para esa pregunta. Probá reformularla o usá un comando (/ayuda).",
      sql: null, filas: [], fuentes: [], grafico: null, verificacion: "error", proveedor, modelo, error: ultimoError,
    };
  }

  const fuentes = await fuentesDeSQL(sql);
  const pie = pieFuentes(fuentes, filas);
  if (!filas.length) {
    return {
      html: `🤷 <b>La consulta no devolvió datos.</b> Puede que el período o el nombre no estén en la base (no estimo valores faltantes).\n\n${pie}`,
      sql, filas, fuentes: fuentes.map((f) => f.id), grafico: null, verificacion: "sin_datos", proveedor, modelo,
    };
  }

  // Redacción a partir de las filas.
  const muestra = filas.slice(0, 80);
  const notas = fuentes.map((f) => `${f.id}: ${f.notas ?? ""}`).join("\n");
  let cuerpo = "";
  let verificacion: Respuesta["verificacion"] = "ok";
  let errorRed: string | undefined;
  try {
    const red = await completar([
      { role: "system", content: PROMPT_REDACCION },
      {
        role: "user",
        content: `PREGUNTA: ${pregunta}\n\nSQL EJECUTADO:\n${sql}\n\nFILAS (${filas.length}${truncado ? "+, truncado" : ""}${
          filas.length > muestra.length ? `, se muestran ${muestra.length}` : ""
        }):\n${JSON.stringify(muestra)}\n\nNOTAS DE LAS FUENTES:\n${notas}`,
      },
    ], { temperatura: 0.1, maxTokens: 1500 });
    modelo = red.modelo;
    const texto = red.texto.trim();
    if (red.cortada) throw new Error("la redacción quedó cortada (límite de tokens)");
    // Nombres fijos con números ("31 aglomerados", "1981-2010") no son cifras:
    // se quitan antes de verificar, así un "31 %" inventado sigue sin pasar.
    const sinNombres = texto
      .replace(/\b31(?=[^\d%]{1,25}aglomerad)/gi, "")
      .replace(/\b1981\s*[-–]\s*2010\b/g, "");
    const malos = verificarNumeros(sinNombres, filas, [pregunta, notas]);
    if (malos.length) {
      verificacion = "fallback_tabla";
      // Se guarda el texto rechazado para auditar por qué no pasó.
      errorRed = `números no verificados: ${malos.join(", ")} | texto: ${texto.slice(0, 600)}`;
    } else {
      cuerpo = esc(texto);
    }
  } catch (e) {
    verificacion = "fallback_tabla";
    errorRed = String(e);
  }
  if (verificacion === "fallback_tabla") {
    cuerpo = `Resultado de la consulta (sin redacción automática):\n${tablaTexto(filas, 40)}`;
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
    verificacion, proveedor, modelo, error: errorRed,
  };
}
