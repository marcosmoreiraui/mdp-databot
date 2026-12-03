// Parsers de las planillas de INDEC (EPH): tasas trimestrales y pobreza semestral.
// Funciones puras: reciben los bytes del .xls y devuelven filas listas para guardar.
import * as XLSX from "npm:@e965/xlsx@0.20.3";
import { areaCanonica } from "../areas.ts";
import { numeroCelda, redondear } from "../util.ts";

export const INDEC_FTP = "https://www.indec.gob.ar/ftp/cuadros/sociedad";

type Celda = string | number | null;
type Grilla = Celda[][];

function hojas(bytes: Uint8Array): { nombre: string; filas: Grilla }[] {
  const wb = XLSX.read(bytes, { type: "array", cellFormula: false, cellHTML: false, cellStyles: false });
  return wb.SheetNames.map((n) => ({
    nombre: n,
    filas: XLSX.utils.sheet_to_json<Celda[]>(wb.Sheets[n], { header: 1, raw: true, defval: null }),
  }));
}

const texto = (c: Celda) => (c === null || c === undefined ? "" : String(c).trim());
const ORDINAL: Record<string, number> = { primer: 1, segundo: 2, tercer: 3, cuarto: 4 };

// ---------------------------------------------------------------------------
// Tasas del mercado de trabajo (cuadros_tasas_indicadores_eph_MM_AA.xls)
// ---------------------------------------------------------------------------
export interface FilaTasas {
  area: string; tipo_area: string; region: string | null;
  anio: number; trimestre: number; periodo: string;
  tasa_actividad: number | null; tasa_empleo: number | null; tasa_desocupacion: number | null;
  ocupados_demandantes: number | null; tasa_subocupacion: number | null;
  subocupacion_demandante: number | null; subocupacion_no_demandante: number | null;
  archivo_origen: string;
}

const COLUMNAS_TASAS: [string, keyof FilaTasas][] = [
  ["actividad", "tasa_actividad"],
  ["empleo", "tasa_empleo"],
  ["desocupacion", "tasa_desocupacion"],
  ["ocupadosdemandantesdeempleo", "ocupados_demandantes"],
  ["subocupacion", "tasa_subocupacion"],
  ["subocupaciondemandante", "subocupacion_demandante"],
  ["subocupacionnodemandante", "subocupacion_no_demandante"],
];

const k = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");

export function parsearTasas(bytes: Uint8Array, archivo: string): FilaTasas[] {
  const hoja = hojas(bytes).find(({ filas }) => {
    const t = k(texto(filas[0]?.[0] ?? null));
    return t.includes("principalesindicadorespor") && t.includes("areasgeograficas");
  });
  if (!hoja) throw new Error(`${archivo}: no encontré el cuadro "Principales indicadores por áreas geográficas"`);
  const titulo = texto(hoja.filas[0][0]);
  const m = titulo.match(/(Primer|Segundo|Tercer|Cuarto)\s+trimestre\s+de\s+(\d{4})/i);
  if (!m) throw new Error(`${archivo}: no pude leer el trimestre del título "${titulo}"`);
  const trimestre = ORDINAL[m[1].toLowerCase()];
  const anio = Number(m[2]);

  const iHeader = hoja.filas.findIndex((f) => k(texto(f[1] ?? null)) === "actividad");
  if (iHeader < 0) throw new Error(`${archivo}: no encontré la fila de encabezados`);
  const columnas = new Map<keyof FilaTasas, number>();
  hoja.filas[iHeader].forEach((c, j) => {
    const col = COLUMNAS_TASAS.find(([nombre]) => nombre === k(texto(c)));
    if (col && !columnas.has(col[1])) columnas.set(col[1], j);
  });
  for (const req of ["tasa_actividad", "tasa_empleo", "tasa_desocupacion"] as const) {
    if (!columnas.has(req)) throw new Error(`${archivo}: falta la columna ${req}`);
  }

  const filas: FilaTasas[] = [];
  for (const f of hoja.filas.slice(iHeader + 1)) {
    const area = areaCanonica(texto(f[0] ?? null));
    if (!area) continue;
    const fila: FilaTasas = {
      area: area.nombre, tipo_area: area.tipo, region: area.region,
      anio, trimestre, periodo: `${trimestre}T${anio}`,
      tasa_actividad: null, tasa_empleo: null, tasa_desocupacion: null, ocupados_demandantes: null,
      tasa_subocupacion: null, subocupacion_demandante: null, subocupacion_no_demandante: null,
      archivo_origen: archivo,
    };
    for (const [campo, j] of columnas) {
      (fila as unknown as Record<string, unknown>)[campo] = redondear(numeroCelda(f[j] ?? null), 1);
    }
    // Áreas sin dato en el trimestre (ej. Gran Resistencia 3T2019) se omiten.
    if (fila.tasa_actividad === null && fila.tasa_desocupacion === null) continue;
    filas.push(fila);
  }
  if (!filas.some((f) => f.area === "Mar del Plata")) throw new Error(`${archivo}: no aparece Mar del Plata`);
  return filas;
}

/** Candidatos de archivo de tasas, del más nuevo al más viejo, a partir de una fecha. */
export function candidatosTasas(hoy: Date, cuantos = 3): string[] {
  const out: string[] = [];
  let y = hoy.getUTCFullYear();
  let mes = hoy.getUTCMonth() + 1;
  let m = [12, 9, 6, 3].find((x) => x <= mes) ?? 12;
  if (m === 12 && mes < 3) y -= 1;
  while (out.length < cuantos) {
    out.push(`cuadros_tasas_indicadores_eph_${String(m).padStart(2, "0")}_${String(y % 100).padStart(2, "0")}.xls`);
    m -= 3;
    if (m <= 0) { m = 12; y -= 1; }
  }
  return out;
}

/** Todos los archivos de tasas desde el primero disponible (1T2018 = junio 2018). */
export function historicoTasas(hasta: Date): string[] {
  const out: string[] = [];
  for (let y = 2018; y <= hasta.getUTCFullYear(); y++) {
    for (const m of [3, 6, 9, 12]) {
      if (y === 2018 && m < 6) continue;
      if (new Date(Date.UTC(y, m - 1, 1)) > hasta) continue;
      out.push(`cuadros_tasas_indicadores_eph_${String(m).padStart(2, "0")}_${String(y % 100).padStart(2, "0")}.xls`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pobreza e indigencia (cuadros_informe_pobreza_MM_AA.xls): trae la serie
// completa por aglomerado desde el 2do semestre de 2016 en los cuadros 4.3 y 4.4.
// ---------------------------------------------------------------------------
export interface FilaPobreza {
  area: string; tipo_area: string; region: string | null;
  anio: number; semestre: number; periodo: string;
  pobreza_hogares: number | null; pobreza_personas: number | null;
  indigencia_hogares: number | null; indigencia_personas: number | null;
  archivo_origen: string;
}

function serieSemestral(filas: Grilla, archivo: string) {
  const iSem = filas.findIndex((f) => f.some((c) => /\d\D{0,3}semestre\D*\d{4}/i.test(texto(c))));
  if (iSem < 0) throw new Error(`${archivo}: no encontré los encabezados de semestres`);
  const iTipo = filas.findIndex((f, i) => i > iSem && f.some((c) => texto(c) === "Hogares"));
  const periodos: { anio: number; semestre: number; colH: number; colP: number }[] = [];
  filas[iSem].forEach((c, j) => {
    const m = texto(c).match(/(\d)\D{0,3}semestre\D*(\d{4})/i);
    if (!m) return;
    let colH = -1, colP = -1;
    for (let x = j; x < j + 6 && x < filas[iTipo].length; x++) {
      const t = texto(filas[iTipo][x]);
      if (t === "Hogares" && colH < 0) colH = x;
      if (t === "Personas" && colP < 0) colP = x;
    }
    if (colH < 0 || colP < 0) throw new Error(`${archivo}: columnas incompletas para "${texto(c)}"`);
    periodos.push({ semestre: Number(m[1]), anio: Number(m[2]), colH, colP });
  });
  const valores = new Map<string, { area: ReturnType<typeof areaCanonica>; h: number | null; p: number | null; anio: number; semestre: number }>();
  for (const f of filas.slice(iTipo + 1)) {
    const area = areaCanonica(texto(f[0] ?? null));
    if (!area) continue;
    for (const per of periodos) {
      valores.set(`${area.nombre}|${per.anio}|${per.semestre}`, {
        area, anio: per.anio, semestre: per.semestre,
        h: redondear(numeroCelda(f[per.colH] ?? null), 1),
        p: redondear(numeroCelda(f[per.colP] ?? null), 1),
      });
    }
  }
  return valores;
}

export function parsearPobreza(bytes: Uint8Array, archivo: string): FilaPobreza[] {
  const hs = hojas(bytes);
  const buscar = (re: RegExp) => {
    const h = hs.find(({ filas }) => re.test(k(texto(filas[0]?.[0] ?? null))));
    if (!h) throw new Error(`${archivo}: no encontré el cuadro ${re}`);
    return h.filas;
  };
  const pob = serieSemestral(buscar(/^cuadropobrezaenhogaresypersonas/), archivo);
  const ind = serieSemestral(buscar(/^cuadroindigenciaenhogaresypersonas/), archivo);
  const out: FilaPobreza[] = [];
  for (const [clave, p] of pob) {
    const i = ind.get(clave);
    if (p.h === null && p.p === null && (!i || (i.h === null && i.p === null))) continue;
    out.push({
      area: p.area!.nombre, tipo_area: p.area!.tipo, region: p.area!.region,
      anio: p.anio, semestre: p.semestre, periodo: `${p.semestre}S${p.anio}`,
      pobreza_hogares: p.h, pobreza_personas: p.p,
      indigencia_hogares: i?.h ?? null, indigencia_personas: i?.p ?? null,
      archivo_origen: archivo,
    });
  }
  if (!out.some((f) => f.area === "Mar del Plata")) throw new Error(`${archivo}: no aparece Mar del Plata`);
  return out;
}

/** Candidatos del informe de pobreza (se publica en marzo y septiembre). */
export function candidatosPobreza(hoy: Date, cuantos = 3): string[] {
  const out: string[] = [];
  let y = hoy.getUTCFullYear();
  const mes = hoy.getUTCMonth() + 1;
  let m = mes >= 9 ? 9 : mes >= 3 ? 3 : 9;
  if (mes < 3) y -= 1;
  while (out.length < cuantos) {
    out.push(`cuadros_informe_pobreza_${String(m).padStart(2, "0")}_${String(y % 100).padStart(2, "0")}.xls`);
    if (m === 9) m = 3; else { m = 9; y -= 1; }
  }
  return out;
}
