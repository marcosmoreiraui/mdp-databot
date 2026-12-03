// Prueba local de los parsers de pesca. Uso: deno run --allow-read scripts/pruebas/probar_pesca.ts <carpeta>
import { decodificarHTML, parsearCSVDetalle, parsearEspeciePuerto, parsearPuertoMes } from "../../supabase/functions/_shared/fuentes/pesca.ts";
const dir = Deno.args[0];
const leer = (f: string) => decodificarHTML(Deno.readFileSync(`${dir}/${f}`));
for (const [f, y] of [["ep2025.html", 2025], ["especie_puerto_2019.html", 2019], ["especie_puerto_2014.html", 2014]] as const) {
  const t0 = performance.now();
  const r = parsearEspeciePuerto(leer(f), y);
  const mdp = r.filter((x) => x.puerto === "Mar del Plata");
  console.log(f, r.length, "filas; MdP total", mdp.reduce((a, b) => a + b.toneladas, 0).toFixed(1), "| puertos:", [...new Set(r.map((x) => x.puerto))].join(", "), `${(performance.now() - t0).toFixed(0)}ms`);
  console.log("  merluza MdP:", mdp.filter((x) => /merluza/i.test(x.especie)).map((x) => `${x.especie}=${x.toneladas}`).join("; "), "| cats:", [...new Set(r.map((x) => x.categoria))].join(","), r[0].periodo_hasta, r[0].cifras_al, r[0].anio_completo);
}
for (const [f, y] of [["puerto_mes_2026.html", 2026], ["puerto_mes_2019.html", 2019], ["puerto_mes_2015.html", 2015]] as const) {
  const r = parsearPuertoMes(leer(f), y);
  const mdp = r.filter((x) => x.puerto === "Mar del Plata");
  console.log(f, r.length, "filas; MdP", mdp.length, "meses total", mdp.reduce((a, b) => a + b.toneladas, 0).toFixed(1), "| puertos:", [...new Set(r.map((x) => x.puerto))].join(", "));
}
const t0 = performance.now();
const d = parsearCSVDetalle(Deno.readFileSync(`${dir}/c2019.csv`), "c2019.csv");
console.log("csv 2019", d.length, "filas", `${(performance.now() - t0).toFixed(0)}ms`, "MdP", d.filter((x) => x.puerto === "Mar del Plata").reduce((a, b) => a + b.toneladas, 0).toFixed(1));
const t1 = performance.now();
const d2 = parsearCSVDetalle(Deno.readFileSync(`${dir}/c2010_2018.csv`), "c2010_2018.csv");
console.log("csv 2010-18", d2.length, "filas", `${(performance.now() - t1).toFixed(0)}ms`, [...new Set(d2.map((x) => x.puerto))].join(", "));
