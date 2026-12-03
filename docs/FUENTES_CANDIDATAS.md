# Fuentes candidatas (relevamiento 3/12/2026)

Descargas verificadas desde la base con `net.http_get`. El contenedor de desarrollo no llega a hosts de gobierno.
General Pueyrredon = código INDEC **06357**. En algunos archivos aparece como `6357`.

## Portal municipal (datos.mardelplata.gob.ar, DKAN)
- API: `/?q=api/3/action/package_show&id=<id>`. Los ids con tildes van codificados.
  - **Responde 400 a las Edge Functions**, así que se consulta desde la base: `bot.listar_paquete()`.
  - Los archivos de `/sites/default/files/` se bajan bien desde la función.
- CSV en Latin-1 o UTF-8, separados con `;` o `,`. El formato cambia según el año.
- Primera tanda (ids verificados con `package_list`; un id inexistente devuelve una página HTML con estado 200):
  - nacidos-vivos
  - habilitaciones-comerciales (formatos distintos en 2025, 2022-24, 2020 y 1955-2019)
  - clubes (lista 2018)
  - gastos-devengados-mensuales-datos-históricos (columnas por mes, pesos nominales; no hay paquete `clasificador-gastos` aparte)
  - recursos-percibidos-mensuales-datos-históricos
  - arribos-de-turistas (formato ancho: un mes por fila, un año por columna)
  - ocupación-hotelera, procedencia-de-turistas, gasto-turístico, turismo-en-fines-de-semana-largo
  - mortalidad-infantil, partos-y-cesáreas
  - estadísticas-criminales, violencia-de-género-y-femicidios
  - parque-automotor, inscripciones-iniciales-de-autos, robos-y-recuperos-de-autos
  - pauta-publicitaria-oficial
  - zoonosis-castraciones
  - calidad-recreativa-de-playas
  - centro-de-atención-al-vecino-llamados-al-147
  - sube-transacciones-diarias
  - pasajeros-del-aeropuerto-astor-piazzolla
  - residuos-recuperados
- Evitar planta-de-personal (datos personales); si se usa, solo agregada.

## Provincia (catalogo.datos.gba.gob.ar, CKAN, CC-BY 4.0)
El cargador filtra las filas de General Pueyrredon.
| Dataset | Notas |
|---|---|
| nacidos-vivos (2005-2024) | `anio,municipio_nombre,municipio_id,sexo,intervalo_peso,nacidos_cantidad`. GP pasó de 10.164 nacimientos (2005) a 5.232 (2024). |
| transferencias-municipios (2010 a 7/2026) | `anio,mes,municipio_id,municipio_nombre,concepto,monto` |
| evolucion-unidades-servicio-y-matricula-municipios-2015_2025 | escuelas, matrícula, docentes |
| matrimonios_mensuales_012020_112026 | separado con `;` |
| toneladas-movilizadas (puerto, 2023 a 3/2026) | `nombre_puerto="Mar Del Plata"` |
| elecciones-nacionales-2015-2023 | por municipio |
| defunciones-generales-edad-2020_2024 | ZIP |

## Nacionales
- **SNIC delitos por departamento**: `https://cloud-snic.minseg.gob.ar/Bases/SNIC/snic-departamentos-anual.csv`
  - Separado con `;`, coma decimal, 70 MB.
  - Filtrar `departamento_id="06357"`.
  - 2000-2025.
- **DNRPA patentamientos mensuales**: datos.jus.gob.ar.
  - Un CSV por mes.
  - Filtrar `registro_seccional_descripcion LIKE 'MAR DEL PLATA%'`.
- **CEP XXI establecimientos por departamento y CLAE6**: `https://cdn.produccion.gob.ar/cdn-cep/establecimientos-productivos/Datos_por_departamento_y_actividad.csv`. Solo 2021 y 2022.
- **CEP XXI puestos y salarios**: mensual, con datos hasta 11/2023.
- No responden desde Supabase:
  - datos.energia.gob.ar (combustibles)
  - datos.salud.gob.ar (dengue)
  - Overpass (clubes en OpenStreetMap)

## Sin fuente abierta estructurada
- Gasto municipal por finalidad: está solo en PDF.
- Precio de carpas: hay que relevarlo a mano.
- Nacionalidades: Censo 2022, por REDATAM; se carga a mano una vez.
- Nivel de inglés: EF EPI publica MdP 597 (2025) y 602 (2026); se carga a mano.
