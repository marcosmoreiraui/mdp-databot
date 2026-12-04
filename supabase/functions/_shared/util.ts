// Utilidades de texto y números compartidas por cargadores y bot.

/** Quita tildes, pasa a minúsculas y deja solo letras/dígitos. */
export function clave(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Quita llamadas a notas al pie: "(1)", "(2) (5)", "*" y espacios extra. */
export function limpiarNombre(s: string): string {
  return s.replace(/\(\d+\)/g, "").replace(/\*/g, "").replace(/\s+/g, " ").trim();
}

/** Convierte "1.234,5" (formato argentino) a 1234.5. Vacío o "-" => null. */
export function numeroAR(s: string | null | undefined): number | null {
  if (s === null || s === undefined) return null;
  const t = String(s).trim();
  if (t === "" || t === "-" || t === "S/D" || t === "///" || t === "...") return null;
  const n = Number(t.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Valor numérico de una celda de planilla (número o texto). */
export function numeroCelda(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const t = v.trim();
    if (/^-?\d+([.,]\d+)?$/.test(t)) return Number(t.replace(",", "."));
    return numeroAR(t);
  }
  return null;
}

/** Redondea a n decimales (INDEC publica tasas con 1 decimal). */
export function redondear(n: number | null, dec = 1): number | null {
  if (n === null) return null;
  const f = 10 ** dec;
  return Math.round((n + Number.EPSILON) * f) / f;
}

/** "dd/mm/yyyy" => "yyyy-mm-dd" */
export function fechaDMY(s: string): string | null {
  const m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

/** Descarga con reintentos y un User-Agent identificable. */
export async function descargar(url: string, intentos = 3): Promise<Response> {
  let ultimoError: unknown;
  for (let i = 0; i < intentos; i++) {
    try {
      const r = await fetch(url, {
        // Accept-Language explícito: Deno manda "*" y el portal municipal (Drupal) responde 400 a algunos archivos.
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; MDP-Databot/1.0)",
          "Accept": "text/csv,application/octet-stream,*/*;q=0.8",
          "Accept-Language": "es-AR,es;q=0.9",
        },
        signal: AbortSignal.timeout(60_000),
      });
      if (r.status >= 500) throw new Error(`HTTP ${r.status} en ${url}`);
      return r;
    } catch (e) {
      ultimoError = e;
      await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    }
  }
  throw ultimoError;
}

export const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

/** "2026-12-01" => "diciembre de 2026" (para cortes mensuales de datos). */
export function mesAnio(fecha: unknown): string {
  const m = String(fecha ?? "").match(/^(\d{4})-(\d{2})/);
  return m ? `${MESES[Number(m[2]) - 1]} de ${m[1]}` : String(fecha ?? "");
}
