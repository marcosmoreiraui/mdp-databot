// Edge Function "cargar-municipio": carga cruda de CSV de portales CKAN/DKAN
// (Municipalidad de General Pueyrredon y Provincia de Buenos Aires) en crudo.*.
// Va aparte de "cargar-datos" para que cada despliegue sea liviano.
//
// La invoca la cola (bot.procesar_cola) con el header x-cargas-token. Cuerpo JSON:
//   { "fuente": "municipio", "paquete": "nacidos-vivos" }                 encola un trabajo por CSV
//   { "fuente": "municipio", "portal": "pba", "paquete": "<id>", "solo": "regex" }
//   { "fuente": "municipio_recurso", "paquete": "...", "recurso": "...", "url": "...", "forzar": true }
// Los archivos provinciales traen los 135 municipios: se guarda solo General Pueyrredon.
import { db, secreto } from "../_shared/db.ts";
import { descargar } from "../_shared/util.ts";
import {
  aObjetos, decodificar, esGeneralPueyrredon, HOSTS_PERMITIDOS, MAX_BYTES, PORTALES, recursosCSV, sha256, urlPaquete,
} from "../_shared/fuentes/municipio.ts";

interface Pedido {
  fuente: string;
  portal?: string;   // "mgp" (por defecto) o "pba"
  paquete?: string;
  recurso?: string;
  url?: string;
  solo?: string;     // regex: solo los recursos cuyo nombre o URL coincide
  forzar?: boolean;  // recargar aunque el archivo no haya cambiado
}

const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo, null, 1), { status, headers: { "Content-Type": "application/json" } });

function igualesSeguro(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function iniciarCarga(archivo: string): Promise<number> {
  const r = await db()`insert into datos.cargas (fuente_id, archivo) values ('mgp_crudo', ${archivo}) returning id`;
  return r[0].id;
}

async function terminarCarga(id: number, estado: string, filas: number | null, detalle: Record<string, unknown>) {
  await db()`update datos.cargas set fin = now(), estado = ${estado}, filas = ${filas},
    detalle = ${db().json(detalle as never)} where id = ${id}`;
}

async function encolarPaquete(p: Pedido) {
  if (!p.paquete) throw new Error("Falta paquete");
  const portal = p.portal ?? "mgp";
  if (!PORTALES[portal]) throw new Error(`portal debe ser uno de: ${Object.keys(PORTALES).join(", ")}`);
  // Headers explícitos: el portal municipal (Drupal) responde 400 al "Accept-Language: *" que manda Deno.
  const r = await fetch(urlPaquete(p.paquete, portal), {
    headers: { "Accept": "application/json", "Accept-Language": "es-AR,es;q=0.9", "User-Agent": "Mozilla/5.0 (compatible; MDP-Databot/1.0)" },
    signal: AbortSignal.timeout(60_000),
  });
  if (!r.ok) throw new Error(`package_show HTTP ${r.status}`);
  let recursos = recursosCSV(await r.json());
  if (p.solo) recursos = recursos.filter((x) => new RegExp(p.solo!, "i").test(x.nombre + " " + x.url));
  for (const x of recursos) {
    await db()`select bot.encolar(${db().json({
      fuente: "municipio_recurso", paquete: p.paquete, recurso: x.nombre, url: x.url, forzar: !!p.forzar,
    } as never)})`;
  }
  return { portal, paquete: p.paquete, encolados: recursos.map((x) => x.nombre) };
}

async function cargarRecurso(p: Pedido) {
  if (!p.paquete || !p.recurso || !p.url) throw new Error("Faltan paquete, recurso o url");
  const host = new URL(p.url).hostname;
  if (!HOSTS_PERMITIDOS.includes(host)) throw new Error(`Host no permitido: ${host}`);
  const provincial = host === "catalogo.datos.gba.gob.ar";
  const paquete = provincial ? `pba:${p.paquete}` : p.paquete;
  const id = await iniciarCarga(`${paquete} / ${p.recurso}`);
  try {
    const r = await descargar(p.url);
    let bytes: Uint8Array;
    let via = "funcion";
    if (r.ok) bytes = new Uint8Array(await r.arrayBuffer());
    else if (r.status === 400 || r.status === 403) {
      // El portal municipal rechaza a las Edge Functions en algunos archivos y a
      // la base no: se baja desde Postgres (extensión http), con los bytes intactos.
      await r.body?.cancel();
      const b = await db()`select status, cuerpo from bot.descargar_bytes(${p.url})`;
      if (b[0]?.status !== 200) throw new Error(`HTTP ${r.status} desde la función y ${b[0]?.status} desde la base`);
      bytes = new Uint8Array(b[0].cuerpo);
      via = "base";
    } else throw new Error(`HTTP ${r.status}`);
    if (bytes.length > MAX_BYTES) throw new Error(`Archivo demasiado grande (${bytes.length} bytes)`);
    const hash = await sha256(bytes);
    const prev = await db()`select sha256 from crudo.recursos where paquete = ${paquete} and recurso = ${p.recurso}`;
    if (!p.forzar && prev[0]?.sha256 === hash) {
      await terminarCarga(id, "sin_cambios", 0, { motivo: "mismo archivo", via });
      return { paquete, recurso: p.recurso, sin_cambios: true };
    }
    const { texto, codificacion } = decodificar(bytes);
    if (/^\s*<(!doctype|html)/i.test(texto.slice(0, 200))) throw new Error("El portal devolvió HTML, no CSV");
    const todo = aObjetos(texto);
    const filas = provincial ? todo.filas.filter(esGeneralPueyrredon) : todo.filas;
    if (provincial && !filas.length) throw new Error("No encontré filas de General Pueyrredon (revisar columnas)");
    await db().begin(async (tx) => {
      // deno-lint-ignore no-explicit-any
      const t = tx as any;
      await t`delete from crudo.recursos where paquete = ${paquete} and recurso = ${p.recurso}`;
      await t`insert into crudo.recursos (paquete, recurso, url, columnas, filas, bytes, sha256, codificacion)
              values (${paquete}, ${p.recurso}, ${p.url}, ${todo.columnas}, ${filas.length}, ${bytes.length}, ${hash}, ${codificacion})`;
      for (let i = 0; i < filas.length; i += 2000) {
        const lote = filas.slice(i, i + 2000).map((d, j) => ({ paquete, recurso: p.recurso, n: i + j + 1, d }));
        await t`insert into crudo.filas ${t(lote, ["paquete", "recurso", "n", "d"])}`;
      }
    });
    await terminarCarga(id, "ok", filas.length, { codificacion, via, columnas: todo.columnas, total_archivo: todo.filas.length });
    return { paquete, recurso: p.recurso, filas: filas.length, total_archivo: todo.filas.length, columnas: todo.columnas };
  } catch (e) {
    await terminarCarga(id, "error", null, { error: String(e) });
    throw e;
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Usar POST" }, 405);
  const esperado = await secreto("cargas_token");
  if (!esperado || !igualesSeguro(req.headers.get("x-cargas-token") ?? "", esperado)) {
    return json({ error: "No autorizado" }, 401);
  }
  let p: Pedido;
  try {
    p = await req.json();
  } catch {
    return json({ error: "Cuerpo JSON inválido" }, 400);
  }
  const t0 = Date.now();
  try {
    const r = p.fuente === "municipio" ? await encolarPaquete(p)
      : p.fuente === "municipio_recurso" ? await cargarRecurso(p)
      : null;
    if (r === null) return json({ error: "fuente debe ser municipio o municipio_recurso" }, 400);
    return json({ ok: true, fuente: p.fuente, ms: Date.now() - t0, resultado: r });
  } catch (e) {
    console.error(p.fuente, e);
    return json({ ok: false, fuente: p.fuente, error: String(e) }, 500);
  }
});
