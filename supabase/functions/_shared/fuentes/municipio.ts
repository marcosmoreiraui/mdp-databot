// Portal de Datos Abiertos de General Pueyrredon (DKAN, API compatible con CKAN).
// Cargador genérico: baja cada CSV de un paquete y guarda sus filas en crudo.filas
// como texto, con encabezados normalizados. Las tablas limpias de datos.* se
// arman después con SQL específico por conjunto de datos.

export const PORTAL = "https://datos.mardelplata.gob.ar";

/** Portales CKAN/DKAN admitidos (el de la Provincia trae datos por municipio). */
export const PORTALES: Record<string, string> = {
  mgp: PORTAL,
  pba: "https://catalogo.datos.gba.gob.ar",
};

/** Hosts desde los que se aceptan archivos. */
export const HOSTS_PERMITIDOS = ["datos.mardelplata.gob.ar", "catalogo.datos.gba.gob.ar"];

/** Fila de un archivo provincial que corresponde a General Pueyrredon (código INDEC 06357). */
export function esGeneralPueyrredon(d: Record<string, string>): boolean {
  for (const [k, v] of Object.entries(d)) {
    if (/municipio_id|departamento_id|cod.*munic/.test(k) && /^0?6357$/.test(v)) return true;
    if (/municipio|partido|departamento/.test(k) && /^general pueyrred/i.test(v)) return true;
  }
  return false;
}

/** Tamaño máximo de archivo que se procesa (las Edge Functions tienen memoria limitada). */
export const MAX_BYTES = 15 * 1024 * 1024;

export interface Recurso {
  nombre: string;
  url: string;
  formato: string;
}

/** URL de package_show (los ids con tilde van codificados). */
export const urlPaquete = (id: string, portal = "mgp") =>
  portal === "mgp"
    ? `${PORTAL}/?q=api/3/action/package_show&id=${encodeURIComponent(id)}`
    : `${PORTALES[portal]}/api/3/action/package_show?id=${encodeURIComponent(id)}`;

/** Extrae los recursos CSV de la respuesta de package_show. */
// deno-lint-ignore no-explicit-any
export function recursosCSV(respuesta: any): Recurso[] {
  const r = respuesta?.result;
  const paquete = Array.isArray(r) ? r[0] : r;
  const lista = paquete?.resources ?? [];
  // deno-lint-ignore no-explicit-any
  return lista.map((x: any) => ({
    nombre: String(x.name ?? x.title ?? "").trim() || nombreDeURL(String(x.url ?? "")),
    url: String(x.url ?? ""),
    formato: String(x.format ?? "").toLowerCase(),
  })).filter((x: Recurso) => x.url && (x.formato === "csv" || /\.csv(\?|$)/i.test(x.url)));
}

const nombreDeURL = (u: string) => decodeURIComponent(u.split("/").pop() ?? u);

/** Decodifica bytes: UTF-8 estricto y, si falla, windows-1252. Quita el BOM. */
export function decodificar(bytes: Uint8Array): { texto: string; codificacion: string } {
  let texto: string, codificacion: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    codificacion = "utf-8";
  } catch {
    texto = new TextDecoder("windows-1252").decode(bytes);
    codificacion = "windows-1252";
  }
  return { texto: texto.replace(/^\uFEFF/, ""), codificacion };
}

/** Elige el separador contando ; , y tabulaciones fuera de comillas en la primera línea. */
export function detectarSeparador(texto: string): string {
  const linea = texto.split(/\r?\n/, 1)[0] ?? "";
  const cuenta: Record<string, number> = { ";": 0, ",": 0, "\t": 0 };
  let comillas = false;
  for (const c of linea) {
    if (c === '"') comillas = !comillas;
    else if (!comillas && c in cuenta) cuenta[c]++;
  }
  return Object.entries(cuenta).sort((a, b) => b[1] - a[1])[0][0];
}

/** Parser CSV (RFC 4180): comillas dobles, comillas escapadas y saltos de línea dentro de campos. */
export function parsearCSV(texto: string, sep = detectarSeparador(texto)): string[][] {
  const filas: string[][] = [];
  let fila: string[] = [];
  let campo = "";
  let comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (comillas) {
      if (c === '"') {
        if (texto[i + 1] === '"') { campo += '"'; i++; }
        else comillas = false;
      } else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === sep) { fila.push(campo); campo = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      fila.push(campo); campo = "";
      if (fila.some((v) => v.trim() !== "")) filas.push(fila);
      fila = [];
    } else campo += c;
  }
  fila.push(campo);
  if (fila.some((v) => v.trim() !== "")) filas.push(fila);
  return filas;
}

/** "Año Habilitación (dd/mm)" => "anio_habilitacion_dd_mm". Repetidos llevan sufijo _2, _3… */
export function normalizarEncabezados(cols: string[]): string[] {
  const vistos = new Map<string, number>();
  return cols.map((c, i) => {
    let k = c.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .replace(/ñ/g, "n").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    if (!k) k = `col_${i + 1}`;
    if (/^\d/.test(k)) k = `c_${k}`;
    const n = (vistos.get(k) ?? 0) + 1;
    vistos.set(k, n);
    return n > 1 ? `${k}_${n}` : k;
  });
}

/** Convierte el CSV en objetos {columna: texto}. Valores recortados; vacíos se omiten. */
export function aObjetos(texto: string): { columnas: string[]; filas: Record<string, string>[] } {
  const crudas = parsearCSV(texto);
  if (!crudas.length) return { columnas: [], filas: [] };
  const columnas = normalizarEncabezados(crudas[0]);
  const filas = crudas.slice(1).map((f) => {
    const o: Record<string, string> = {};
    columnas.forEach((c, i) => {
      const v = (f[i] ?? "").trim();
      if (v !== "") o[c] = v;
    });
    return o;
  });
  return { columnas, filas };
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return [...h].map((b) => b.toString(16).padStart(2, "0")).join("");
}
