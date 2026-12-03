"""Verificación independiente: lee los archivos ORIGINALES de cada fuente con
Python (sin usar los parsers del bot) e imprime cifras de control para
compararlas con la base.

    pip install xlrd
    python scripts/verificar_fuentes.py

Compará la salida con:
    select tasa_desocupacion from datos.eph_tasas where area='Mar del Plata' and periodo='1T2018';
    select pobreza_personas from datos.eph_pobreza where area='Mar del Plata' and periodo='1S2026';
    select sum(toneladas) from datos.pesca_puerto_mensual where puerto='Mar del Plata' and anio=2025;
    select valor from datos.clima_normales where estacion='MAR DEL PLATA AERO' and variable='Precipitación' order by mes;
"""
import html, re, unicodedata, urllib.request
import xlrd

UA = {"User-Agent": "Mozilla/5.0 (compatible; MDP-Databot/1.0)"}
INDEC = "https://www.indec.gob.ar/ftp/cuadros/sociedad/"


def bajar(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90).read()


def norm(s):
    return unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()


def eph_mdp_desocupacion(archivo):
    wb = xlrd.open_workbook(file_contents=bajar(INDEC + archivo))
    for sh in wb.sheets():
        if "areas geograficas" in norm(sh.cell_value(0, 0)):
            hdr = next(r for r in range(sh.nrows) if norm(sh.cell_value(r, 1)).strip() == "actividad")
            col = next(c for c in range(sh.ncols) if norm(sh.cell_value(hdr, c)).strip() == "desocupacion")
            for r in range(hdr, sh.nrows):
                if norm(sh.cell_value(r, 0)).startswith("mar del plata"):
                    return sh.cell_value(0, 0).split(".")[-1].strip() or sh.cell_value(0, 0), round(sh.cell_value(r, col), 1)


def pobreza_mdp(archivo):
    wb = xlrd.open_workbook(file_contents=bajar(INDEC + archivo))
    for sh in wb.sheets():
        if norm(sh.cell_value(0, 0)).replace(" ", "").startswith("cuadro4.3"):
            for r in range(sh.nrows):
                if norm(sh.cell_value(r, 0)).startswith("mar del plata"):
                    fila = [v for v in sh.row_values(r)[1:] if isinstance(v, float)]
                    return round(fila[-1], 1)  # última columna = personas, último semestre


def pesca_total_mdp(anio):
    url = f"https://www.magyp.gob.ar/sitio/areas/pesca_maritima/desembarques/lectura.php?imp=1&tabla=puerto_mes_{anio}"
    t = bajar(url).decode("utf-8", "replace")
    meses = None
    for tr in re.findall(r"<tr.*?</tr>", t, re.S | re.I):
        celdas = [html.unescape(re.sub(r"<[^>]+>", "", c)).strip() for c in re.findall(r"<t[dh].*?</t[dh]>", tr, re.S | re.I)]
        if celdas and norm(celdas[0]).strip() == "puerto":
            meses = celdas
        if celdas and norm(celdas[0]).strip() == "mar del plata":
            num = lambda x: float(x.replace(".", "").replace(",", ".")) if x and x != "-" else 0.0
            # Algunos años publican columna "Total"; otros no: se suman los 12 meses.
            idx = [i for i, h in enumerate(meses) if norm(h) not in ("puerto", "total")]
            publicado = celdas[meses.index("Total")] if "Total" in meses else "(sin columna Total)"
            return f"suma de meses = {round(sum(num(celdas[i]) for i in idx), 1)}; total publicado = {publicado}"


def normales_precip_mdp():
    t = bajar("https://ssl.smn.gob.ar/dpd/descarga_opendata.php?file=observaciones/estadisticas.txt").decode("latin1")
    for l in t.splitlines():
        c = l.split("\t")
        if len(c) > 13 and c[0].strip() == "MAR DEL PLATA AERO" and norm(c[1]).startswith("precipitacion"):
            return " ".join(x.strip() for x in c[2:14])


if __name__ == "__main__":
    print("EPH 1T2018 Mar del Plata, desocupación:", eph_mdp_desocupacion("cuadros_tasas_indicadores_eph_06_18.xls"))
    print("EPH 2T2026 Mar del Plata, desocupación:", eph_mdp_desocupacion("cuadros_tasas_indicadores_eph_09_26.xls"))
    print("Pobreza 1S2026 Mar del Plata (% personas):", pobreza_mdp("cuadros_informe_pobreza_09_26.xls"))
    print("Desembarques 2025 puerto Mar del Plata (t, total oficial):", pesca_total_mdp(2025))
    print("Desembarques 2019 puerto Mar del Plata (t, total oficial):", pesca_total_mdp(2019))
    print("Precipitación normal 1981-2010 Mar del Plata Aero (mm, ene-dic):", normales_precip_mdp())
