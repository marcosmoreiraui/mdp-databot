// Parsers de datos abiertos del Servicio Meteorológico Nacional (SMN).
// Los archivos son de ancho fijo y los faltantes vienen como espacios en blanco,
// por eso se corta por posición de columna y no por espacios.
import { unzipSync } from "npm:fflate@0.8.2";

export const SMN = "https://ssl.smn.gob.ar/dpd";
export const ESTACION_MDP = "MAR DEL PLATA AERO";

export function textoSMN(bytes: Uint8Array): string {
  return new TextDecoder("latin1").decode(bytes);
}

/** Descomprime el .zip de zipopendata.php y devuelve el primer archivo. */
export function primerArchivoZip(bytes: Uint8Array): { nombre: string; contenido: Uint8Array } {
  const archivos = unzipSync(bytes);
  const nombre = Object.keys(archivos)[0];
  if (!nombre) throw new Error("ZIP del SMN vacío");
  return { nombre, contenido: archivos[nombre] };
}

const num = (s: string | undefined) => {
  const t = (s ?? "").trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const fechaDDMMYYYY = (s: string) => {
  const t = s.trim();
  return /^\d{8}$/.test(t) ? `${t.slice(4, 8)}-${t.slice(2, 4)}-${t.slice(0, 2)}` : null;
};

/** Cortes de columna a partir de la línea de guiones "-------- ----- -----". */
function cortesPorGuiones(linea: string): [number, number][] {
  const out: [number, number][] = [];
  const re = /-+/g;
  let m;
  while ((m = re.exec(linea))) out.push([m.index, m.index + m[0].length]);
  return out;
}

export interface FilaDiaria { estacion: string; fecha: string; temp_max: number | null; temp_min: number | null; archivo_origen: string }

/** registro_temperatura365d_smn.txt: FECHA TMAX TMIN NOMBRE (últimos 365 días, todas las estaciones). */
export function parsearRegistro365(texto: string, archivo: string): FilaDiaria[] {
  const lineas = texto.split(/\r?\n/);
  const iG = lineas.findIndex((l) => /^\s*-{6,}\s+-{3,}/.test(l));
  if (iG < 0) throw new Error(`${archivo}: no encontré la línea de guiones del encabezado`);
  const c = cortesPorGuiones(lineas[iG]);
  if (c.length < 4) throw new Error(`${archivo}: encabezado inesperado`);
  const out: FilaDiaria[] = [];
  for (const l of lineas.slice(iG + 1)) {
    if (!l.trim()) continue;
    const fecha = fechaDDMMYYYY(l.slice(c[0][0], c[0][1]));
    // Los números están alineados a la derecha y pueden invadir el separador.
    const tmax = num(l.slice(c[0][1], c[1][1]));
    const tmin = num(l.slice(c[1][1], c[2][1]));
    const estacion = l.slice(c[3][0]).trim().replace(/\s+/g, " ");
    if (!fecha || !estacion) continue;
    if (tmax === null && tmin === null) continue;
    out.push({ estacion, fecha, temp_max: tmax, temp_min: tmin, archivo_origen: archivo });
  }
  return out;
}

export interface FilaHoraria {
  estacion: string; fecha: string; hora: number; temperatura: number | null; humedad: number | null;
  presion: number | null; viento_dir: number | null; viento_vel: number | null; archivo_origen: string;
}

/** datohorarioAAAAMMDD.txt: FECHA HORA TEMP HUM PNM DD FF NOMBRE (todas las estaciones). */
export function parsearHorario(texto: string, archivo: string, estacion = ESTACION_MDP): FilaHoraria[] {
  const lineas = texto.split(/\r?\n/);
  const iH = lineas.findIndex((l) => /FECHA\s+HORA\s+TEMP/.test(l));
  if (iH < 0) throw new Error(`${archivo}: no encontré el encabezado`);
  const h = lineas[iH];
  const etiquetas = ["FECHA", "HORA", "TEMP", "HUM", "PNM", "DD", "FF", "NOMBRE"];
  const fin = etiquetas.map((e) => {
    const i = h.indexOf(e);
    if (i < 0) throw new Error(`${archivo}: falta la columna ${e}`);
    return i + e.length;
  });
  const iniNombre = h.indexOf("NOMBRE");
  // Los valores están alineados a la derecha, cerca del final de su etiqueta
  // (±2 caracteres). Cada número se asigna a la etiqueta más cercana; así un
  // faltante (en blanco) no corre los demás valores.
  const asignar = (l: string): (string | null)[] => {
    const campos: (string | null)[] = etiquetas.slice(0, 7).map(() => null);
    const re = /\S+/g;
    const zona = l.slice(0, iniNombre - 2);
    let m;
    while ((m = re.exec(zona))) {
      const finTok = m.index + m[0].length;
      let mejor = -1, dist = 99;
      for (let i = 0; i < 7; i++) {
        const d = Math.abs(finTok - fin[i]);
        if (d < dist) { dist = d; mejor = i; }
      }
      if (i0(mejor) && dist <= 3 && campos[mejor] === null) campos[mejor] = m[0];
      else return [];
    }
    return campos;
  };
  const i0 = (i: number) => i >= 0;
  const out: FilaHoraria[] = [];
  for (const l of lineas.slice(iH + 1)) {
    const nombre = l.slice(iniNombre - 2).trim().replace(/\s+/g, " ");
    if (nombre !== estacion) continue;
    const c = asignar(l);
    if (!c.length) throw new Error(`${archivo}: no pude ubicar las columnas de: ${l.trim()}`);
    const fecha = fechaDDMMYYYY(c[0] ?? "");
    const hora = num(c[1] ?? undefined);
    if (!fecha || hora === null) continue;
    out.push({
      estacion, fecha, hora,
      temperatura: num(c[2] ?? undefined), humedad: num(c[3] ?? undefined), presion: num(c[4] ?? undefined),
      viento_dir: num(c[5] ?? undefined), viento_vel: num(c[6] ?? undefined), archivo_origen: archivo,
    });
  }
  return out;
}

export interface FilaNormal {
  estacion: string; periodo: string; variable: string; unidad: string | null; mes: number;
  valor: number | null; archivo_origen: string;
}

const VARIABLES: [RegExp, string, string | null][] = [
  [/^Temperatura \(/i, "Temperatura", "°C"],
  [/^Temperatura m.xima/i, "Temperatura máxima", "°C"],
  [/^Temperatura m.nima/i, "Temperatura mínima", "°C"],
  [/^Humedad relativa/i, "Humedad relativa", "%"],
  [/^Velocidad del Viento/i, "Velocidad del viento", "km/h"],
  [/^Nubosidad total/i, "Nubosidad total", "octavos"],
  [/^Precipitaci.n/i, "Precipitación", "mm"],
  [/^Frecuencia de d.as con Precipitaci/i, "Días con precipitación", "días (>0,1 mm)"],
];

/** estadisticas.txt (normales climatológicas), separado por tabulaciones. */
export function parsearNormales(texto: string, archivo: string): FilaNormal[] {
  const lineas = texto.split(/\r?\n/);
  const per = lineas[0].match(/per.odo\s+(\d{4}-\d{4})/i)?.[1];
  if (!per) throw new Error(`${archivo}: no encontré el período de las normales`);
  const out: FilaNormal[] = [];
  for (const l of lineas) {
    const c = l.split("\t");
    if (c.length < 14) continue;
    const v = VARIABLES.find(([re]) => re.test(c[1].trim()));
    if (!v) continue;
    for (let mes = 1; mes <= 12; mes++) {
      out.push({
        estacion: c[0].trim().replace(/\s+/g, " "), periodo: per, variable: v[1], unidad: v[2], mes,
        valor: num(c[1 + mes]?.replace(",", ".")), archivo_origen: archivo,
      });
    }
  }
  if (!out.some((x) => x.estacion === ESTACION_MDP)) throw new Error(`${archivo}: no aparece ${ESTACION_MDP}`);
  return out;
}
