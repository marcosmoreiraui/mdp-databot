// Edge Function "cargar-datos": descarga, valida y guarda los datos de cada fuente.
// Es idempotente: todas las escrituras son upsert por clave primaria, así que
// se puede volver a correr cuantas veces haga falta sin duplicar filas.
//
// La invocan pg_cron (actualización automática) o un administrador, siempre con
// el header x-cargas-token (secreto guardado en Vault). Cuerpo JSON:
//   { "fuente": "eph_tasas", "modo": "actualizar" }
//   { "fuente": "eph_tasas", "archivo": "cuadros_tasas_indicadores_eph_09_26.xls" }
//   { "fuente": "eph_pobreza", "modo": "actualizar" }
//   { "fuente": "pesca", "anio": 2025 }               (sin anio: año actual y anterior)
//   { "fuente": "pesca_csv", "archivo": "captura-puerto-flota-2010-2018.csv", "anio": 2012 }
//   { "fuente": "clima_diario", "mes": "2026-03" }    (sin mes: últimos 15 días)
//   { "fuente": "clima_horario", "fecha": "20261202" } (sin fecha: ayer y anteayer)
//   { "fuente": "clima_normales" }
import { db, secreto, upsert } from "../_shared/db.ts";
import { actualizarFuente, alertarDatoNuevo, iniciarCarga, terminarCarga } from "../_shared/registro.ts";
import { descargar, MESES } from "../_shared/util.ts";
import { candidatosPobreza, candidatosTasas, INDEC_FTP, parsearPobreza, parsearTasas } from "../_shared/fuentes/eph.ts";
import {
  decodificarHTML, MAGYP_CSV, MAGYP_TABLAS, parsearCSVDetalle, parsearEspeciePuerto, parsearPuertoMes,
  PRIMER_ANIO_ESPECIE_PUERTO, PRIMER_ANIO_PUERTO_MES,
} from "../_shared/fuentes/pesca.ts";
import {
  ESTACION_MDP, parsearHorario, parsearNormales, parsearRegistro365, primerArchivoZip, SMN, textoSMN,
} from "../_shared/fuentes/clima.ts";

interface Pedido {
  fuente: string;
  modo?: "actualizar" | "historico";
  archivo?: string;
  anio?: number;
  mes?: string;
  fecha?: string;
}

const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo, null, 1), { status, headers: { "Content-Type": "application/json" } });

function igualesSeguro(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const esXLS = (b: Uint8Array) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

/** Hoy en Argentina (UTC-3, sin horario de verano). */
const hoyAR = () => new Date(Date.now() - 3 * 3600_000);

// ---------------------------------------------------------------------------
// EPH
// ---------------------------------------------------------------------------
async function bajarXLS(archivo: string): Promise<Uint8Array | null> {
  const r = await descargar(`${INDEC_FTP}/${archivo}`);
  if (!r.ok) return null;
  const b = new Uint8Array(await r.arrayBuffer());
  return esXLS(b) ? b : null; // INDEC responde 200 con HTML cuando no existe
}

async function periodoMaxTasas(): Promise<string | null> {
  const r = await db()`select periodo from datos.eph_tasas order by anio desc, trimestre desc limit 1`;
  return r[0]?.periodo ?? null;
}

async function cargarTasas(p: Pedido) {
  const candidatos = p.archivo ? [p.archivo] : candidatosTasas(hoyAR());
  for (const archivo of candidatos) {
    const bytes = await bajarXLS(archivo);
    if (!bytes) continue;
    const id = await iniciarCarga("indec_eph_tasas", archivo);
    try {
      const filas = parsearTasas(bytes, archivo);
      const n = await upsert("datos.eph_tasas", filas, ["area", "anio", "trimestre"]);
      const cob = await db()`
        select (array_agg(periodo order by anio, trimestre))[1] as desde,
               (array_agg(periodo order by anio desc, trimestre desc))[1] as hasta
        from datos.eph_tasas where area = 'Mar del Plata'`;
      const { nuevo } = await actualizarFuente("indec_eph_tasas", cob[0].desde, cob[0].hasta);
      let alertas = 0;
      if (nuevo && p.modo === "actualizar") {
        const d = await db()`
          select area, tasa_desocupacion, tasa_actividad, tasa_empleo from datos.eph_tasas
          where periodo = ${cob[0].hasta} and area in ('Mar del Plata', 'Total 31 aglomerados urbanos')`;
        const mdp = d.find((x) => x.area === "Mar del Plata");
        const tot = d.find((x) => x.area !== "Mar del Plata");
        alertas = await alertarDatoNuevo(
          `INDEC publicó la EPH del ${cob[0].hasta}. Mar del Plata: desocupación ${fmt(mdp?.tasa_desocupacion)}%, ` +
            `actividad ${fmt(mdp?.tasa_actividad)}%, empleo ${fmt(mdp?.tasa_empleo)}%. ` +
            `Total 31 aglomerados: desocupación ${fmt(tot?.tasa_desocupacion)}%. Fuente: INDEC, EPH.`,
        );
      }
      await terminarCarga(id, "ok", n, { periodo: filas[0].periodo, alertas }, nuevo ? cob[0].hasta : null);
      return { archivo, periodo: filas[0].periodo, filas: n, nuevo, alertas };
    } catch (e) {
      await terminarCarga(id, "error", null, { error: String(e) });
      throw e;
    }
  }
  return { mensaje: "No hay archivos disponibles entre los candidatos", candidatos };
}

async function cargarPobreza(p: Pedido) {
  const candidatos = p.archivo ? [p.archivo] : candidatosPobreza(hoyAR());
  for (const archivo of candidatos) {
    const bytes = await bajarXLS(archivo);
    if (!bytes) continue;
    const id = await iniciarCarga("indec_eph_pobreza", archivo);
    try {
      const filas = parsearPobreza(bytes, archivo);
      const n = await upsert("datos.eph_pobreza", filas, ["area", "anio", "semestre"]);
      const cob = await db()`
        select (array_agg(periodo order by anio, semestre))[1] as desde,
               (array_agg(periodo order by anio desc, semestre desc))[1] as hasta
        from datos.eph_pobreza where area = 'Mar del Plata'`;
      const { nuevo } = await actualizarFuente("indec_eph_pobreza", cob[0].desde, cob[0].hasta);
      let alertas = 0;
      if (nuevo && p.modo === "actualizar") {
        const d = await db()`
          select area, pobreza_personas, indigencia_personas from datos.eph_pobreza
          where periodo = ${cob[0].hasta} and area in ('Mar del Plata', 'Total 31 aglomerados urbanos')`;
        const mdp = d.find((x) => x.area === "Mar del Plata");
        const tot = d.find((x) => x.area !== "Mar del Plata");
        alertas = await alertarDatoNuevo(
          `INDEC publicó pobreza e indigencia del ${cob[0].hasta}. Mar del Plata: pobreza ${fmt(mdp?.pobreza_personas)}% ` +
            `de las personas, indigencia ${fmt(mdp?.indigencia_personas)}%. Total 31 aglomerados: pobreza ` +
            `${fmt(tot?.pobreza_personas)}%. Fuente: INDEC, EPH.`,
        );
      }
      await terminarCarga(id, "ok", n, { alertas }, nuevo ? cob[0].hasta : null);
      return { archivo, filas: n, cobertura: cob[0], nuevo, alertas };
    } catch (e) {
      await terminarCarga(id, "error", null, { error: String(e) });
      throw e;
    }
  }
  return { mensaje: "No hay archivos disponibles entre los candidatos", candidatos };
}

const fmt = (v: unknown) => (v === null || v === undefined ? "s/d" : String(v).replace(".", ","));

// ---------------------------------------------------------------------------
// Pesca
// ---------------------------------------------------------------------------
async function bajarTabla(tabla: string): Promise<string> {
  const r = await descargar(MAGYP_TABLAS + tabla);
  if (!r.ok) throw new Error(`${tabla}: HTTP ${r.status}`);
  return decodificarHTML(new Uint8Array(await r.arrayBuffer()));
}

async function cargarPesca(p: Pedido) {
  const actual = hoyAR().getUTCFullYear();
  const anios = p.anio ? [p.anio] : [actual - 1, actual];
  const resultado: Record<string, unknown>[] = [];
  const antes = await db()`select max(periodo_hasta)::text as h from datos.pesca_especie_puerto_anual`;
  for (const anio of anios) {
    const id = await iniciarCarga("magyp_desembarques", `especie_puerto_${anio} + puerto_mes_${anio}`);
    try {
      let n1 = 0, n2 = 0;
      if (anio >= PRIMER_ANIO_ESPECIE_PUERTO) {
        n1 = await upsert(
          "datos.pesca_especie_puerto_anual",
          parsearEspeciePuerto(await bajarTabla(`especie_puerto_${anio}`), anio),
          ["anio", "puerto", "categoria", "especie"],
        );
      }
      if (anio >= PRIMER_ANIO_PUERTO_MES) {
        n2 = await upsert(
          "datos.pesca_puerto_mensual",
          parsearPuertoMes(await bajarTabla(`puerto_mes_${anio}`), anio),
          ["anio", "mes", "puerto"],
        );
      }
      await terminarCarga(id, "ok", n1 + n2, { anio, especie_puerto: n1, puerto_mes: n2 });
      resultado.push({ anio, especie_puerto: n1, puerto_mes: n2 });
    } catch (e) {
      await terminarCarga(id, "error", null, { anio, error: String(e) });
      throw e;
    }
  }
  const cob = await db()`
    select min(anio)::text as desde, max(periodo_hasta)::text as hasta from datos.pesca_especie_puerto_anual`;
  const { nuevo } = await actualizarFuente("magyp_desembarques", cob[0].desde, cob[0].hasta);
  let alertas = 0;
  // Alerta solo cuando cambia de mes la fecha de corte (no por cada revisión semanal).
  if (nuevo && p.modo === "actualizar" && antes[0].h?.slice(0, 7) !== cob[0].hasta?.slice(0, 7)) {
    const d = await db()`
      select anio, mes, toneladas from datos.pesca_puerto_mensual
      where puerto = 'Mar del Plata' order by anio desc, mes desc limit 1`;
    if (d[0]) {
      alertas = await alertarDatoNuevo(
        `Nuevos desembarques del Ministerio (cifras al ${cob[0].hasta}). Puerto de Mar del Plata, ` +
          `${MESES[d[0].mes - 1]} ${d[0].anio}: ${Number(d[0].toneladas).toLocaleString("es-AR")} t ` +
          `(dato parcial, sujeto a revisión).`,
      );
    }
  }
  return { anios: resultado, cobertura: cob[0], nuevo, alertas };
}

async function cargarPescaCSV(p: Pedido) {
  const archivo = p.archivo as keyof typeof MAGYP_CSV;
  if (!archivo || !MAGYP_CSV[archivo]) throw new Error(`archivo debe ser uno de: ${Object.keys(MAGYP_CSV).join(", ")}`);
  const id = await iniciarCarga("magyp_desembarques_csv", archivo + (p.anio ? ` (${p.anio})` : ""));
  try {
    const r = await descargar(MAGYP_CSV[archivo]);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    let filas = parsearCSVDetalle(new Uint8Array(await r.arrayBuffer()), archivo);
    if (p.anio) filas = filas.filter((f) => f.anio === p.anio);
    const n = await upsert("datos.pesca_detalle_2010_2019", filas,
      ["anio", "mes", "puerto", "flota", "categoria", "especie", "especie_agrupada"]);
    const cob = await db()`
      select min(anio)::text as desde, max(anio)::text as hasta from datos.pesca_detalle_2010_2019`;
    await actualizarFuente("magyp_desembarques_csv", cob[0].desde, cob[0].hasta);
    await terminarCarga(id, "ok", n, { anio: p.anio ?? null });
    return { archivo, anio: p.anio ?? null, filas: n };
  } catch (e) {
    await terminarCarga(id, "error", null, { error: String(e) });
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Clima
// ---------------------------------------------------------------------------
async function cargarClimaDiario(p: Pedido) {
  const id = await iniciarCarga("smn_temperaturas", "registro_temperatura365d_smn.txt");
  try {
    const r = await descargar(`${SMN}/zipopendata.php?dato=regtemp`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const zip = primerArchivoZip(new Uint8Array(await r.arrayBuffer()));
    let filas = parsearRegistro365(textoSMN(zip.contenido), zip.nombre);
    if (p.mes) {
      filas = filas.filter((f) => f.fecha.startsWith(p.mes!));
    } else {
      const desde = new Date(hoyAR().getTime() - 15 * 86400_000).toISOString().slice(0, 10);
      filas = filas.filter((f) => f.fecha >= desde);
    }
    const n = await upsert("datos.clima_diario", filas, ["estacion", "fecha"]);
    const cob = await db()`
      select min(fecha)::text as desde, max(fecha)::text as hasta from datos.clima_diario where estacion = ${ESTACION_MDP}`;
    await actualizarFuente("smn_temperaturas", cob[0].desde, cob[0].hasta);
    await terminarCarga(id, "ok", n, { mes: p.mes ?? "ultimos_15_dias" });
    return { filas: n, cobertura: cob[0] };
  } catch (e) {
    await terminarCarga(id, "error", null, { error: String(e) });
    throw e;
  }
}

async function cargarClimaHorario(p: Pedido) {
  const fechas: string[] = [];
  if (p.fecha) fechas.push(p.fecha);
  else {
    for (const d of [1, 2]) fechas.push(new Date(hoyAR().getTime() - d * 86400_000).toISOString().slice(0, 10).replace(/-/g, ""));
  }
  const res = [];
  for (const f of fechas) {
    const archivo = `datohorario${f}.txt`;
    const id = await iniciarCarga("smn_horario", archivo);
    try {
      const r = await descargar(`${SMN}/descarga_opendata.php?file=observaciones/${archivo}`);
      const texto = textoSMN(new Uint8Array(await r.arrayBuffer()));
      if (!r.ok || /El archivo no existe/.test(texto.slice(0, 200))) {
        await terminarCarga(id, "sin_cambios", 0, { motivo: "archivo inexistente" });
        res.push({ archivo, filas: 0, motivo: "no existe" });
        continue;
      }
      const filas = parsearHorario(texto, archivo);
      const n = await upsert("datos.clima_horario", filas, ["estacion", "fecha", "hora"]);
      await terminarCarga(id, "ok", n);
      res.push({ archivo, filas: n });
    } catch (e) {
      await terminarCarga(id, "error", null, { error: String(e) });
      throw e;
    }
  }
  const cob = await db()`select min(fecha)::text as desde, max(fecha)::text as hasta from datos.clima_horario`;
  await actualizarFuente("smn_horario", cob[0].desde, cob[0].hasta);
  return { archivos: res, cobertura: cob[0] };
}

async function cargarNormales() {
  const archivo = "observaciones/estadisticas.txt";
  const id = await iniciarCarga("smn_normales", archivo);
  try {
    const r = await descargar(`${SMN}/descarga_opendata.php?file=${archivo}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const filas = parsearNormales(textoSMN(new Uint8Array(await r.arrayBuffer())), "estadisticas.txt");
    const n = await upsert("datos.clima_normales", filas, ["estacion", "periodo", "variable", "mes"]);
    await actualizarFuente("smn_normales", filas[0].periodo, filas[0].periodo);
    await terminarCarga(id, "ok", n);
    return { filas: n, periodo: filas[0].periodo };
  } catch (e) {
    await terminarCarga(id, "error", null, { error: String(e) });
    throw e;
  }
}

const CARGADORES: Record<string, (p: Pedido) => Promise<unknown>> = {
  eph_tasas: cargarTasas,
  eph_pobreza: cargarPobreza,
  pesca: cargarPesca,
  pesca_csv: cargarPescaCSV,
  clima_diario: cargarClimaDiario,
  clima_horario: cargarClimaHorario,
  clima_normales: cargarNormales,
};

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Usar POST" }, 405);
  const token = req.headers.get("x-cargas-token") ?? "";
  const esperado = await secreto("cargas_token");
  if (!esperado || !igualesSeguro(token, esperado)) return json({ error: "No autorizado" }, 401);

  let p: Pedido;
  try {
    p = await req.json();
  } catch {
    return json({ error: "Cuerpo JSON inválido" }, 400);
  }
  const cargador = CARGADORES[p.fuente];
  if (!cargador) return json({ error: `Fuente desconocida. Opciones: ${Object.keys(CARGADORES).join(", ")}` }, 400);
  const t0 = Date.now();
  try {
    const r = await cargador(p);
    return json({ ok: true, fuente: p.fuente, ms: Date.now() - t0, resultado: r });
  } catch (e) {
    console.error(p.fuente, e);
    return json({ ok: false, fuente: p.fuente, error: String(e) }, 500);
  }
});
