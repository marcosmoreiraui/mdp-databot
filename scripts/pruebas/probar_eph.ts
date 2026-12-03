// Prueba local de los parsers EPH contra archivos descargados.
// Uso: deno run --allow-read scripts/pruebas/probar_eph.ts <carpeta_con_xls>
import { parsearPobreza, parsearTasas, candidatosTasas, candidatosPobreza, historicoTasas } from "../../supabase/functions/_shared/fuentes/eph.ts";
const dir = Deno.args[0];
let total = 0;
for (const e of [...Deno.readDirSync(dir)].map((e) => e.name).sort()) {
  if (!e.startsWith("cuadros_tasas")) continue;
  const t0 = performance.now();
  const filas = parsearTasas(Deno.readFileSync(`${dir}/${e}`), e);
  const mdp = filas.find((f) => f.area === "Mar del Plata")!;
  total += filas.length;
  console.log(e, mdp.periodo, filas.length, "filas", mdp.tasa_actividad, mdp.tasa_empleo, mdp.tasa_desocupacion, `${(performance.now() - t0).toFixed(0)}ms`);
}
console.log("total tasas", total);
const t0 = performance.now();
const p = parsearPobreza(Deno.readFileSync(`${dir}/cuadros_informe_pobreza_09_26.xls`), "cuadros_informe_pobreza_09_26.xls");
console.log("pobreza", p.length, "filas", `${(performance.now() - t0).toFixed(0)}ms`);
console.log(p.filter((f) => f.area === "Mar del Plata").slice(-4));
console.log(p.filter((f) => f.area === "Total 31 aglomerados urbanos").slice(-2));
console.log(new Set(p.map((f) => f.area)).size, "áreas");
console.log(candidatosTasas(new Date("2026-12-03")), candidatosPobreza(new Date("2026-12-03")), historicoTasas(new Date("2026-12-03")).length);
