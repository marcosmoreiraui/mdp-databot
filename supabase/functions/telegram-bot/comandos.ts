// Comandos con consultas fijas y textos armados por código (sin IA):
// siempre dan la misma respuesta para los mismos datos.
import { db } from "../_shared/db.ts";
import { ejecutarLectura, type Fila, fmtNum, fuentesDeSQL, pieFuentes, tablaTexto } from "../_shared/consulta.ts";
import { esc } from "../_shared/telegram.ts";
import { MESES, mesAnio } from "../_shared/util.ts";
import type { Respuesta } from "./preguntas.ts";

const TOTAL = "Total 31 aglomerados urbanos";
const ORD: Record<number, string> = { 1: "primer", 2: "segundo", 3: "tercer", 4: "cuarto" };
const trimestre = (t: number, a: number) => `${ORD[t]} trimestre de ${a}`;
const semestre = (s: number, a: number) => `${s === 1 ? "primer" : "segundo"} semestre de ${a}`;
const pct = (v: unknown) => `${fmtNum(v, 1)}%`;

async function armar(sql: string, html: (filas: Fila[]) => string, grafico?: Respuesta["grafico"] | ((f: Fila[]) => Respuesta["grafico"])): Promise<Respuesta> {
  const { filas } = await ejecutarLectura(sql);
  const fuentes = await fuentesDeSQL(sql);
  if (!filas.length) {
    return { html: "🤷 Todavía no hay datos cargados para este comando.", sql, filas, fuentes: [], grafico: null, verificacion: "sin_datos" };
  }
  return {
    html: `${html(filas)}\n\n${pieFuentes(fuentes, filas)}`,
    sql, filas, fuentes: fuentes.map((f) => f.id),
    grafico: typeof grafico === "function" ? grafico(filas) : grafico ?? null,
    verificacion: "comando",
  };
}

export function desempleo(): Promise<Respuesta> {
  const sql = `select periodo, anio, trimestre,
  max(tasa_desocupacion) filter (where area = 'Mar del Plata') as desocupacion_mdp,
  max(tasa_desocupacion) filter (where area = '${TOTAL}') as desocupacion_total_31,
  max(tasa_actividad) filter (where area = 'Mar del Plata') as actividad_mdp,
  max(tasa_empleo) filter (where area = 'Mar del Plata') as empleo_mdp
from datos.eph_tasas
where area in ('Mar del Plata', '${TOTAL}')
group by periodo, anio, trimestre
order by anio desc, trimestre desc
limit 12`;
  return armar(sql, (f) => {
    const u = f[0], ant = f[1], interanual = f[4];
    const l = [
      `📉 <b>Desocupación en Mar del Plata</b> — ${trimestre(u.trimestre as number, u.anio as number)}`,
      ``,
      `• Mar del Plata: <b>${pct(u.desocupacion_mdp)}</b>`,
      `• Total 31 aglomerados urbanos: ${pct(u.desocupacion_total_31)}`,
    ];
    if (ant) l.push(`• Trimestre anterior (${ant.periodo}) en Mar del Plata: ${pct(ant.desocupacion_mdp)}`);
    if (interanual && interanual.trimestre === u.trimestre && interanual.anio === (u.anio as number) - 1) {
      l.push(`• Mismo trimestre del año anterior (${interanual.periodo}): ${pct(interanual.desocupacion_mdp)}`);
    }
    l.push(`• Actividad: ${pct(u.actividad_mdp)} · Empleo: ${pct(u.empleo_mdp)}`);
    l.push(``, `Últimos trimestres (%):`, tablaTexto(f.map((x) => ({
      periodo: x.periodo, mdp: x.desocupacion_mdp, total_31: x.desocupacion_total_31,
    }))));
    l.push(`<i>La EPH mide aglomerados urbanos; el aglomerado Mar del Plata no incluye Batán desde 2013.</i>`);
    return l.join("\n");
  }, (f) => ({
    pedido: {
      tipo: "line", x: "periodo", y: ["desocupacion_mdp", "desocupacion_total_31"], serie: null,
      titulo: "Tasa de desocupación: Mar del Plata vs. total 31 aglomerados (%)", unidad: "%",
    },
    filas: [...f].reverse(), pie: "Fuente: INDEC, Encuesta Permanente de Hogares",
  }));
}

export function pobreza(): Promise<Respuesta> {
  const sql = `select periodo, anio, semestre,
  max(pobreza_personas) filter (where area = 'Mar del Plata') as pobreza_mdp,
  max(pobreza_personas) filter (where area = '${TOTAL}') as pobreza_total_31,
  max(indigencia_personas) filter (where area = 'Mar del Plata') as indigencia_mdp,
  max(indigencia_personas) filter (where area = '${TOTAL}') as indigencia_total_31
from datos.eph_pobreza
where area in ('Mar del Plata', '${TOTAL}')
group by periodo, anio, semestre
order by anio desc, semestre desc
limit 10`;
  return armar(sql, (f) => {
    const u = f[0], ant = f[1], interanual = f[2];
    const l = [
      `🏚 <b>Pobreza e indigencia en Mar del Plata</b> — ${semestre(u.semestre as number, u.anio as number)} (% de personas)`,
      ``,
      `• Pobreza Mar del Plata: <b>${pct(u.pobreza_mdp)}</b> (total 31 aglomerados: ${pct(u.pobreza_total_31)})`,
      `• Indigencia Mar del Plata: <b>${pct(u.indigencia_mdp)}</b> (total 31 aglomerados: ${pct(u.indigencia_total_31)})`,
    ];
    if (ant) l.push(`• Semestre anterior (${ant.periodo}): pobreza ${pct(ant.pobreza_mdp)}, indigencia ${pct(ant.indigencia_mdp)}`);
    if (interanual && interanual.semestre === u.semestre && interanual.anio === (u.anio as number) - 1) {
      l.push(`• Mismo semestre del año anterior (${interanual.periodo}): pobreza ${pct(interanual.pobreza_mdp)}`);
    }
    l.push(``, tablaTexto(f.map((x) => ({
      periodo: x.periodo, pobreza_mdp: x.pobreza_mdp, pobreza_pais: x.pobreza_total_31, indig_mdp: x.indigencia_mdp,
    }))));
    return l.join("\n");
  }, (f) => ({
    pedido: {
      tipo: "line", x: "periodo", y: ["pobreza_mdp", "pobreza_total_31", "indigencia_mdp"], serie: null,
      titulo: "Pobreza e indigencia (% de personas): Mar del Plata vs. total 31 aglomerados", unidad: "%",
    },
    filas: [...f].reverse(), pie: "Fuente: INDEC, Encuesta Permanente de Hogares",
  }));
}

export async function pesca(arg: string): Promise<Respuesta> {
  const especie = arg.trim().replace(/[^\p{L}\s]/gu, "").replace(/\s+/g, " ").slice(0, 40);
  if (!especie) {
    // Total oficial = suma de la tabla puerto×mes (la suma por especie puede
    // diferir en décimas por redondeo de cada especie).
    const sql = `with c as (
  select anio, bool_and(anio_completo) as anio_completo, max(periodo_hasta) as datos_hasta
  from datos.pesca_especie_puerto_anual where puerto = 'Mar del Plata' group by anio
)
select m.anio, round(sum(m.toneladas)::numeric, 1) as toneladas, c.anio_completo, c.datos_hasta
from datos.pesca_puerto_mensual m join c using (anio)
where m.puerto = 'Mar del Plata'
group by m.anio, c.anio_completo, c.datos_hasta
order by m.anio desc
limit 10`;
    return armar(sql, (f) => {
      const l = [`🎣 <b>Desembarques en el puerto de Mar del Plata</b> (toneladas, todas las especies)`, ``];
      for (const x of f.slice(0, 5)) {
        l.push(`• ${x.anio}: <b>${fmtNum(x.toneladas, 1)} t</b>${x.anio_completo ? "" : ` (parcial, datos hasta ${mesAnio(x.datos_hasta)})`}`);
      }
      l.push(``, `Para una especie: /pesca langostino, /pesca merluza, /pesca calamar…`);
      return l.join("\n");
    }, (f) => ({
      pedido: { tipo: "bar", x: "anio", y: ["toneladas"], serie: null, titulo: "Desembarques en Mar del Plata (t)", unidad: "t" },
      filas: [...f].reverse(), pie: "Fuente: Secretaría de Agricultura, Ganadería y Pesca. Año en curso parcial.",
    }));
  }
  const patron = `%${especie.replace(/'/g, "''")}%`;
  const sql = `select e.anio, e.especie, round(sum(e.toneladas)::numeric, 1) as toneladas,
  bool_and(e.anio_completo) as anio_completo, max(e.periodo_hasta) as datos_hasta
from datos.pesca_especie_puerto_anual e
where e.puerto = 'Mar del Plata' and e.especie ilike '${patron}'
group by e.anio, e.especie
order by e.especie, e.anio desc
limit 60`;
  const r = await armar(sql, (f) => {
    const especies = [...new Set(f.map((x) => String(x.especie)))];
    const l = [`🎣 <b>Desembarques de "${esc(especie)}" en Mar del Plata</b> (toneladas)`, ``];
    for (const e of especies.slice(0, 4)) {
      const filas = f.filter((x) => x.especie === e);
      l.push(`<b>${esc(e)}</b>`);
      for (const x of filas.slice(0, 4)) {
        l.push(`• ${x.anio}: ${fmtNum(x.toneladas, 1)} t${x.anio_completo ? "" : ` (parcial, datos hasta ${mesAnio(x.datos_hasta)})`}`);
      }
    }
    if (especies.length > 4) l.push(`… y ${especies.length - 4} especies más que coinciden. Probá un nombre más preciso.`);
    return l.join("\n");
  }, (f) => {
    const especies = [...new Set(f.map((x) => String(x.especie)))];
    if (especies.length !== 1 || f.length < 3) return null;
    return {
      pedido: { tipo: "bar", x: "anio", y: ["toneladas"], serie: null, titulo: `Desembarques de ${especies[0]} en Mar del Plata (t)`, unidad: "t" },
      filas: [...f].reverse(), pie: "Fuente: Secretaría de Agricultura, Ganadería y Pesca. Año en curso parcial.",
    };
  });
  if (r.verificacion === "sin_datos") {
    r.html = `🤷 No encontré la especie "${esc(especie)}" en los desembarques de Mar del Plata. Probá con otro nombre (ej. merluza, langostino, calamar, corvina, caballa, anchoíta).`;
  }
  return r;
}

export async function clima(): Promise<Respuesta> {
  const sql1 = `select fecha, temp_max, temp_min
from datos.clima_diario
where estacion = 'MAR DEL PLATA AERO'
order by fecha desc
limit 7`;
  const mes = new Date(Date.now() - 3 * 3600_000).getUTCMonth() + 1;
  const sql2 = `select variable, unidad, mes, valor, periodo
from datos.clima_normales
where estacion = 'MAR DEL PLATA AERO' and mes = ${mes}
  and variable in ('Temperatura máxima', 'Temperatura mínima', 'Precipitación', 'Días con precipitación')
order by variable`;
  const [a, b] = await Promise.all([ejecutarLectura(sql1), ejecutarLectura(sql2)]);
  const sql = `${sql1};\n\n${sql2}`;
  const fuentes = await fuentesDeSQL(sql);
  if (!a.filas.length) return { html: "🤷 Todavía no hay datos de clima cargados.", sql, filas: [], fuentes: [], grafico: null, verificacion: "sin_datos" };
  const n = (v: string) => b.filas.find((x) => x.variable === v)?.valor;
  const l = [
    `🌡 <b>Clima en Mar del Plata (estación Mar del Plata Aero)</b>`, ``,
    `Últimos días (°C):`,
    tablaTexto(a.filas.map((x) => ({ fecha: String(x.fecha).split("-").reverse().join("/"), maxima: x.temp_max, minima: x.temp_min }))),
  ];
  if (b.filas.length) {
    l.push(
      `Normales de ${MESES[mes - 1]} (${b.filas[0].periodo}): máxima media ${fmtNum(n("Temperatura máxima"), 1)} °C, ` +
        `mínima media ${fmtNum(n("Temperatura mínima"), 1)} °C, lluvia media ${fmtNum(n("Precipitación"), 1)} mm ` +
        `en ${fmtNum(n("Días con precipitación"), 1)} días.`,
    );
  }
  l.push(`<i>El SMN no publica la lluvia diaria como dato abierto: solo hay promedios históricos.</i>`);
  return {
    html: `${l.join("\n")}\n\n${pieFuentes(fuentes, a.filas)}`,
    sql, filas: [...a.filas, ...b.filas], fuentes: fuentes.map((f) => f.id), grafico: null, verificacion: "comando",
  };
}

export async function listarFuentes(): Promise<Respuesta> {
  const sql = `select id, grupo, nombre, organismo, url, cobertura_desde, cobertura_hasta,
  to_char(ultima_actualizacion at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY HH24:MI') as actualizado,
  frecuencia, licencia
from datos.fuentes
order by grupo, id`;
  const { filas } = await ejecutarLectura(sql);
  const l = [`📚 <b>Fuentes de MDP Databot</b>`, ``];
  let grupo = "";
  for (const f of filas) {
    if (f.grupo !== grupo) { grupo = String(f.grupo); l.push(`<b>${esc(grupo)}</b>`); }
    l.push(
      `• <a href="${esc(String(f.url))}">${esc(String(f.nombre))}</a> — ${esc(String(f.organismo))}\n` +
        `  Cobertura: ${esc(f.cobertura_desde === f.cobertura_hasta ? String(f.cobertura_desde ?? "s/d") : `${f.cobertura_desde ?? "s/d"} a ${f.cobertura_hasta ?? "s/d"}`)} · ` +
        `Actualizado: ${esc(String(f.actualizado ?? "nunca"))} · ${esc(String(f.frecuencia ?? ""))}`,
    );
  }
  l.push(``, `Lo que no está en esta lista, el bot no lo sabe: no estima ni completa datos.`);
  return { html: l.join("\n"), sql, filas, fuentes: filas.map((f) => String(f.id)), grafico: null, verificacion: "comando" };
}

export const AYUDA = `🤖 <b>MDP Databot</b> — datos públicos de Mar del Plata con fuente.

Preguntá en castellano, por ejemplo:
• ¿Cuál fue la desocupación en Mar del Plata en el último trimestre?
• ¿Cómo evolucionó la pobreza en Mar del Plata desde 2020 comparada con el país?
• ¿Cuántas toneladas de langostino se desembarcaron en Mar del Plata en 2025?
• ¿Cuál fue el día más caluroso del último año en Mar del Plata?
• ¿Hay relación entre lo que se pesca y el desempleo en la ciudad desde 2018?

No hace falta usar comandos ni frases fijas: preguntá como le preguntarías a un colega, cruzá fuentes o pedí ideas («no sé qué buscar sobre el puerto»). El bot recuerda tus últimas preguntas, así que podés repreguntar («¿y en Bahía Blanca?», «¿y el año anterior?»), y te ofrece botones 💬 para seguir. Si el dato no está en la base, te lo dice.

<b>Comandos</b>
/desempleo — desocupación MdP vs. país (EPH-INDEC)
/pobreza — pobreza e indigencia (EPH-INDEC)
/pesca [especie] — desembarques en el puerto (Ministerio)
/clima — temperaturas recientes y normales (SMN)
/fuentes — qué datos hay, de cuándo y de dónde
/sql — la consulta SQL de tu última respuesta
/alertas — activar/desactivar avisos de datos nuevos
/nuevo — empezar una charla de cero (olvida el contexto)

<b>Cómo trabaja</b>: las cifras salen siempre de la base, nunca de la IA. Cada respuesta trae fuente, período y fecha de actualización, y el botón «Ver SQL» muestra la consulta exacta. Si un dato no está, el bot lo dice: no estima.`;

export async function alternarAlertas(telegramUserId: number): Promise<string> {
  const r = await db()`
    update bot.usuarios set alertas = not alertas where telegram_user_id = ${telegramUserId} returning alertas`;
  return r[0]?.alertas
    ? "🔔 Alertas <b>activadas</b>: te aviso cuando entre un dato nuevo (EPH, pobreza, desembarques)."
    : "🔕 Alertas <b>desactivadas</b>. Volvé a activarlas con /alertas.";
}
