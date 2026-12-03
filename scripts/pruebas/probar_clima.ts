// Prueba local de los parsers del SMN: compara el corte por columnas con un
// split por espacios en las líneas completas (donde ambos deben coincidir).
import { parsearHorario, parsearNormales, parsearRegistro365, textoSMN } from "../../supabase/functions/_shared/fuentes/clima.ts";
const dir = Deno.args[0];
const reg = textoSMN(Deno.readFileSync(`${dir}/x_regtemp/registro_temperatura365d_smn.txt`));
const d = parsearRegistro365(reg, "registro_temperatura365d_smn.txt");
let ok = 0, mal = 0;
for (const l of reg.split(/\r?\n/)) {
  const t = l.trim().split(/\s+/);
  if (t.length < 4 || !/^\d{8}$/.test(t[0]) || !/^-?\d+\.\d$/.test(t[1]) || !/^-?\d+\.\d$/.test(t[2])) continue;
  const f = `${t[0].slice(4)}-${t[0].slice(2, 4)}-${t[0].slice(0, 2)}`;
  const est = t.slice(3).join(" ");
  const x = d.find((r) => r.fecha === f && r.estacion === est);
  if (x && x.temp_max === Number(t[1]) && x.temp_min === Number(t[2])) ok++; else mal++;
}
const mdp = d.filter((r) => r.estacion === "MAR DEL PLATA AERO");
console.log("365d:", d.length, "filas,", new Set(d.map((r) => r.estacion)).size, "estaciones; coinciden", ok, "difieren", mal);
console.log("MdP:", mdp.length, "días", mdp.at(-1)?.fecha, "→", mdp[0]?.fecha, "con faltantes:", mdp.filter((r) => r.temp_max === null || r.temp_min === null).length);
console.log("ej. con un faltante:", d.filter((r) => (r.temp_max === null) !== (r.temp_min === null)).slice(0, 3));
for (const arch of ["observaciones_datohorario20261202.txt", "observaciones_datohorario20251203.txt", "observaciones_datohorario20251101.txt"]) {
const hor = textoSMN(Deno.readFileSync(`${dir}/${arch}`));
const h = parsearHorario(hor, arch);
let ok2 = 0, mal2 = 0;
for (const l of hor.split(/\r?\n/)) {
  const t = l.trim().split(/\s+/);
  if (t.length !== 11 || t.slice(7).join(" ") !== "MAR DEL PLATA AERO") continue;
  const x = h.find((r) => r.hora === Number(t[1]));
  if (x && x.temperatura === Number(t[2]) && x.humedad === Number(t[3]) && x.presion === Number(t[4]) && x.viento_dir === Number(t[5]) && x.viento_vel === Number(t[6])) ok2++; else { mal2++; console.log("DIF", l, x); }
}
console.log("horario MdP:", h.length, "horas; coinciden", ok2, "difieren", mal2);
console.log(h.slice(0, 1));
// Otras estaciones con faltantes: no deben romper.
const todas = [...new Set(hor.split(/\r?\n/).slice(2).map((l) => l.slice(47).trim()).filter(Boolean))];
let filas = 0, errores = 0; for (const e of todas) { try { filas += parsearHorario(hor, arch, e).length; } catch { errores++; } }
console.log("todas las estaciones:", todas.length, filas, "filas;", errores, "nombres mal recortados por la prueba");
}
const n = parsearNormales(textoSMN(Deno.readFileSync(`${dir}/normales_raw.txt`)), "estadisticas.txt");
console.log("normales:", n.length, "filas", new Set(n.map((x) => x.estacion)).size, "estaciones;", n.filter((x) => x.estacion === "MAR DEL PLATA AERO" && x.variable === "Precipitación").map((x) => x.valor).join(" "));
