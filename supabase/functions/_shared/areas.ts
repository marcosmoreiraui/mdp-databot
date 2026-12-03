// Nombres canónicos de áreas geográficas de la EPH y su región.
// INDEC escribe el mismo aglomerado de formas distintas según el archivo
// ("Bahía Blanca-Cerri", "Bahía Blanca - Cerri (2)"); acá se unifican.
import { clave, limpiarNombre } from "./util.ts";

type TipoArea = "total" | "agrupado" | "region" | "aglomerado";

const REGIONES: Record<string, string[]> = {
  "Gran Buenos Aires": ["Ciudad Autónoma de Buenos Aires", "Partidos del Gran Buenos Aires"],
  "Cuyo": ["Gran Mendoza", "Gran San Juan", "Gran San Luis"],
  "Noreste": ["Corrientes", "Formosa", "Gran Resistencia", "Posadas"],
  "Noroeste": [
    "Gran Catamarca", "Gran Tucumán-Tafí Viejo", "Jujuy-Palpalá", "La Rioja", "Salta",
    "Santiago del Estero-La Banda",
  ],
  "Pampeana": [
    "Bahía Blanca-Cerri", "Concordia", "Gran Córdoba", "Gran La Plata", "Gran Rosario",
    "Gran Paraná", "Gran Santa Fe", "Mar del Plata", "Río Cuarto", "Santa Rosa-Toay",
    "San Nicolás-Villa Constitución",
  ],
  "Patagonia": [
    "Comodoro Rivadavia-Rada Tilly", "Neuquén-Plottier", "Río Gallegos", "Ushuaia-Río Grande",
    "Rawson-Trelew", "Viedma-Carmen de Patagones",
  ],
};

const AGRUPADOS = [
  "Aglomerados del interior",
  "Total aglomerados de 500.000 y más habitantes",
  "Total aglomerados de menos de 500.000 habitantes",
];

export const TOTAL = "Total 31 aglomerados urbanos";

interface Area { nombre: string; tipo: TipoArea; region: string | null }

const CATALOGO = new Map<string, Area>();
CATALOGO.set(clave(TOTAL), { nombre: TOTAL, tipo: "total", region: null });
for (const a of AGRUPADOS) CATALOGO.set(clave(a), { nombre: a, tipo: "agrupado", region: null });
for (const [region, aglos] of Object.entries(REGIONES)) {
  CATALOGO.set(clave(region), { nombre: region, tipo: "region", region: null });
  for (const a of aglos) CATALOGO.set(clave(a), { nombre: a, tipo: "aglomerado", region });
}
// Alias usados en algunos archivos.
const ALIAS: Record<string, string> = {
  "partidosdelgba": "Partidos del Gran Buenos Aires",
  "sanluiselchorrillo": "Gran San Luis",
  "regiongranbuenosaires": "Gran Buenos Aires",
  "regioncuyo": "Cuyo",
  "regionnoreste": "Noreste",
  "regionnordeste": "Noreste",
  "regionnoroeste": "Noroeste",
  "regionpampeana": "Pampeana",
  "regionpatagonia": "Patagonia",
  "aglomeradosdelinteriordelpais": "Aglomerados del interior",
};

/** Devuelve el área canónica o null si el texto no es un área conocida. */
export function areaCanonica(texto: string): Area | null {
  const k = clave(limpiarNombre(texto));
  if (CATALOGO.has(k)) return CATALOGO.get(k)!;
  if (ALIAS[k]) return CATALOGO.get(clave(ALIAS[k]))!;
  return null;
}

export const CANTIDAD_AGLOMERADOS = Object.values(REGIONES).flat().length; // 31
