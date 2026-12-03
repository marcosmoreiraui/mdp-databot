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
export interface RespuestaIA { texto: string; proveedor: string; modelo: string }

const PREDETERMINADOS: Record<string, { base: string; modelos: string[]; claveEnv: string }> = {
  groq: {
    base: "https://api.groq.com/openai/v1",
    modelos: ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "openai/gpt-oss-20b"],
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
        }),
        signal: AbortSignal.timeout(45_000),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        errores.push(`${modelo}: HTTP ${r.status} ${j?.error?.message ?? ""}`.slice(0, 300));
        // 401: clave inválida, no tiene sentido probar otros modelos.
        if (r.status === 401) break;
        continue;
      }
      const texto: string = j?.choices?.[0]?.message?.content ?? "";
      if (!texto.trim()) { errores.push(`${modelo}: respuesta vacía`); continue; }
      return { texto, proveedor: cfg.proveedor, modelo };
    } catch (e) {
      errores.push(`${modelo}: ${String(e)}`.slice(0, 300));
    }
  }
  throw new Error(`La IA no respondió. ${errores.join(" | ")}`);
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
