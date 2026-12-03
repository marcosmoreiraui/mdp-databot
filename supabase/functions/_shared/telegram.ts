// Cliente mínimo de la API de bots de Telegram.
const API = "https://api.telegram.org";

function token(): string {
  const t = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!t) throw new Error("Falta el secret TELEGRAM_BOT_TOKEN");
  return t;
}

async function llamar(metodo: string, cuerpo: Record<string, unknown> | FormData) {
  const esForm = cuerpo instanceof FormData;
  const r = await fetch(`${API}/bot${token()}/${metodo}`, {
    method: "POST",
    headers: esForm ? undefined : { "Content-Type": "application/json" },
    body: esForm ? cuerpo : JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(30_000),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram ${metodo}: ${r.status} ${j.description ?? ""}`);
  return j.result;
}

/** Escapa texto para parse_mode=HTML. */
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export interface OpcionesMensaje {
  html?: boolean;
  teclado?: unknown;         // reply_markup
  responderA?: number;
}

/** Envía un mensaje; corta en partes si supera el límite de Telegram (4096). */
export async function enviarMensaje(chatId: number, texto: string, op: OpcionesMensaje & { markdown?: boolean } = {}) {
  const partes: string[] = [];
  let resto = texto;
  while (resto.length > 3900) {
    let corte = resto.lastIndexOf("\n", 3900);
    if (corte < 1000) corte = 3900;
    partes.push(resto.slice(0, corte));
    resto = resto.slice(corte);
  }
  partes.push(resto);
  let ultimo;
  for (let i = 0; i < partes.length; i++) {
    ultimo = await llamar("sendMessage", {
      chat_id: chatId,
      text: partes[i],
      parse_mode: op.html || op.markdown ? "HTML" : undefined,
      disable_web_page_preview: true,
      reply_markup: i === partes.length - 1 ? op.teclado : undefined,
      reply_to_message_id: i === 0 ? op.responderA : undefined,
    });
  }
  return ultimo;
}

export async function enviarFoto(chatId: number, png: Uint8Array, epigrafe: string) {
  const fd = new FormData();
  fd.append("chat_id", String(chatId));
  fd.append("caption", epigrafe.slice(0, 1000));
  fd.append("photo", new Blob([png as BlobPart], { type: "image/png" }), "grafico.png");
  return await llamar("sendPhoto", fd);
}

export async function accionEscribiendo(chatId: number, accion = "typing") {
  try { await llamar("sendChatAction", { chat_id: chatId, action: accion }); } catch { /* no crítico */ }
}

export async function responderCallback(id: string, texto?: string) {
  try { await llamar("answerCallbackQuery", { callback_query_id: id, text: texto }); } catch { /* no crítico */ }
}

export async function configurarWebhook(url: string, secreto: string) {
  return await llamar("setWebhook", {
    url,
    secret_token: secreto,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
  });
}

export async function configurarComandos() {
  return await llamar("setMyCommands", {
    commands: [
      { command: "desempleo", description: "Desocupación en Mar del Plata vs. país (EPH-INDEC)" },
      { command: "pobreza", description: "Pobreza e indigencia en Mar del Plata (EPH-INDEC)" },
      { command: "pesca", description: "Desembarques en el puerto. Ej: /pesca langostino" },
      { command: "clima", description: "Temperaturas recientes y normales (SMN)" },
      { command: "fuentes", description: "Fuentes, cobertura y última actualización" },
      { command: "sql", description: "Ver la consulta SQL de la última respuesta" },
      { command: "nuevo", description: "Empezar de cero (olvida las preguntas anteriores)" },
      { command: "alertas", description: "Activar o desactivar avisos de datos nuevos" },
      { command: "ayuda", description: "Cómo usar el bot" },
    ],
  });
}

export async function infoWebhook() {
  return await llamar("getWebhookInfo", {});
}
