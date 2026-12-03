// Gráficos PNG con QuickChart (Chart.js renderizado en el servidor, gratis y
// sin clave). Se puede apuntar a una instancia propia con QUICKCHART_URL.
// Los valores del gráfico salen SOLO de las filas de la base.
import type { Fila } from "./consulta.ts";

export interface PedidoGrafico {
  tipo: "line" | "bar";
  x: string;              // columna del eje X (período, año, mes, área…)
  y: string[];            // columnas numéricas (formato ancho)
  serie?: string | null;  // columna que separa series (formato largo)
  titulo: string;
  unidad?: string | null;
  y2?: string[];          // columnas en un 2.º eje (derecha), para cruzar unidades distintas
  unidad2?: string | null;
}

const COLORES = ["#1f77b4", "#d62728", "#2ca02c", "#ff7f0e", "#9467bd", "#8c564b", "#17becf", "#7f7f7f"];

/** Valida el pedido contra las filas reales; devuelve null si no tiene sentido graficar. */
export function validarGrafico(p: Partial<PedidoGrafico> | null | undefined, filas: Fila[]): PedidoGrafico | null {
  if (!p || !filas.length || filas.length < 2) return null;
  const cols = Object.keys(filas[0]);
  if (!p.x || !cols.includes(p.x)) return null;
  const y = (Array.isArray(p.y) ? p.y : p.y ? [p.y as unknown as string] : []).filter((c) =>
    cols.includes(c) && filas.some((f) => typeof f[c] === "number")
  );
  if (!y.length) return null;
  const serie = p.serie && cols.includes(p.serie) ? p.serie : null;
  if (serie && y.length > 1) return null;
  const y2 = serie ? [] : (Array.isArray(p.y2) ? p.y2 : []).filter((c) =>
    cols.includes(c) && !y.includes(c) && filas.some((f) => typeof f[c] === "number")
  );
  // Gráfico de categorías (x repetida) no tiene sentido: una etiqueta, un valor.
  if (!serie && new Set(filas.map((f) => String(f[p.x!]))).size < filas.length) return null;
  return {
    tipo: p.tipo === "bar" ? "bar" : "line",
    x: p.x, y, serie,
    titulo: String(p.titulo ?? "").slice(0, 120),
    unidad: p.unidad ? String(p.unidad).slice(0, 20) : null,
    ...(y2.length ? { y2, unidad2: p.unidad2 ? String(p.unidad2).slice(0, 20) : null } : {}),
  };
}

export function configChart(p: PedidoGrafico, filas: Fila[], pie: string) {
  const etiquetas = [...new Set(filas.map((f) => String(f[p.x])))];
  let datasets;
  if (p.serie) {
    const series = [...new Set(filas.map((f) => String(f[p.serie!])))].slice(0, 8);
    datasets = series.map((s, i) => ({
      label: s,
      data: etiquetas.map((e) => {
        const f = filas.find((r) => String(r[p.x]) === e && String(r[p.serie!]) === s);
        return typeof f?.[p.y[0]] === "number" ? f[p.y[0]] : null;
      }),
      borderColor: COLORES[i], backgroundColor: COLORES[i], fill: false, spanGaps: true,
    }));
  } else {
    const y2 = p.y2 ?? [];
    datasets = [...p.y, ...y2].slice(0, 8).map((c, i) => ({
      label: c.replace(/_/g, " ") + (y2.includes(c) && p.unidad2 ? ` (${p.unidad2}, eje der.)` : ""),
      data: etiquetas.map((e) => {
        const f = filas.find((r) => String(r[p.x]) === e);
        return typeof f?.[c] === "number" ? f[c] : null;
      }),
      yAxisID: y2.includes(c) ? "y2" : "y",
      borderColor: COLORES[i], backgroundColor: COLORES[i], fill: false, spanGaps: true,
    }));
  }
  // deno-lint-ignore no-explicit-any
  const scales: any = { y: { title: { display: !!p.unidad, text: p.unidad ?? "" } } };
  if (p.y2?.length) {
    scales.y2 = { position: "right", grid: { drawOnChartArea: false }, title: { display: !!p.unidad2, text: p.unidad2 ?? "" } };
  }
  return {
    type: p.tipo,
    data: { labels: etiquetas, datasets },
    options: {
      plugins: {
        title: { display: true, text: p.titulo, font: { size: 16 } },
        subtitle: { display: true, text: pie, position: "bottom", font: { size: 10 } },
        legend: { display: datasets.length > 1 },
      },
      scales,
      elements: { point: { radius: etiquetas.length > 40 ? 0 : 3 } },
    },
  };
}

export async function renderizarGrafico(p: PedidoGrafico, filas: Fila[], pie: string): Promise<Uint8Array> {
  const base = (Deno.env.get("QUICKCHART_URL") ?? "https://quickchart.io").replace(/\/$/, "");
  const r = await fetch(`${base}/chart`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      version: "4", width: 900, height: 500, devicePixelRatio: 1.5, format: "png",
      backgroundColor: "white", chart: configChart(p, filas, pie),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`QuickChart HTTP ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}
