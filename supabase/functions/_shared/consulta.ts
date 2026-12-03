// Ejecución segura de consultas, descripción del esquema para la IA,
// verificación de números y pie de fuentes. Todo lo que el periodista ve como
// cifra sale de acá (de la base), nunca de la IA.
import { db } from "./db.ts";
import { esc } from "./telegram.ts";
import { mesAnio } from "./util.ts";

export type Fila = Record<string, unknown>;
export const MAX_FILAS = 500;

// ---------------------------------------------------------------------------
// Validación del SQL (defensa en profundidad: la garantía real es el rol
// databot_lector + transacción READ ONLY).
// ---------------------------------------------------------------------------
const PROHIBIDAS = [
  "insert", "update", "delete", "merge", "create", "alter", "drop", "truncate", "grant", "revoke",
  "copy", "call", "do", "execute", "set", "reset", "vacuum", "analyze", "lock", "listen", "notify",
  "prepare", "refresh", "comment", "security", "into", "begin", "commit", "rollback", "savepoint",
];
const FUNCIONES_PROHIBIDAS = /\b(pg_sleep\w*|dblink\w*|lo_\w+|pg_read\w*|pg_ls\w*|pg_stat\w*|set_config|current_setting|pg_terminate\w*|pg_cancel\w*|txid\w*|query_to_xml\w*|http\w*)\s*\(/i;
const SCHEMAS_PROHIBIDOS = /\b(bot|vault|auth|cron|net|pg_catalog|information_schema|storage|extensions|supabase_\w+|realtime|graphql\w*|public)\s*\./i;

/** Quita literales de texto para poder buscar palabras clave sin falsos positivos. */
function sinLiterales(q: string) {
  return q.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"]|"")*"/g, '""');
}

export function validarSQL(entrada: string): { ok: true; sql: string } | { ok: false; motivo: string } {
  let q = entrada.trim().replace(/;\s*$/, "").trim();
  if (!q) return { ok: false, motivo: "consulta vacía" };
  if (q.length > 6000) return { ok: false, motivo: "consulta demasiado larga" };
  if (/--|\/\*/.test(q)) {
    // Comentarios: se quitan (la IA a veces los agrega) y se revalida.
    q = q.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "").trim();
  }
  const s = sinLiterales(q).toLowerCase();
  if (!/^(select|with)\b/.test(s)) return { ok: false, motivo: "solo se permiten consultas SELECT" };
  if (s.includes(";")) return { ok: false, motivo: "una sola consulta por vez" };
  for (const p of PROHIBIDAS) {
    if (new RegExp(`\\b${p}\\b`).test(s)) return { ok: false, motivo: `palabra no permitida: ${p.toUpperCase()}` };
  }
  if (FUNCIONES_PROHIBIDAS.test(s)) return { ok: false, motivo: "función no permitida" };
  if (SCHEMAS_PROHIBIDOS.test(s)) return { ok: false, motivo: "solo se puede consultar el esquema datos" };
  if (/\bcargas\b/.test(s)) return { ok: false, motivo: "tabla interna" };
  // "periodo" es texto ('4T2025' > '2T2026' alfabéticamente): ordenar o sacar
  // máximos por esa columna da el período equivocado.
  if (/\border\s+by[^)]*?\bperiodo\b/.test(s) || /\b(max|min)\s*\(\s*(\w+\.)?periodo\s*\)/.test(s)) {
    return { ok: false, motivo: "periodo es texto y se ordena mal; ordená por anio y trimestre/semestre (o mes)" };
  }
  return { ok: true, sql: q };
}

/**
 * Ejecuta una consulta de solo lectura con el rol databot_lector, en una
 * transacción READ ONLY con timeout. Devuelve como máximo MAX_FILAS filas.
 */
export async function ejecutarLectura(q: string): Promise<{ filas: Fila[]; truncado: boolean }> {
  const v = validarSQL(q);
  if (!v.ok) throw new Error(`SQL rechazado: ${v.motivo}`);
  // deno-lint-ignore no-explicit-any
  const filas: any[] = await db().begin("read only", async (tx) => {
    await tx`set local role databot_lector`;
    await tx`set local statement_timeout = '8s'`;
    await tx`set local search_path = datos`;
    return await tx.unsafe(`select * from (\n${v.sql}\n) as _consulta limit ${MAX_FILAS + 1}`);
  });
  const truncado = filas.length > MAX_FILAS;
  return { filas: normalizar(filas.slice(0, MAX_FILAS)), truncado };
}

/** Decimales con que la base devolvió cada numeric (2.0 => 1), para mostrar "2,0" y no "2". */
const escalas = new WeakMap<Fila, Record<string, number>>();

/** Convierte Date, bigint y numeric (que llega como texto) a tipos simples. */
function normalizar(filas: Fila[]): Fila[] {
  return filas.map((f) => {
    const o: Fila = {};
    const escala: Record<string, number> = {};
    for (const [k, v] of Object.entries(f)) {
      if (v instanceof Date) o[k] = v.toISOString().slice(0, 10);
      else if (typeof v === "bigint") o[k] = Number(v);
      else if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) && v.length < 20) {
        o[k] = Number(v);
        escala[k] = (v.split(".")[1] ?? "").length;
      } else o[k] = v;
    }
    escalas.set(o, escala);
    return o;
  });
}

const decimalesDe = (f: Fila, c: string) =>
  Math.max(escalas.get(f)?.[c] ?? 0, typeof f[c] === "number" ? (String(f[c]).split(".")[1] ?? "").length : 0);

// ---------------------------------------------------------------------------
// Descripción del esquema para la IA (desde los COMMENT de la base).
// ---------------------------------------------------------------------------
let _esquema: { texto: string; t: number } | null = null;

export async function describirEsquema(): Promise<string> {
  if (_esquema && Date.now() - _esquema.t < 30 * 60_000) return _esquema.texto;
  const sql = db();
  const cols = await sql`
    select c.table_name as tabla, c.column_name as col, c.data_type as tipo,
           col_description(format('datos.%I', c.table_name)::regclass, c.ordinal_position) as nota,
           obj_description(format('datos.%I', c.table_name)::regclass, 'pg_class') as nota_tabla
    from information_schema.columns c
    where c.table_schema = 'datos' and c.table_name <> 'cargas'
      and c.column_name not in ('cargado_en', 'archivo_origen')
    order by c.table_name, c.ordinal_position`;
  const tablas = new Map<string, { nota: string | null; cols: string[] }>();
  for (const c of cols) {
    if (!tablas.has(c.tabla)) tablas.set(c.tabla, { nota: c.nota_tabla, cols: [] });
    tablas.get(c.tabla)!.cols.push(`  - ${c.col} (${c.tipo})${c.nota ? `: ${c.nota}` : ""}`);
  }
  const partes: string[] = [];
  for (const [t, d] of tablas) partes.push(`TABLA datos.${t}${d.nota ? ` — ${d.nota}` : ""}\n${d.cols.join("\n")}`);

  // Valores válidos para filtros (evita que la IA invente nombres).
  const [areas, puertos, especies, cobertura] = await Promise.all([
    sql`select string_agg(distinct area, ' | ' order by area) as v from datos.eph_tasas`,
    sql`select string_agg(distinct puerto, ' | ' order by puerto) as v from datos.pesca_especie_puerto_anual`,
    sql`select string_agg(distinct especie, ' | ' order by especie) as v
        from datos.pesca_especie_puerto_anual where puerto = 'Mar del Plata'`,
    sql`select string_agg(format('%s: %s a %s', id, cobertura_desde, cobertura_hasta), '; ' order by id) as v
        from datos.fuentes`,
  ]);
  partes.push(`VALORES de eph_tasas.area / eph_pobreza.area: ${areas[0]?.v ?? ""}`);
  partes.push(`VALORES de puerto (pesca): ${puertos[0]?.v ?? ""}`);
  partes.push(`VALORES de especie en Mar del Plata (pesca_especie_puerto_anual): ${especies[0]?.v ?? ""}`);
  partes.push(`COBERTURA cargada por fuente: ${cobertura[0]?.v ?? ""}`);
  const texto = partes.join("\n\n");
  _esquema = { texto, t: Date.now() };
  return texto;
}

// ---------------------------------------------------------------------------
// Verificación: cada número de la respuesta tiene que estar en los datos.
// ---------------------------------------------------------------------------

/** Interpreta un número escrito en castellano ("1.234,5", "9,9", "2026"). Devuelve las lecturas posibles. */
function lecturas(tok: string): number[] {
  const t = tok.replace(/[−–]/g, "-");
  const out = new Set<number>();
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) out.add(Number(t.replace(/\./g, "").replace(",", ".")));
  if (/^-?\d+,\d+$/.test(t)) out.add(Number(t.replace(",", ".")));
  if (/^-?\d+(\.\d+)?$/.test(t)) out.add(Number(t));
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) out.add(Number(t.replace(/,/g, "")));
  return [...out].filter(Number.isFinite);
}

export function numerosEnTexto(texto: string): string[] {
  return texto.match(/-?\d[\d.,]*\d|-?\d/g)?.map((s) => s.replace(/[.,]$/, "")) ?? [];
}

/** Conjunto de números "permitidos": valores de las filas, sus redondeos y números dentro de textos. */
function permitidos(filas: Fila[], extras: string[]): number[] {
  const nums: number[] = [];
  const agregar = (n: number) => {
    nums.push(n, Math.abs(n));
  };
  const visitar = (v: unknown) => {
    if (typeof v === "number") agregar(v);
    else if (typeof v === "string") for (const t of numerosEnTexto(v)) for (const n of lecturas(t)) agregar(n);
    else if (Array.isArray(v)) v.forEach(visitar);
  };
  for (const f of filas) Object.values(f).forEach(visitar);
  for (const e of extras) for (const t of numerosEnTexto(e)) for (const n of lecturas(t)) agregar(n);
  return nums;
}

function coincide(n: number, lista: number[]): boolean {
  for (const p of lista) {
    if (p === n) return true;
    // Redondeos a 0, 1 o 2 decimales del dato original.
    for (const d of [0, 1, 2]) {
      const f = 10 ** d;
      if (Math.round(p * f) / f === n) return true;
    }
  }
  return false;
}

/** Devuelve los números de la respuesta que NO aparecen en los datos (vacío = verificado). */
export function verificarNumeros(respuesta: string, filas: Fila[], extras: string[] = []): string[] {
  const lista = permitidos(filas, extras);
  const malos: string[] = [];
  for (const tok of numerosEnTexto(respuesta)) {
    const ls = lecturas(tok);
    if (!ls.length) continue;
    if (!ls.some((n) => coincide(n, lista))) malos.push(tok);
  }
  return malos;
}

// ---------------------------------------------------------------------------
// Formato
// ---------------------------------------------------------------------------
export function fmtNum(v: unknown, dec?: number): string {
  if (typeof v !== "number") return v === null || v === undefined ? "s/d" : String(v);
  const d = dec ?? (Number.isInteger(v) ? 0 : Math.min(3, (String(v).split(".")[1] ?? "").length));
  return v.toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
}

const esAnio = (k: string) => /^(anio|año|year)$/i.test(k);

/** Tabla de texto monoespaciado (respaldo determinístico cuando la redacción no se pudo verificar). */
export function tablaTexto(filas: Fila[], max = 25): string {
  if (!filas.length) return "(sin filas)";
  const cols = Object.keys(filas[0]);
  const parte = filas.slice(0, max);
  // Mismos decimales en toda la columna (6,0 y no 6 al lado de 9,9).
  const decimales = cols.map((c) =>
    Math.max(0, ...parte.map((f) => (typeof f[c] === "number" ? decimalesDe(f, c) : 0)))
  );
  const celdas = parte.map((f) =>
    cols.map((c, i) => (esAnio(c) && typeof f[c] === "number" ? String(f[c]) : fmtNum(f[c], typeof f[c] === "number" ? Math.min(3, decimales[i]) : undefined)))
  );
  const anchos = cols.map((c, i) => Math.min(28, Math.max(c.length, ...celdas.map((r) => r[i].length))));
  const linea = (r: string[]) =>
    r.map((x, i) => {
      const t = x.length > anchos[i] ? x.slice(0, anchos[i] - 1) + "…" : x;
      return /^-?[\d.,]+$/.test(x) ? t.padStart(anchos[i]) : t.padEnd(anchos[i]);
    }).join("  ");
  const out = [linea(cols), anchos.map((a) => "─".repeat(a)).join("  "), ...celdas.map(linea)];
  if (filas.length > max) out.push(`… y ${filas.length - max} filas más`);
  return `<pre>${esc(out.join("\n"))}</pre>`;
}

// ---------------------------------------------------------------------------
// Pie de fuentes (determinístico): fuente, período de los datos y actualización.
// ---------------------------------------------------------------------------
interface Fuente {
  id: string; nombre: string; organismo: string; url: string; tablas: string[];
  ultima_actualizacion: string | null; cobertura_hasta: string | null; notas: string | null;
}

export async function fuentesDeSQL(q: string): Promise<Fuente[]> {
  const todas = await db()`
    select id, nombre, organismo, url, tablas, notas, cobertura_hasta,
           to_char(ultima_actualizacion at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY HH24:MI') as ultima_actualizacion
    from datos.fuentes order by id`;
  const s = q.toLowerCase();
  return (todas as unknown as Fuente[]).filter((f) => f.tablas.some((t) => new RegExp(`\\b${t}\\b`).test(s)));
}

const ordenPeriodo = (p: string) => {
  const m = p.match(/^(\d)([TS])(\d{4})$/);
  return m ? Number(m[3]) * 10 + Number(m[1]) : NaN;
};

/** Describe el período que cubren las filas devueltas (no la tabla entera). */
export function periodoDeFilas(filas: Fila[]): string | null {
  if (!filas.length) return null;
  const cols = Object.keys(filas[0]);
  const rango = (vals: string[], orden: (x: string) => number | string) => {
    const u = [...new Set(vals.filter(Boolean))].sort((a, b) => {
      const x = orden(a), y = orden(b);
      return x < y ? -1 : x > y ? 1 : 0;
    });
    if (!u.length) return null;
    if (u.length === 1) return u[0];
    if (u.length === 2) return `${u[0]} y ${u[1]}`;
    return `${u[0]} a ${u[u.length - 1]}`;
  };
  const humano = (p: string) =>
    p.replace(/^(\d)T(\d{4})$/, "$1.º trim. $2").replace(/^(\d)S(\d{4})$/, "$1.º sem. $2");
  if (cols.includes("periodo")) {
    const r = rango(filas.map((f) => String(f.periodo ?? "")), (x) => ordenPeriodo(x) || x);
    return r ? r.split(/ (a|y) /).map((x) => (x === "a" || x === "y" ? ` ${x} ` : humano(x))).join("") : null;
  }
  if (cols.includes("fecha")) {
    const r = rango(filas.map((f) => String(f.fecha ?? "")), (x) => x);
    return r?.replace(/(\d{4})-(\d{2})-(\d{2})/g, "$3/$2/$1") ?? null;
  }
  for (const [col, letra] of [["trimestre", "T"], ["semestre", "S"]] as const) {
    if (cols.includes("anio") && cols.includes(col)) {
      const r = rango(filas.map((f) => `${f[col]}${letra}${f.anio}`), (x) => ordenPeriodo(x) || x);
      return r ? r.split(/ (a|y) /).map((x) => (x === "a" || x === "y" ? ` ${x} ` : humano(x))).join("") : null;
    }
  }
  if (cols.includes("anio") && cols.includes("mes")) {
    const r = rango(
      filas.map((f) => `${f.anio}-${String(f.mes).padStart(2, "0")}`),
      (x) => x,
    );
    return r?.replace(/(\d{4})-(\d{2})/g, "$2/$1") ?? null;
  }
  if (cols.includes("anio")) return rango(filas.map((f) => String(f.anio ?? "")), (x) => x);
  // Años en nombres de columnas (toneladas_2024, toneladas_2025).
  const enColumnas = cols.map((c) => c.match(/(?:^|_)((?:19|20)\d\d)(?:_|$)/)?.[1]).filter(Boolean) as string[];
  if (enColumnas.length) return rango(enColumnas, (x) => x);
  return null;
}

export function pieFuentes(fuentes: Fuente[], filas: Fila[], sql?: string): string {
  const lineas: string[] = [];
  for (const f of fuentes) {
    lineas.push(`📚 <b>Fuente:</b> ${esc(f.organismo)} — <a href="${esc(f.url)}">${esc(f.nombre)}</a>`);
  }
  if (!fuentes.length) lineas.push("📚 <b>Fuente:</b> base MDP Databot (ver /fuentes)");
  const per = periodoDeFilas(filas);
  if (per) lineas.push(`🗓 <b>Período de los datos:</b> ${esc(per)}`);
  // Con varias fuentes, cada fecha lleva el organismo (si no, no se sabe cuál es cuál).
  const act = fuentes.filter((f) => f.ultima_actualizacion).map((f) =>
    fuentes.length > 1 ? `${f.ultima_actualizacion} (${f.organismo.split(/ [(–-]/)[0]})` : String(f.ultima_actualizacion)
  );
  if (act.length) lineas.push(`🔄 <b>Última actualización:</b> ${esc([...new Set(act)].join("; "))}`);
  if (fuentes.some((f) => f.id === "magyp_desembarques")) {
    // Solo si las filas incluyen el año en curso (o no se sabe de qué año son).
    const anioActual = new Date(Date.now() - 3 * 3600_000).getUTCFullYear();
    const anios = filas.map((f) => f.anio).filter((a) => typeof a === "number");
    // Sin columna anio: se mira si la consulta filtra años y si incluye el actual.
    const aniosSQL = (sql?.match(/\b(19|20)\d\d\b/g) ?? []).map(Number);
    const incluyeActual = anios.length ? anios.includes(anioActual) : !aniosSQL.length || aniosSQL.includes(anioActual);
    if (incluyeActual) {
      const corte = fuentes.find((f) => f.id === "magyp_desembarques")?.cobertura_hasta;
      lineas.push(`⚠️ Pesca: ${anioActual} es parcial${corte ? ` (datos hasta ${mesAnio(corte)}, mes incompleto)` : ""} y sujeto a revisión.`);
    }
  }
  return lineas.join("\n");
}
