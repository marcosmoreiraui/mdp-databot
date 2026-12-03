// Conexión a Postgres desde las Edge Functions.
// Supabase inyecta SUPABASE_DB_URL en todas las funciones (rol postgres).
import postgres from "npm:postgres@3.4.5";

let _sql: ReturnType<typeof postgres> | null = null;

export function db() {
  if (!_sql) {
    const url = Deno.env.get("SUPABASE_DB_URL");
    if (!url) throw new Error("Falta SUPABASE_DB_URL");
    _sql = postgres(url, { prepare: false, max: 2, idle_timeout: 20, connect_timeout: 15 });
  }
  return _sql;
}

/**
 * Inserta o actualiza filas (idempotente): ON CONFLICT (clave) DO UPDATE.
 * Volver a cargar el mismo archivo no duplica nada; solo pisa valores.
 */
// deno-lint-ignore no-explicit-any
export async function upsert<T extends Record<keyof T, any>>(
  tabla: string,
  filas: T[],
  clave: (keyof T & string)[],
  lote = 1000,
): Promise<number> {
  if (!filas.length) return 0;
  if (!/^[a-z_]+\.[a-z_0-9]+$/.test(tabla)) throw new Error(`Tabla inválida: ${tabla}`);
  const sql = db();
  const columnas = Object.keys(filas[0]) as (keyof T & string)[];
  const actualizar = columnas.filter((c) => !clave.includes(c));
  const setCols = [...actualizar.map((c) => `"${c}" = excluded."${c}"`), `cargado_en = now()`].join(", ");
  const [schema, nombre] = tabla.split(".");
  let total = 0;
  for (let i = 0; i < filas.length; i += lote) {
    const parte = filas.slice(i, i + lote);
    // deno-lint-ignore no-explicit-any
    const a = sql as any;
    await a`
      insert into ${a(schema)}.${a(nombre)} ${a(parte, columnas)}
      on conflict (${a(clave)}) do update set ${a.unsafe(setCols)}
    `;
    total += parte.length;
  }
  return total;
}

export async function secreto(nombre: string): Promise<string | null> {
  const r = await db()`select bot.secreto(${nombre}) as v`;
  return r[0]?.v ?? null;
}
