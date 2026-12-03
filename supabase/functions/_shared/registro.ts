// Registro de cargas (auditoría), metadatos de fuentes y alertas de datos nuevos.
import { db } from "./db.ts";
import { enviarMensaje, esc } from "./telegram.ts";

export async function iniciarCarga(fuente: string, archivo: string | null): Promise<number> {
  const r = await db()`insert into datos.cargas (fuente_id, archivo) values (${fuente}, ${archivo}) returning id`;
  return r[0].id;
}

export async function terminarCarga(
  id: number,
  estado: "ok" | "error" | "sin_cambios",
  filas: number | null,
  detalle: Record<string, unknown> = {},
  periodoNuevo: string | null = null,
) {
  await db()`
    update datos.cargas set fin = now(), estado = ${estado}, filas = ${filas},
      periodo_nuevo = ${periodoNuevo}, detalle = ${db().json(detalle as never)}
    where id = ${id}`;
}

/**
 * Actualiza cobertura y fecha de actualización de la fuente. Si el período más
 * reciente cambió respecto del anterior, marca ultimo_dato_nuevo y devuelve true.
 */
export async function actualizarFuente(
  fuente: string,
  desde: string | null,
  hasta: string | null,
): Promise<{ nuevo: boolean; anterior: string | null }> {
  const sql = db();
  const prev = await sql`select cobertura_hasta from datos.fuentes where id = ${fuente}`;
  const anterior: string | null = prev[0]?.cobertura_hasta ?? null;
  const nuevo = !!hasta && !!anterior && hasta !== anterior;
  await sql`
    update datos.fuentes set
      ultima_actualizacion = now(),
      cobertura_desde = coalesce(${desde}, cobertura_desde),
      cobertura_hasta = coalesce(${hasta}, cobertura_hasta),
      ultimo_dato_nuevo = case when ${nuevo} or ultimo_dato_nuevo is null then now() else ultimo_dato_nuevo end
    where id = ${fuente}`;
  return { nuevo, anterior };
}

/** Avisa a los usuarios con alertas activadas que entró un dato nuevo. */
export async function alertarDatoNuevo(texto: string): Promise<number> {
  const usuarios = await db()`
    select chat_id from bot.usuarios where activo and alertas and chat_id is not null`;
  let enviados = 0;
  for (const u of usuarios) {
    try {
      await enviarMensaje(Number(u.chat_id), `🔔 <b>Dato nuevo</b>\n${esc(texto)}`, { html: true });
      enviados++;
    } catch (e) {
      console.error("No pude enviar alerta a", u.chat_id, e);
    }
  }
  return enviados;
}
