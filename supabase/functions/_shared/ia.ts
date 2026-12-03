// Capa de IA intercambiable. Cualquier proveedor con API compatible con OpenAI
// (/chat/completions) sirve: Groq (por defecto), OpenRouter, Together, Ollama,
// OpenAI, etc. Se configura con secrets de Supabase, sin tocar código:
//
//   IA_PROVEEDOR   nombre para auditoría y valores por defecto (groq)
//   IA_BASE_URL    ej. https://api.groq.com/openai/v1
//   IA_API_KEY     clave del proveedor (para Groq también sirve GROQ_API_KEY)
//   IA_MODELOS     lista separada por comas; si uno falla (cupo, modelo dado
//                  de baja) se prueba el siguiente
//
// La IA NUNCA aporta números: solo traduce la pregunta a SQL y redacta la
// respuesta a partir de las filas que devolvió la base.

export interface Mensaje { role: "system" | "user" | "assistant"; content: string }
export interface RespuestaIA { texto: string; proveedor: string; modelo: string; cortada: boolean }

const PREDETERMINADOS: Record<string, { base: string; modelos: string[]; claveEnv: string }> = {
  groq: {
    base: "https://api.groq.com/openai/v1",
    modelos: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    claveEnv: "GROQ_API_KEY",
  },
  openrouter: { base: "https://openrouter.ai/api/v1", modelos: [], claveEnv: "OPENROUTER_API_KEY" },
  openai: { base: "https://api.openai.com/v1", modelos: ["gpt-4o-mini"], claveEnv: "OPENAI_API_KEY" },
};

export function configuracionIA() {
  const proveedor = (Deno.env.get("IA_PROVEEDOR") ?? "groq").toLowerCase();
  const pre = PREDETERMINADOS[proveedor];
  const base = (Deno.env.get("IA_BASE_URL") ?? pre?.base ?? "").replace(/\/$/, "");
  const clave = Deno.env.get("IA_API_KEY") ?? (pre ? Deno.env.get(pre.claveEnv) : undefined) ?? "";
  const modelos = (Deno.env.get("IA_MODELOS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return { proveedor, base, clave, modelos: modelos.length ? modelos : pre?.modelos ?? [] };
}

/** Pide una respuesta al modelo. Con json=true exige un objeto JSON. */
export async function completar(
  mensajes: Mensaje[],
  op: { json?: boolean; temperatura?: number; maxTokens?: number } = {},
): Promise<RespuestaIA> {
  const cfg = configuracionIA();
  if (!cfg.base) throw new Error(`Proveedor de IA "${cfg.proveedor}" sin IA_BASE_URL`);
  if (!cfg.clave) throw new Error("Falta la clave de la IA (secret GROQ_API_KEY o IA_API_KEY)");
  if (!cfg.modelos.length) throw new Error("Falta IA_MODELOS");
  const errores: string[] = [];
  for (const modelo of cfg.modelos) {
   // Un reintento por modelo si el proveedor pide esperar (429, cupo por minuto).
   for (let intento = 0; intento < 2; intento++) {
    try {
      const r = await fetch(`${cfg.base}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.clave}` },
        body: JSON.stringify({
          model: modelo,
          messages: mensajes,
          temperature: op.temperatura ?? 0,
          max_tokens: op.maxTokens ?? 1200,
          ...(op.json ? { response_format: { type: "json_object" } } : {}),
          // Modelos con razonamiento: poco esfuerzo alcanza y ahorra cupo de tokens.
          ...(/gpt-oss/.test(modelo) ? { reasoning_effort: "low" } : {}),
        }),
        signal: AbortSignal.timeout(45_000),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        const msg: string = j?.error?.message ?? "";
        errores.push(`${modelo}: HTTP ${r.status} ${msg}`.slice(0, 200));
        // 401: clave inválida, no tiene sentido probar otros modelos.
        if (r.status === 401) throw new Error(`La IA rechazó la clave (401). ${msg}`);
        if (r.status === 429 && intento === 0) {
          const seg = Number(r.headers.get("retry-after") ?? msg.match(/try again in ([\d.]+)s/)?.[1] ?? 5);
          if (seg <= 20) { await new Promise((res) => setTimeout(res, Math.ceil(seg * 1000) + 300)); continue; }
        }
        break; // probar el siguiente modelo
      }
      const texto: string = j?.choices?.[0]?.message?.content ?? "";
      if (!texto.trim()) { errores.push(`${modelo}: respuesta vacía`); break; }
      // "length": se cortó por max_tokens; quien llama decide qué hacer.
      const cortada = j?.choices?.[0]?.finish_reason === "length";
      return { texto, proveedor: cfg.proveedor, modelo, cortada };
    } catch (e) {
      if (String(e).includes("401")) throw e;
      errores.push(`${modelo}: ${String(e)}`.slice(0, 200));
      break;
    }
   }
  }
  throw new Error(`La IA no respondió. ${errores.join(" | ")}`);
}

/** Modelos que ofrece el proveedor (para elegir IA_MODELOS). */
export async function listarModelos(): Promise<string[]> {
  const cfg = configuracionIA();
  const r = await fetch(`${cfg.base}/models`, { headers: { Authorization: `Bearer ${cfg.clave}` }, signal: AbortSignal.timeout(20_000) });
  const j = await r.json().catch(() => ({}));
  return (j?.data ?? []).map((m: { id: string }) => m.id).sort();
}

/** Extrae el primer objeto JSON de un texto (por si el modelo agrega texto alrededor). */
export function leerJSON<T = Record<string, unknown>>(texto: string): T {
  const limpio = texto.replace(/```(?:json)?/g, "").trim();
  try {
    return JSON.parse(limpio);
  } catch {
    const i = limpio.indexOf("{");
    const f = limpio.lastIndexOf("}");
    if (i >= 0 && f > i) return JSON.parse(limpio.slice(i, f + 1));
    throw new Error("La IA no devolvió JSON válido");
  }
}
