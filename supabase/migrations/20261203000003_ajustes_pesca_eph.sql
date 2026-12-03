-- Ajustes tras revisar los archivos fuente.

-- En el CSV histórico de pesca una misma especie aparece en varias filas con
-- distinto "especie_agrupada" (ej. Besugo como "otras especies" y como
-- "Variado costero"), así que esa columna forma parte de la clave.
update datos.pesca_detalle_2010_2019 set especie_agrupada = '' where especie_agrupada is null;
alter table datos.pesca_detalle_2010_2019 alter column especie_agrupada set default '';
alter table datos.pesca_detalle_2010_2019 alter column especie_agrupada set not null;
alter table datos.pesca_detalle_2010_2019 drop constraint if exists pesca_detalle_2010_2019_pkey;
alter table datos.pesca_detalle_2010_2019 add primary key (anio, mes, puerto, flota, categoria, especie, especie_agrupada);
comment on table datos.pesca_detalle_2010_2019 is 'Detalle histórico 2010-2019 de desembarques por mes, puerto, flota y especie (toneladas), del catálogo de datos abiertos del Ministerio. Una misma especie puede aparecer en varias filas con distinto especie_agrupada: para el total de una especie hay que SUMAR. Es una versión anterior: sus totales pueden diferir levemente (≈0,5%) de las tablas oficiales vigentes. Usar SOLO para preguntas por especie y mes antes de 2020; para totales anuales preferir pesca_especie_puerto_anual.';

-- INDEC: desde el 3er trimestre de 2013 Batán no forma parte del aglomerado.
comment on table datos.eph_tasas is 'EPH-INDEC. Tasas del mercado laboral por trimestre (en %), para el total de 31 aglomerados urbanos, regiones y cada aglomerado. Mar del Plata es area = ''Mar del Plata'' (desde 2013 el aglomerado EPH no incluye Batán). Total país urbano: area = ''Total 31 aglomerados urbanos''. Cobertura: 1er trimestre 2018 en adelante. La Ciudad de Buenos Aires y los Partidos del GBA son dos filas separadas.';
