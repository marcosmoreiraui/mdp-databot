// Parsers de desembarques pesqueros (Secretaría de Agricultura, Ganadería y Pesca).
//  * Tablas oficiales vigentes (HTML): especie×puerto anual y puerto×mes, 2014 en adelante.
//  * CSV histórico del catálogo de datos abiertos: detalle mensual 2010-2019.
import { parse as parseCSV } from "jsr:@std/csv@1/parse";
import { clave, fechaDMY, numeroAR } from "../util.ts";

export const MAGYP_TABLAS = "https://www.magyp.gob.ar/sitio/areas/pesca_maritima/desembarques/lectura.php?imp=1&tabla=";
export const MAGYP_CSV = {
  "captura-puerto-flota-2010-2018.csv":
    "https://datos.magyp.gob.ar/dataset/e2f12522-4dea-495e-877a-b6d2737ae6bf/resource/1996a5ec-7075-4062-9a79-05868fc2a2e2/download/captura-puerto-flota-2010-2018.csv",
  "captura-puerto-flota-2019.csv":
    "https://datos.magyp.gob.ar/dataset/e2f12522-4dea-495e-877a-b6d2737ae6bf/resource/77a15b4a-71e1-4b81-9732-ae0b6863c8cc/download/captura-puerto-flota-2019.csv",
};
export const PRIMER_ANIO_ESPECIE_PUERTO = 2014;
export const PRIMER_ANIO_PUERTO_MES = 2015;

// Nombres de puerto unificados (las tablas usan "Pto. Madryn", "PUERTO MADRYN", etc.).
const PUERTOS: Record<string, string> = {
  mardelplata: "Mar del Plata",
  ingwhite: "Ingeniero White", ingenierowhite: "Ingeniero White",
  bahiablanca: "Bahía Blanca",
  necochea: "Necochea/Quequén", necocheaquequen: "Necochea/Quequén", quequen: "Necochea/Quequén",
  comodororivadavia: "Comodoro Rivadavia",
  ptomadryn: "Puerto Madryn", puertomadryn: "Puerto Madryn",
  rawson: "Rawson",
  sanantonioeste: "San Antonio Este",
  sanantoniooeste: "San Antonio Oeste",
  ptodeseado: "Puerto Deseado", puertodeseado: "Puerto Deseado",
  caletapaula: "Caleta Olivia/Paula", caletaolivia: "Caleta Olivia/Paula", caletaoliviapaula: "Caleta Olivia/Paula",
  ushuaia: "Ushuaia",
  otrospuertos: "Otros puertos",
  otrospuertosbuenosaires: "Otros puertos Buenos Aires",
  grallavalle: "General Lavalle", generallavalle: "General Lavalle",
  riosalado: "Río Salado",
  rosales: "Rosales",
  sanclementedeltuyu: "San Clemente del Tuyú", sanclementedeltuy: "San Clemente del Tuyú",
  caletacordova: "Caleta Córdova",
  camarones: "Camarones",
  puertodebuenosaires: "Puerto de Buenos Aires",
  sanjulian: "San Julián",
  puntaquilla: "Punta Quilla",
  puntacolorada: "Punta Colorada",
  almanza: "Almanza",
};

export function puertoCanonico(nombre: string): string {
  const k = clave(nombre);
  if (PUERTOS[k]) return PUERTOS[k];
  const t = nombre.trim().toLowerCase().replace(/\s+/g, " ");
  return t.replace(/(^|[\s/.-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
}

const CATEGORIAS: Record<string, string> = { peces: "Peces", crustaceos: "Crustáceos", moluscos: "Moluscos" };

/** Las páginas declaran UTF-8 pero algunas vienen en Latin-1. */
export function decodificarHTML(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("latin1").decode(bytes);
  }
}

/** Extrae las filas de celdas de texto de una tabla HTML del Ministerio. */
export function filasHTML(html: string): string[][] {
  const limpio = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "");
  const filas: string[][] = [];
  for (const tr of limpio.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const celdas = (tr.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) ?? []).map((c) =>
      c.replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
        .replace(/&aacute;/g, "á").replace(/&eacute;/g, "é").replace(/&iacute;/g, "í")
        .replace(/&oacute;/g, "ó").replace(/&uacute;/g, "ú").replace(/&ntilde;/g, "ñ")
        .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
        .replace(/\s+/g, " ").trim()
    );
    filas.push(celdas);
  }
  return filas;
}

function metadatosPeriodo(filas: string[][], anio: number) {
  const texto = filas.slice(0, 6).map((f) => f.join(" ")).join(" | ");
  const m = texto.match(/Periodo:\s*(\d{1,2}\/\d{1,2}\/\d{4})\s*-\s*(\d{1,2}\/\d{1,2}\/\d{4})/i);
  if (!m) throw new Error(`Tabla ${anio}: no encontré "Periodo: dd/mm/aaaa - dd/mm/aaaa"`);
  const desde = fechaDMY(m[1])!;
  const hasta = fechaDMY(m[2])!;
  if (!desde.startsWith(String(anio))) throw new Error(`Tabla ${anio}: el período (${m[1]}) no corresponde al año pedido`);
  const act = texto.match(/actualizadas al\s*(\d{1,2}\/\d{1,2}\/\d{4})/i);
  return { desde, hasta, cifras_al: act ? fechaDMY(act[1]) : null, anio_completo: hasta.endsWith("-12-31") };
}

export interface FilaEspeciePuerto {
  anio: number; puerto: string; categoria: string; especie: string; toneladas: number;
  periodo_desde: string; periodo_hasta: string; cifras_al: string | null; anio_completo: boolean;
  archivo_origen: string;
}

export function parsearEspeciePuerto(html: string, anio: number): FilaEspeciePuerto[] {
  const archivo = `especie_puerto_${anio}`;
  const filas = filasHTML(html);
  const per = metadatosPeriodo(filas, anio);
  let categoria: string | null = null;
  let puertos: (string | null)[] = [];
  const acum = new Map<string, FilaEspeciePuerto>();
  for (const f of filas) {
    if (!f.length || !f[0]) continue;
    const k = clave(f[0]);
    if (CATEGORIAS[k]) {
      categoria = CATEGORIAS[k];
      if (f.length > 2) {
        puertos = f.map((p, j) => (j === 0 || clave(p) === "total" || !p ? null : puertoCanonico(p)));
      }
      continue;
    }
    if (!categoria || !puertos.length || k === "subtotal" || k === "total" || k === "especie") continue;
    for (let j = 1; j < f.length && j < puertos.length; j++) {
      const puerto = puertos[j];
      const t = numeroAR(f[j]);
      if (!puerto || t === null) continue;
      const id = `${puerto}|${categoria}|${f[0]}`;
      const prev = acum.get(id);
      if (prev) prev.toneladas = Math.round((prev.toneladas + t) * 10) / 10;
      else {
        acum.set(id, {
          anio, puerto, categoria, especie: f[0], toneladas: t,
          periodo_desde: per.desde, periodo_hasta: per.hasta, cifras_al: per.cifras_al,
          anio_completo: per.anio_completo, archivo_origen: archivo,
        });
      }
    }
  }
  const out = [...acum.values()];
  if (!out.some((x) => x.puerto === "Mar del Plata")) throw new Error(`${archivo}: no aparece Mar del Plata`);
  return out;
}

export interface FilaPuertoMes {
  anio: number; mes: number; puerto: string; provincia: string | null; toneladas: number; archivo_origen: string;
}

const MES_COL: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8,
  septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};
const PROVINCIAS = new Set(["buenosaires", "rionegro", "chubut", "santacruz", "tierradelfuego"]);

export function parsearPuertoMes(html: string, anio: number): FilaPuertoMes[] {
  const archivo = `puerto_mes_${anio}`;
  const filas = filasHTML(html);
  metadatosPeriodo(filas, anio);
  const iHeader = filas.findIndex((f) => clave(f[0] ?? "") === "puerto" && f.some((c) => clave(c) === "enero"));
  if (iHeader < 0) throw new Error(`${archivo}: no encontré el encabezado de meses`);
  const meses = filas[iHeader].map((c) => MES_COL[clave(c)] ?? null);
  let provincia: string | null = null;
  const acum = new Map<string, FilaPuertoMes>();
  for (const f of filas.slice(iHeader + 1)) {
    if (!f.length || !f[0]) continue;
    const k = clave(f[0]);
    if (PROVINCIAS.has(k) && f.filter(Boolean).length === 1) { provincia = f[0]; continue; }
    if (k === "subtotal" || k === "total" || f.length < 3) continue;
    const puerto = puertoCanonico(f[0]);
    for (let j = 1; j < f.length; j++) {
      const mes = meses[j];
      const t = numeroAR(f[j]);
      if (!mes || t === null) continue;
      const id = `${puerto}|${mes}`;
      const prev = acum.get(id);
      if (prev) prev.toneladas = Math.round((prev.toneladas + t) * 10) / 10;
      else acum.set(id, { anio, mes, puerto, provincia, toneladas: t, archivo_origen: archivo });
    }
  }
  const out = [...acum.values()];
  if (!out.some((x) => x.puerto === "Mar del Plata")) throw new Error(`${archivo}: no aparece Mar del Plata`);
  return out;
}

export interface FilaDetalle {
  anio: number; mes: number; puerto: string; provincia: string | null; flota: string; categoria: string;
  especie: string; especie_agrupada: string; toneladas: number; archivo_origen: string;
}

/** CSV latin-1 del catálogo: captura en KILOS; se pasa a toneladas. */
export function parsearCSVDetalle(bytes: Uint8Array, archivo: string): FilaDetalle[] {
  const texto = new TextDecoder("latin1").decode(bytes);
  const filas = parseCSV(texto) as string[][];
  const cab = filas[0].map((c) => c.trim());
  const idx = (n: string) => {
    const i = cab.indexOf(n);
    if (i < 0) throw new Error(`${archivo}: falta la columna ${n}`);
    return i;
  };
  const iF = idx("fecha"), iFl = idx("flota"), iP = idx("puerto"), iPr = idx("provincia"),
    iC = idx("categoria"), iE = idx("especie"), iEA = idx("especie_agrupada"), iK = idx("captura");
  const acum = new Map<string, FilaDetalle>();
  for (const c of filas.slice(1)) {
    if (c.length < cab.length) continue;
    const [y, m] = c[iF].split("-").map(Number);
    const kg = Number(c[iK]);
    if (!y || !m || !Number.isFinite(kg)) continue;
    const fila: FilaDetalle = {
      anio: y, mes: m, puerto: puertoCanonico(c[iP]), provincia: c[iPr] || null, flota: c[iFl].trim(),
      categoria: c[iC].trim(), especie: c[iE].trim(), especie_agrupada: c[iEA].trim(),
      toneladas: kg / 1000, archivo_origen: archivo,
    };
    const id = [fila.anio, fila.mes, fila.puerto, fila.flota, fila.categoria, fila.especie, fila.especie_agrupada].join("|");
    const prev = acum.get(id);
    if (prev) prev.toneladas += fila.toneladas;
    else acum.set(id, fila);
  }
  return [...acum.values()].map((f) => ({ ...f, toneladas: Math.round(f.toneladas * 1000) / 1000 }));
}
