// Edge Function "telegram-bot": webhook del bot de Telegram.
//
// Seguridad:
//  * Telegram envía el header X-Telegram-Bot-Api-Secret-Token con el secreto
//    guardado en Vault (telegram_webhook_secret); sin él, 401.
//  * Solo responde a usuarios de bot.usuarios: el periodista comparte su
//    contacto y se compara su teléfono con el cargado por el administrador.
//  * Tareas de administración (configurar webhook, probar preguntas) requieren
//    el header x-cargas-token (Vault).
import { db, secreto } from "../_shared/db.ts";
import { configuracionIA, listarModelos } from "../_shared/ia.ts";
import { renderizarGrafico } from "../_shared/grafico.ts";
import {
  accionEscribiendo, configurarComandos, configurarWebhook, enviarFoto, enviarMensaje, esc, infoWebhook,
  responderCallback,
} from "../_shared/telegram.ts";
import { AYUDA, alternarAlertas, clima, desempleo, listarFuentes, pesca, pobreza } from "./comandos.ts";
import { type Respuesta, responderPregunta, type Turno } from "./preguntas.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const json = (c: unknown, status = 200) =>
  new Response(JSON.stringify(c, null, 1), { status, headers: { "Content-Type": "application/json" } });

function iguales(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// ---------------------------------------------------------------------------
// Usuarios
// ---------------------------------------------------------------------------
interface Usuario { id: number; nombre: string; es_admin: boolean; alertas: boolean }

async function usuarioPorTelegram(id: number): Promise<Usuario | null> {
  const r = await db()`
    select id, nombre, es_admin, alertas from bot.usuarios where telegram_user_id = ${id} and activo`;
  return (r[0] as unknown as Usuario) ?? null;
}

const TECLADO_CONTACTO = {
  keyboard: [[{ text: "📱 Compartir mi número", request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};

// deno-lint-ignore no-explicit-any
async function vincular(msg: any) {
  const chatId = msg.chat.id;
  const c = msg.contact;
  if (!c || c.user_id !== msg.from.id) {
    await enviarMensaje(chatId, "Compartí tu propio contacto con el botón de abajo, no el de otra persona.", { teclado: TECLADO_CONTACTO });
    return;
  }
  const clave = String(c.phone_number ?? "").replace(/\D/g, "").slice(-10);
  const r = await db()`
    update bot.usuarios set telegram_user_id = ${msg.from.id}, chat_id = ${chatId}, vinculado_en = now()
    where telefono_clave = ${clave} and activo and (telegram_user_id is null or telegram_user_id = ${msg.from.id})
    returning nombre`;
  await registrar({ tipo: r.length ? "vinculacion" : "rechazada", telegramUserId: msg.from.id, chatId, pregunta: "(contacto compartido)" });
  if (!r.length) {
    await enviarMensaje(chatId, "⛔ Ese número no está autorizado para usar el bot. Pedile acceso al administrador de la redacción.", {
      teclado: { remove_keyboard: true },
    });
    return;
  }
  await enviarMensaje(chatId, `✅ ¡Listo, ${esc(r[0].nombre)}! Ya podés usar el bot.\n\n${AYUDA}`, {
    html: true, teclado: { remove_keyboard: true },
  });
}

// ---------------------------------------------------------------------------
// Auditoría
// ---------------------------------------------------------------------------
interface Registro {
  tipo: string; telegramUserId?: number; chatId?: number; pregunta: string;
  r?: Respuesta; duracionMs?: number; grafico?: boolean; error?: string;
}

async function registrar(x: Registro): Promise<number | null> {
  try {
    const res = await db()`
      insert into bot.consultas (telegram_user_id, chat_id, tipo, pregunta, sql, filas, resultado, respuesta,
        fuentes, proveedor_ia, modelo_ia, verificacion, error, duracion_ms, grafico, pregunta_interpretada, sugerencias)
      values (${x.telegramUserId ?? null}, ${x.chatId ?? null}, ${x.tipo}, ${x.pregunta.slice(0, 2000)},
        ${x.r?.sql ?? null}, ${x.r ? x.r.filas.length : null},
        ${x.r ? db().json(x.r.filas.slice(0, 100) as never) : null}, ${x.r?.html ?? null},
        ${x.r?.fuentes ?? null}, ${x.r?.proveedor ?? null}, ${x.r?.modelo ?? null}, ${x.r?.verificacion ?? null},
        ${x.error ?? x.r?.error ?? null}, ${x.duracionMs ?? null}, ${x.grafico ?? false},
        ${x.r?.interpretada ?? null}, ${x.r?.sugerencias?.length ? x.r.sugerencias : null})
      returning id`;
    return res[0].id;
  } catch (e) {
    console.error("No pude registrar la consulta", e);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Conversación: últimas preguntas del chat (45 min, hasta el último /nuevo).
// ---------------------------------------------------------------------------
const MINUTOS_CONTEXTO = 45;

async function historial(chatId: number | undefined): Promise<Turno[]> {
  if (chatId === undefined) return [];
  const r = await db()`
    select pregunta, pregunta_interpretada, sql, filas, verificacion, resultado
    from bot.consultas
    where chat_id = ${chatId}
      and creado_en > now() - make_interval(mins => ${MINUTOS_CONTEXTO})
      and id > coalesce((select max(id) from bot.consultas where chat_id = ${chatId} and tipo = 'reinicio'), 0)
      and tipo in ('libre', 'prueba', 'comando')
    order by id desc
    limit 3`;
  return r.reverse().map((t) => ({
    pregunta: String(t.pregunta),
    interpretada: t.pregunta_interpretada ?? null,
    sql: t.sql ?? null,
    resumen: t.sql
      ? `${t.filas ?? 0} filas; primeras: ${JSON.stringify((t.resultado ?? []).slice(0, 3)).slice(0, 350)}`
      : `sin consulta (${t.verificacion ?? "?"})`,
  }));
}

// ---------------------------------------------------------------------------
// Respuestas
// ---------------------------------------------------------------------------
async function resolver(texto: string, u: { telegramUserId?: number; chatId?: number }): Promise<{ r: Respuesta; tipo: string } | { simple: string }> {
  const t = texto.trim();
  const m = t.match(/^\/(\w+)(?:@\w+)?\s*([\s\S]*)$/);
  if (m) {
    const [, cmd, arg] = m;
    switch (cmd.toLowerCase()) {
      case "start":
      case "ayuda":
      case "help":
        return { simple: AYUDA };
      case "desempleo":
      case "desocupacion":
        return { r: await desempleo(), tipo: "comando" };
      case "pobreza":
        return { r: await pobreza(), tipo: "comando" };
      case "pesca":
        return { r: await pesca(arg), tipo: "comando" };
      case "clima":
        return { r: await clima(), tipo: "comando" };
      case "fuentes":
        return { r: await listarFuentes(), tipo: "comando" };
      case "nuevo":
      case "reiniciar":
        await registrar({ tipo: "reinicio", telegramUserId: u.telegramUserId, chatId: u.chatId, pregunta: "/nuevo" });
        return { simple: "🧹 Listo, empezamos de cero: olvido las preguntas anteriores de esta charla." };
      case "alertas":
        if (!u.telegramUserId) return { simple: "Solo disponible en Telegram." };
        return { simple: await alternarAlertas(u.telegramUserId) };
      case "sql": {
        const q = await db()`
          select sql from bot.consultas
          where telegram_user_id = ${u.telegramUserId ?? -1} and sql is not null
          order by id desc limit 1`;
        return { simple: q[0] ? `🔎 <b>SQL de tu última consulta</b>\n<pre>${esc(q[0].sql)}</pre>` : "Todavía no hiciste consultas." };
      }
      default:
        return { simple: `No conozco el comando /${esc(cmd)}. Mirá /ayuda.` };
    }
  }
  if (t.length < 3) return { simple: "Escribí una pregunta. Ejemplos en /ayuda." };
  if (t.length > 600) return { simple: "La pregunta es muy larga: resumila en una o dos oraciones." };
  return { r: await responderPregunta(t, await historial(u.chatId)), tipo: "libre" };
}

// deno-lint-ignore no-explicit-any
async function procesarMensaje(msg: any) {
  const chatId: number = msg.chat.id;
  const from = msg.from?.id as number;
  if (msg.chat.type !== "private") return; // solo chats privados
  if (msg.contact) return await vincular(msg);

  const usuario = await usuarioPorTelegram(from);
  if (!usuario) {
    await registrar({ tipo: "rechazada", telegramUserId: from, chatId, pregunta: "(usuario no vinculado)" });
    await enviarMensaje(
      chatId,
      "👋 Este bot es de uso interno de la redacción. Para verificar que estás autorizado/a, compartí tu número con el botón de abajo.",
      { teclado: TECLADO_CONTACTO },
    );
    return;
  }
  const texto: string = msg.text ?? "";
  if (!texto) {
    await enviarMensaje(chatId, "Por ahora solo entiendo texto. Escribí tu pregunta.");
    return;
  }
  await responderTexto(chatId, from, texto, msg.message_id);
}

/** Teclado de la respuesta: una fila por sugerencia y el botón de SQL. */
function tecladoRespuesta(r: Respuesta, id: number | null) {
  if (!id) return undefined;
  const filas: { text: string; callback_data: string }[][] = (r.sugerencias ?? []).map((s, i) => [
    { text: `💬 ${s}`, callback_data: `sug:${id}:${i}` },
  ]);
  if (r.sql) filas.push([{ text: "🔎 Ver SQL", callback_data: `sql:${id}` }]);
  return filas.length ? { inline_keyboard: filas } : undefined;
}

async function responderTexto(chatId: number, from: number, texto: string, responderA?: number) {
  await accionEscribiendo(chatId);
  const t0 = Date.now();
  let res;
  try {
    res = await resolver(texto, { telegramUserId: from, chatId });
  } catch (e) {
    console.error(e);
    await registrar({ tipo: "error", telegramUserId: from, chatId, pregunta: texto, error: String(e), duracionMs: Date.now() - t0 });
    await enviarMensaje(chatId, "⚠️ Hubo un error al consultar la base. No respondo sin datos verificados; probá de nuevo en un rato.");
    return;
  }
  if ("simple" in res) {
    await enviarMensaje(chatId, res.simple, { html: true, responderA });
    return;
  }
  const { r, tipo } = res;
  const id = await registrar({ tipo, telegramUserId: from, chatId, pregunta: texto, r, duracionMs: Date.now() - t0, grafico: !!r.grafico });
  const interpretada = r.interpretada && r.interpretada.trim() !== texto.trim()
    ? `<i>Entendí: ${esc(r.interpretada)}</i>\n\n` : "";
  await enviarMensaje(chatId, interpretada + r.html, { html: true, teclado: tecladoRespuesta(r, id), responderA });
  if (r.grafico) {
    try {
      await accionEscribiendo(chatId, "upload_photo");
      const png = await renderizarGrafico(r.grafico.pedido, r.grafico.filas, r.grafico.pie);
      await enviarFoto(chatId, png, `${r.grafico.pedido.titulo}\n${r.grafico.pie}`);
    } catch (e) {
      console.error("Gráfico", e);
    }
  }
}

// deno-lint-ignore no-explicit-any
async function procesarCallback(cb: any) {
  const [accion, id, n] = String(cb.data ?? "").split(":");
  if (accion === "sug") {
    await responderCallback(cb.id);
    const chatId = cb.message?.chat?.id as number;
    if (!(await usuarioPorTelegram(cb.from.id))) return;
    const q = await db()`select sugerencias from bot.consultas where id = ${Number(id)} and chat_id = ${chatId}`;
    const pregunta: string | undefined = q[0]?.sugerencias?.[Number(n)];
    if (!pregunta) return;
    await enviarMensaje(chatId, `💬 <b>${esc(pregunta)}</b>`, { html: true });
    await responderTexto(chatId, cb.from.id, pregunta);
    return;
  }
  if (accion === "sql") {
    const q = await db()`
      select sql from bot.consultas where id = ${Number(id)} and telegram_user_id = ${cb.from.id}`;
    await responderCallback(cb.id);
    if (q[0]?.sql) {
      await enviarMensaje(cb.message.chat.id, `🔎 <b>Consulta ejecutada en la base</b> (solo lectura)\n<pre>${esc(q[0].sql)}</pre>`, { html: true });
    }
    return;
  }
  await responderCallback(cb.id);
}

// deno-lint-ignore no-explicit-any
async function procesarUpdate(u: any) {
  try {
    if (u.message) await procesarMensaje(u.message);
    else if (u.callback_query) await procesarCallback(u.callback_query);
  } catch (e) {
    console.error("Update", u.update_id, e);
  }
}

// ---------------------------------------------------------------------------
// Administración (token interno): configurar webhook y probar sin Telegram.
// ---------------------------------------------------------------------------
// deno-lint-ignore no-explicit-any
async function administrar(p: any) {
  switch (p.accion) {
    case "configurar": {
      const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/telegram-bot`;
      const sec = await secreto("telegram_webhook_secret");
      if (!sec) throw new Error("Falta telegram_webhook_secret en Vault");
      await configurarWebhook(url, sec);
      await configurarComandos();
      return { ok: true, webhook: url };
    }
    case "info":
      return { webhook: await infoWebhook(), ia: { ...configuracionIA(), clave: configuracionIA().clave ? "(configurada)" : "(falta)" } };
    case "modelos":
      return { modelos: await listarModelos() };
    case "preguntar": {
      // "sesion" (opcional) simula un chat: las pruebas con la misma sesión
      // comparten contexto, como una conversación real. Se guarda en chat_id negativo.
      const chatId = p.sesion ? -Math.abs(Number(p.sesion)) : undefined;
      const t0 = Date.now();
      const res = await resolver(String(p.pregunta ?? ""), { chatId });
      if ("simple" in res) return { html: res.simple };
      const id = await registrar({ tipo: "prueba", chatId, pregunta: String(p.pregunta), r: res.r, duracionMs: Date.now() - t0, grafico: !!res.r.grafico });
      return {
        consulta_id: id, verificacion: res.r.verificacion, modelo: res.r.modelo, error: res.r.error,
        interpretada: res.r.interpretada, sugerencias: res.r.sugerencias,
        sql: res.r.sql, filas: res.r.filas.length, html: res.r.html, grafico: res.r.grafico?.pedido ?? null,
        ms: Date.now() - t0,
      };
    }
    default:
      throw new Error("accion debe ser configurar, info, modelos o preguntar");
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: true, bot: "MDP Databot" });

  const tokenAdmin = req.headers.get("x-cargas-token");
  if (tokenAdmin !== null) {
    const esperado = await secreto("cargas_token");
    if (!esperado || !iguales(tokenAdmin, esperado)) return json({ error: "No autorizado" }, 401);
    try {
      return json(await administrar(await req.json()));
    } catch (e) {
      return json({ error: String(e) }, 500);
    }
  }

  const tg = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  const esperado = await secreto("telegram_webhook_secret");
  if (!esperado || !iguales(tg, esperado)) return json({ error: "No autorizado" }, 401);

  let update;
  try {
    update = await req.json();
  } catch {
    return json({ ok: true });
  }
  // Se responde 200 enseguida (Telegram reintenta si tarda) y se procesa en segundo plano.
  const tarea = procesarUpdate(update);
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(tarea);
  else await tarea;
  return json({ ok: true });
});
