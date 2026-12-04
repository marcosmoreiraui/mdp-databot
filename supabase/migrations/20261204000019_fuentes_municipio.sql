-- Una fila en datos.fuentes por conjunto del portal municipal ya armado en
-- datos.*: de acá sale el pie de cada respuesta (fuente, enlace, cobertura).
-- La cobertura se recalcula desde cada tabla.
insert into datos.fuentes (id, grupo, nombre, organismo, url, licencia, descripcion, tablas, frecuencia, notas)
select x.id, 'Municipio', x.nombre, 'Municipalidad de General Pueyrredon',
       'https://datos.mardelplata.gob.ar/?q=dataset/' || x.paquete,
       'Datos abiertos municipales. Citar: "Fuente: Municipalidad de General Pueyrredon, Datos Abiertos".',
       x.descripcion, x.tablas, x.frecuencia, x.notas
from (values
  ('mgp_nacidos_vivos', 'nacidos-vivos', 'Nacidos vivos por sexo y peso al nacer',
   'Nacimientos de madres residentes en el partido por año, sexo y peso al nacer.', array['nacidos_vivos'], 'Anual',
   'Datos de madres residentes en General Pueyrredon.'),
  ('mgp_clubes', 'clubes', 'Clubes del partido',
   'Listado de clubes deportivos y sociales con ubicación.', array['clubes'], 'Sin actualización (relevamiento 2018)', null),
  ('mgp_habilitaciones', 'habilitaciones-comerciales', 'Habilitaciones comerciales',
   'Habilitaciones comerciales otorgadas por rubro.', array['habilitaciones_comerciales'], 'Anual',
   'Una fila por rubro habilitado, no por comercio. Huecos de origen en 2019, 2020 y 2023. El archivo 1955-2018 parece incluir solo comercios vigentes al publicarse.'),
  ('mgp_turismo_arribos', 'arribos-de-turistas', 'Arribos de turistas',
   'Estimación mensual de turistas que llegan a Mar del Plata.', array['turismo_arribos'], 'Mensual',
   'Estimación del Ente Municipal de Turismo. En 2020, de abril a octubre, el valor es 0 por la pandemia.'),
  ('mgp_turismo_ocupacion', 'ocupación-hotelera', 'Ocupación hotelera',
   'Porcentaje de ocupación hotelera mensual por categoría de alojamiento.', array['turismo_ocupacion_hotelera'], 'Mensual',
   'Es un porcentaje: un promedio anual es un promedio simple de meses.'),
  ('mgp_gastos', 'gastos-devengados-mensuales-datos-históricos', 'Gastos devengados mensuales (RAFAM)',
   'Gasto devengado mensual de la administración central por inciso y partida.', array['gastos_municipales'], 'Mensual',
   'Pesos nominales, sin ajustar por inflación. El año en curso está incompleto.')
) as x(id, paquete, nombre, descripcion, tablas, frecuencia, notas)
on conflict (id) do update set
  nombre = excluded.nombre, url = excluded.url, licencia = excluded.licencia, descripcion = excluded.descripcion,
  tablas = excluded.tablas, frecuencia = excluded.frecuencia, notas = excluded.notas, grupo = excluded.grupo;

-- Cobertura y fecha de actualización (la de la última carga cruda del paquete).
create or replace function bot.actualizar_fuentes_municipio()
returns void language plpgsql security definer set search_path to '' as $$
begin
  update datos.fuentes f set cobertura_desde = c.desde, cobertura_hasta = c.hasta
  from (
    select 'mgp_nacidos_vivos' id, min(anio)::text desde, max(anio)::text hasta from datos.nacidos_vivos
    union all select 'mgp_habilitaciones', min(anio)::text, max(anio)::text from datos.habilitaciones_comerciales
    union all select 'mgp_turismo_arribos', min(anio)::text, max(anio)::text from datos.turismo_arribos
    union all select 'mgp_turismo_ocupacion', min(anio)::text, max(anio)::text from datos.turismo_ocupacion_hotelera
    union all select 'mgp_gastos', min(anio)::text, (select max(anio) || '-' || lpad(max(mes)::text, 2, '0')
      from datos.gastos_municipales where devengado <> 0
        and anio = (select max(anio) from datos.gastos_municipales where devengado <> 0)) from datos.gastos_municipales
    union all select 'mgp_clubes', '2018', '2018'
  ) c where f.id = c.id;
  update datos.fuentes f set ultima_actualizacion = r.cuando
  from (
    select 'mgp_' || m.sufijo id, max(r.cargado_en) cuando
    from (values ('nacidos_vivos', 'nacidos-vivos'), ('clubes', 'clubes'), ('habilitaciones', 'habilitaciones-comerciales'),
                 ('turismo_arribos', 'arribos-de-turistas'), ('turismo_ocupacion', 'ocupación-hotelera'),
                 ('gastos', 'gastos-devengados-mensuales-datos-históricos')) m(sufijo, paquete)
    join crudo.recursos r on r.paquete = m.paquete
    group by 1
  ) r where f.id = r.id;
end $$;
revoke all on function bot.actualizar_fuentes_municipio() from public, anon, authenticated;

select bot.actualizar_fuentes_municipio();
