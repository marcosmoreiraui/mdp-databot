-- MDP Databot: esquema de datos públicos (schema "datos").
-- Todas las cifras que muestra el bot salen de estas tablas.
-- Los comentarios (COMMENT ON) se usan para describirle el esquema a la IA,
-- así que deben ser claros y en español.

create schema if not exists datos;
comment on schema datos is 'Datos públicos de Mar del Plata cargados desde fuentes oficiales. Solo lectura para el bot.';

-- ---------------------------------------------------------------------------
-- Metadatos de fuentes
-- ---------------------------------------------------------------------------
create table if not exists datos.fuentes (
  id                    text primary key,
  nombre                text not null,
  organismo             text not null,
  url                   text not null,
  licencia              text not null,
  descripcion           text not null,
  tablas                text[] not null default '{}',
  cobertura_desde       text,
  cobertura_hasta       text,
  frecuencia            text,
  notas                 text,
  ultima_actualizacion  timestamptz,   -- última vez que el cargador corrió OK
  ultimo_dato_nuevo     timestamptz    -- última vez que entró un período nuevo
);
comment on table datos.fuentes is 'Metadatos de cada fuente: organismo, URL, licencia, cobertura temporal y fecha de última actualización.';

create table if not exists datos.cargas (
  id          bigserial primary key,
  fuente_id   text not null references datos.fuentes(id),
  inicio      timestamptz not null default now(),
  fin         timestamptz,
  estado      text not null default 'en_curso' check (estado in ('en_curso','ok','error','sin_cambios')),
  archivo     text,
  filas       integer,
  periodo_nuevo text,
  detalle     jsonb
);
comment on table datos.cargas is 'Registro de cada corrida de los cargadores (auditoría de actualizaciones).';
create index if not exists cargas_fuente_idx on datos.cargas (fuente_id, inicio desc);

-- ---------------------------------------------------------------------------
-- EPH (INDEC): mercado de trabajo, trimestral
-- ---------------------------------------------------------------------------
create table if not exists datos.eph_tasas (
  area                        text not null,
  tipo_area                   text not null check (tipo_area in ('total','agrupado','region','aglomerado')),
  region                      text,
  anio                        smallint not null,
  trimestre                   smallint not null check (trimestre between 1 and 4),
  periodo                     text not null,
  tasa_actividad              numeric(4,1),
  tasa_empleo                 numeric(4,1),
  tasa_desocupacion           numeric(4,1),
  ocupados_demandantes        numeric(4,1),
  tasa_subocupacion           numeric(4,1),
  subocupacion_demandante     numeric(4,1),
  subocupacion_no_demandante  numeric(4,1),
  archivo_origen              text not null,
  cargado_en                  timestamptz not null default now(),
  primary key (area, anio, trimestre)
);
comment on table datos.eph_tasas is 'EPH-INDEC. Tasas del mercado laboral por trimestre (en %), para el total de 31 aglomerados urbanos, regiones y cada aglomerado. Mar del Plata es area = ''Mar del Plata'' (aglomerado Mar del Plata-Batán). Total país urbano: area = ''Total 31 aglomerados urbanos''. Cobertura: 1er trimestre 2018 en adelante.';
comment on column datos.eph_tasas.area is 'Nombre del área geográfica. Ej: ''Mar del Plata'', ''Total 31 aglomerados urbanos'', ''Gran La Plata'', ''Bahía Blanca-Cerri'', ''Pampeana'' (región).';
comment on column datos.eph_tasas.tipo_area is 'total = Total 31 aglomerados; agrupado = agrupaciones (interior, por tamaño); region = región estadística; aglomerado = aglomerado urbano.';
comment on column datos.eph_tasas.region is 'Región estadística a la que pertenece el aglomerado (Mar del Plata pertenece a Pampeana).';
comment on column datos.eph_tasas.periodo is 'Etiqueta del período, formato ''2T2026'' = segundo trimestre de 2026.';
comment on column datos.eph_tasas.tasa_actividad is 'Tasa de actividad (%): PEA / población total.';
comment on column datos.eph_tasas.tasa_empleo is 'Tasa de empleo (%): ocupados / población total.';
comment on column datos.eph_tasas.tasa_desocupacion is 'Tasa de desocupación o desempleo (%): desocupados / PEA.';
comment on column datos.eph_tasas.ocupados_demandantes is 'Ocupados demandantes de empleo (% de la PEA).';
comment on column datos.eph_tasas.tasa_subocupacion is 'Tasa de subocupación (%).';
comment on column datos.eph_tasas.subocupacion_demandante is 'Subocupación demandante (%).';
comment on column datos.eph_tasas.subocupacion_no_demandante is 'Subocupación no demandante (%).';
create index if not exists eph_tasas_periodo_idx on datos.eph_tasas (anio, trimestre);

-- ---------------------------------------------------------------------------
-- EPH (INDEC): pobreza e indigencia, semestral
-- ---------------------------------------------------------------------------
create table if not exists datos.eph_pobreza (
  area                  text not null,
  tipo_area             text not null check (tipo_area in ('total','agrupado','region','aglomerado')),
  region                text,
  anio                  smallint not null,
  semestre              smallint not null check (semestre in (1,2)),
  periodo               text not null,
  pobreza_hogares       numeric(4,1),
  pobreza_personas      numeric(4,1),
  indigencia_hogares    numeric(4,1),
  indigencia_personas   numeric(4,1),
  archivo_origen        text not null,
  cargado_en            timestamptz not null default now(),
  primary key (area, anio, semestre)
);
comment on table datos.eph_pobreza is 'EPH-INDEC. Incidencia de la pobreza y la indigencia por semestre (en % de hogares y de personas), para el total de 31 aglomerados, regiones y cada aglomerado. Mar del Plata es area = ''Mar del Plata''. Cuando se habla de "pobreza" sin aclarar, usar pobreza_personas (es la cifra que suele citarse). Cobertura: 2do semestre 2016 en adelante.';
comment on column datos.eph_pobreza.periodo is 'Etiqueta del período, formato ''1S2026'' = primer semestre de 2026.';
comment on column datos.eph_pobreza.pobreza_hogares is 'Hogares bajo la línea de pobreza (% de hogares).';
comment on column datos.eph_pobreza.pobreza_personas is 'Personas bajo la línea de pobreza (% de personas). Es la "tasa de pobreza" habitual.';
comment on column datos.eph_pobreza.indigencia_hogares is 'Hogares bajo la línea de indigencia (% de hogares).';
comment on column datos.eph_pobreza.indigencia_personas is 'Personas bajo la línea de indigencia (% de personas).';

-- ---------------------------------------------------------------------------
-- Pesca (Secretaría de Agricultura, Ganadería y Pesca): desembarques
-- ---------------------------------------------------------------------------
create table if not exists datos.pesca_especie_puerto_anual (
  anio            smallint not null,
  puerto          text not null,
  categoria       text not null,
  especie         text not null,
  toneladas       numeric(12,1) not null,
  periodo_desde   date not null,
  periodo_hasta   date not null,
  cifras_al       date,
  anio_completo   boolean not null,
  archivo_origen  text not null,
  cargado_en      timestamptz not null default now(),
  primary key (anio, puerto, categoria, especie)
);
comment on table datos.pesca_especie_puerto_anual is 'Desembarques de capturas marítimas por especie y puerto, total ANUAL en toneladas (2014 en adelante). Fuente oficial vigente del Ministerio; usar esta tabla para cifras anuales por especie. El año en curso es parcial (anio_completo = false). No hay desglose mensual por especie y puerto desde 2020.';
comment on column datos.pesca_especie_puerto_anual.puerto is 'Puerto de desembarque, ej. ''Mar del Plata'', ''Puerto Madryn'', ''Necochea''.';
comment on column datos.pesca_especie_puerto_anual.categoria is 'Peces, Crustáceos o Moluscos.';
comment on column datos.pesca_especie_puerto_anual.especie is 'Especie tal como la publica el Ministerio, ej. ''Merluza hubbsi'', ''Langostino'', ''Calamar Illex'', ''Corvina blanca''.';
comment on column datos.pesca_especie_puerto_anual.periodo_hasta is 'Último día cubierto por el dato (para el año en curso, fecha de corte).';
comment on column datos.pesca_especie_puerto_anual.cifras_al is 'Fecha a la que el Ministerio dice que están actualizadas las cifras.';

create table if not exists datos.pesca_puerto_mensual (
  anio            smallint not null,
  mes             smallint not null check (mes between 1 and 12),
  puerto          text not null,
  provincia       text,
  toneladas       numeric(12,1) not null,
  archivo_origen  text not null,
  cargado_en      timestamptz not null default now(),
  primary key (anio, mes, puerto)
);
comment on table datos.pesca_puerto_mensual is 'Desembarques TOTALES (todas las especies) por puerto y mes, en toneladas (2015 en adelante). Fuente oficial vigente del Ministerio. Para totales mensuales de un puerto usar esta tabla.';

create table if not exists datos.pesca_detalle_2010_2019 (
  anio              smallint not null,
  mes               smallint not null check (mes between 1 and 12),
  puerto            text not null,
  provincia         text,
  flota             text not null,
  categoria         text not null,
  especie           text not null,
  especie_agrupada  text,
  toneladas         numeric(12,3) not null,
  archivo_origen    text not null,
  cargado_en        timestamptz not null default now(),
  primary key (anio, mes, puerto, flota, categoria, especie)
);
comment on table datos.pesca_detalle_2010_2019 is 'Detalle histórico 2010-2019 de desembarques por mes, puerto, flota y especie (toneladas), del catálogo de datos abiertos del Ministerio. Es una versión anterior: sus totales pueden diferir levemente (≈0,5%) de las tablas oficiales vigentes. Usar SOLO para preguntas por especie y mes antes de 2020; para totales anuales preferir pesca_especie_puerto_anual.';

-- ---------------------------------------------------------------------------
-- Clima (Servicio Meteorológico Nacional)
-- ---------------------------------------------------------------------------
create table if not exists datos.clima_diario (
  estacion        text not null,
  fecha           date not null,
  temp_max        numeric(4,1),
  temp_min        numeric(4,1),
  archivo_origen  text not null,
  cargado_en      timestamptz not null default now(),
  primary key (estacion, fecha)
);
comment on table datos.clima_diario is 'SMN. Temperaturas máxima y mínima diarias (°C) por estación. La estación de la ciudad es estacion = ''MAR DEL PLATA AERO''. El SMN publica solo los últimos 365 días; la base acumula desde la primera carga, así que los "récords" son solo dentro del período cargado. NO incluye lluvias.';
comment on column datos.clima_diario.estacion is 'Nombre de la estación SMN en mayúsculas, ej. ''MAR DEL PLATA AERO'', ''AEROPARQUE AERO'', ''BAHIA BLANCA AERO''.';

create table if not exists datos.clima_horario (
  estacion        text not null,
  fecha           date not null,
  hora            smallint not null check (hora between 0 and 23),
  temperatura     numeric(4,1),
  humedad         smallint,
  presion         numeric(6,1),
  viento_dir      smallint,
  viento_vel      smallint,
  archivo_origen  text not null,
  cargado_en      timestamptz not null default now(),
  primary key (estacion, fecha, hora)
);
comment on table datos.clima_horario is 'SMN. Observaciones horarias de MAR DEL PLATA AERO: temperatura (°C), humedad (%), presión a nivel del mar (hPa), dirección (grados) y velocidad del viento (km/h). Hora local (HOA). NO incluye lluvias.';

create table if not exists datos.clima_normales (
  estacion        text not null,
  periodo         text not null,
  variable        text not null,
  unidad          text,
  mes             smallint not null check (mes between 1 and 12),
  valor           numeric(7,1),
  archivo_origen  text not null,
  cargado_en      timestamptz not null default now(),
  primary key (estacion, periodo, variable, mes)
);
comment on table datos.clima_normales is 'SMN. Estadísticas climatológicas normales (promedios mensuales de largo plazo, período 1981-2010) por estación. Única fuente de lluvias de la base: variable = ''Precipitación'' es la lluvia MEDIA mensual (mm), no la lluvia de un año concreto.';
comment on column datos.clima_normales.variable is 'Una de: Temperatura, Temperatura máxima, Temperatura mínima, Humedad relativa, Velocidad del viento, Nubosidad total, Precipitación, Días con precipitación.';

-- Las tablas de datos no se exponen por la API REST pública.
revoke all on schema datos from anon, authenticated;
