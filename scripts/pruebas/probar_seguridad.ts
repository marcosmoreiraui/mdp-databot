// Pruebas de las defensas del bot que no requieren base ni IA:
//   deno run -A scripts/pruebas/probar_seguridad.ts
import { validarGrafico, configChart } from "../../supabase/functions/_shared/grafico.ts";
import { elegirTablas, type TablaEsquema, tablaTexto, validarSQL, verificarNumeros, periodoDeFilas } from "../../supabase/functions/_shared/consulta.ts";

let fallas = 0;
const ok = (cond: boolean, msg: string) => { console.log(cond ? "✔" : "✘", msg); if (!cond) fallas++; };

// SQL permitido
for (const q of [
  "select periodo, tasa_desocupacion from datos.eph_tasas where area = 'Mar del Plata' order by anio desc limit 1;",
  "with x as (select * from datos.eph_pobreza) select * from x",
  "select * from datos.pesca_especie_puerto_anual where especie ilike '%update%'", // palabra dentro de un literal
  "-- comentario\nselect 1",
  // cruce entre fuentes con correlación
  "with p as (select anio, sum(toneladas) t from datos.pesca_puerto_mensual where puerto='Mar del Plata' group by anio), d as (select anio, avg(tasa_desocupacion) d from datos.eph_tasas where area='Mar del Plata' group by anio) select p.anio, p.t, d.d, corr(p.t, d.d) over () as correlacion from p join d using (anio) order by p.anio",
]) ok(validarSQL(q).ok, `permitido: ${q.slice(0, 60)}`);

// SQL rechazado
for (const q of [
  "delete from datos.eph_tasas",
  "select 1; drop table datos.eph_tasas",
  "update datos.eph_tasas set tasa_empleo = 0",
  "select * from bot.usuarios",
  "select * from vault.decrypted_secrets",
  "select * from datos.cargas",
  "select pg_sleep(10)",
  "select set_config('role','postgres',false)",
  "with x as (delete from datos.eph_tasas returning *) select * from x",
  "select * into datos.copia from datos.eph_tasas",
  "copy datos.eph_tasas to stdout",
  "select * from pg_catalog.pg_roles",
  "select * from crudo.filas",
  "select d->>'monto' from CRUDO.filas",
]) ok(!validarSQL(q).ok, `rechazado: ${q.slice(0, 60)}`);

// Elección de tablas para el esquema que va a la IA
const t = (nombre: string, texto: string): TablaEsquema => ({
  nombre, nota: texto, cols: [], claves: new Set(texto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\W+/).filter((w) => w.length >= 4).map((w) => w.slice(0, 5))),
});
const catalogo = [
  t("eph_tasas", "eph tasas desempleo desocupacion empleo"),
  t("pesca_puerto_mensual", "pesca puerto desembarques toneladas"),
  t("turismo_arribos", "turismo arribos turistas llegada visitantes"),
  t("nacidos_vivos", "nacidos vivos nacimientos natalidad"),
];
ok(elegirTablas(catalogo, "¿Cuántos turistas llegaron en enero?").includes("turismo_arribos"), "esquema: turistas → turismo_arribos");
ok(!elegirTablas(catalogo, "¿Cuántos turistas llegaron en enero?").includes("eph_tasas"), "esquema: no manda tablas ajenas");
ok(elegirTablas(catalogo, "¿y en 2019? select * from datos.nacidos_vivos")[0] === "nacidos_vivos", "esquema: repregunta usa la tabla del SQL anterior");
ok(elegirTablas(catalogo, "hola").length === 0, "esquema: sin coincidencias no elige nada");

// Verificación de números
const filas = [
  { periodo: "2T2026", area: "Mar del Plata", tasa_desocupacion: 9.9, tasa_actividad: 51.1 },
  { periodo: "2T2026", area: "Total 31 aglomerados urbanos", tasa_desocupacion: 7.9 },
  { anio: 2025, toneladas: 401297.4 },
];
ok(verificarNumeros("En el segundo trimestre de 2026 la desocupación en Mar del Plata fue de 9,9%, frente a 7,9% del total de 31 aglomerados.", filas).length === 0, "texto con cifras de las filas => verificado");
ok(verificarNumeros("Se desembarcaron 401.297,4 toneladas en 2025.", filas).length === 0, "formato argentino con miles");
ok(verificarNumeros("Se desembarcaron 401.297 toneladas.", filas).length === 0, "redondeo a entero");
ok(verificarNumeros("La desocupación fue de 10,2%.", filas).join() === "10,2", "cifra inventada => detectada");
ok(verificarNumeros("La diferencia es de 2,3 puntos.", filas).join() === "2,3", "cálculo no hecho por la base => detectado");

// Período de las filas
ok(periodoDeFilas([{ periodo: "1T2024" }, { periodo: "2T2026" }, { periodo: "4T2025" }]) === "1.º trim. 2024 a 2.º trim. 2026", "período trimestral");
ok(periodoDeFilas([{ fecha: "2026-11-30" }, { fecha: "2026-12-02" }]) === "30/11/2026 y 02/12/2026", "período por fecha");
console.log(tablaTexto(filas.slice(0, 2)));

// Gráfico con dos ejes y rechazo de x repetida
{
  const filas = [{ anio: 2024, t: 366592.3, d: 7.3 }, { anio: 2025, t: 401297.4, d: 7.2 }, { anio: 2023, t: 381372.1, d: 7.4 }];
  const g = validarGrafico({ tipo: "line", x: "anio", y: ["t"], y2: ["d"], unidad: "t", unidad2: "%", titulo: "x" }, filas);
  ok(!!g && g.y2?.[0] === "d", "gráfico: acepta segundo eje");
  const c = configChart(g!, filas, "pie");
  ok(c.data.datasets[1].yAxisID === "y2" && !!(c.options.scales as Record<string, unknown>).y2, "gráfico: dataset en eje derecho");
  ok(validarGrafico({ tipo: "line", x: "anio", y: ["t"], titulo: "x" }, [...filas, { anio: 2025, t: 1, d: 1 }]) === null, "gráfico: rechaza x repetida");
}

ok(periodoDeFilas([{ especie: "Langostino", toneladas_2024: 12170.2, toneladas_2025: 8648.5 }]) === "2024 y 2025", "período: años en nombres de columnas");

if (fallas) { console.error(`${fallas} pruebas fallaron`); Deno.exit(1); }
console.log("Todas las pruebas pasaron.");
