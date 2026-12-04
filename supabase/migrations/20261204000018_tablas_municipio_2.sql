-- Tablas limpias del portal municipal, segunda parte (turismo, salud,
-- seguridad, transporte, ambiente, finanzas). Mismo esquema que la 016:
-- tabla en datos con COMMENT, función bot.armar_<x>() que la arma desde
-- crudo.filas, y bot.armar_municipio() que corre todas.

-- Mes en castellano (Enero, SEPTIEMBRE, setiembre, "ene") a número.
create or replace function bot.mes_numero(t text)
returns int
language sql
immutable
set search_path to ''
as $$
  select case left(lower(translate(btrim(t), 'ÉéÍí', 'eeii')), 3)
    when 'ene' then 1 when 'feb' then 2 when 'mar' then 3 when 'abr' then 4
    when 'may' then 5 when 'jun' then 6 when 'jul' then 7 when 'ago' then 8
    when 'sep' then 9 when 'set' then 9 when 'oct' then 10 when 'nov' then 11 when 'dic' then 12
  end
$$;

-- ---------------------------------------------------------------------------
-- Arribos de turistas
-- ---------------------------------------------------------------------------
create table if not exists datos.turismo_arribos (
  anio      int not null,
  mes       int not null,
  turistas  int,
  primary key (anio, mes)
);
comment on table datos.turismo_arribos is
  'Arribos de turistas a Mar del Plata por mes, 2007-2025 (estimación del Ente Municipal de Turismo). Turismo, turistas, visitantes, llegadas, temporada de verano. Fuente: Municipalidad de General Pueyrredon. En 2020, de abril a octubre, el valor es 0 por la pandemia (no es un dato faltante).';
comment on column datos.turismo_arribos.anio is 'Año';
comment on column datos.turismo_arribos.mes is 'Mes (1-12)';
comment on column datos.turismo_arribos.turistas is 'Cantidad estimada de turistas que llegaron en el mes';

create or replace function bot.armar_turismo_arribos()
returns int language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  delete from datos.turismo_arribos;
  insert into datos.turismo_arribos (anio, mes, turistas)
  select substr(k, 3)::int, bot.mes_numero(d->>'mes'), bot.a_numero(v)::int
  from crudo.filas, jsonb_each_text(d) as e(k, v)
  where paquete = 'arribos-de-turistas' and k ~ '^c_(19|20)\d\d$' and bot.mes_numero(d->>'mes') is not null
    and bot.a_numero(v) is not null;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Ocupación hotelera
-- ---------------------------------------------------------------------------
create table if not exists datos.turismo_ocupacion_hotelera (
  anio          int  not null,
  mes           int  not null,
  categoria     text not null,
  ocupacion_pct numeric,
  primary key (anio, mes, categoria)
);
comment on table datos.turismo_ocupacion_hotelera is
  'Porcentaje de ocupación hotelera en Mar del Plata por mes y categoría de alojamiento, 2007-2025. Turismo, hoteles, plazas, alojamiento, temporada. Fuente: Municipalidad de General Pueyrredon (Ente de Turismo). Es un porcentaje: no sumar categorías ni meses; para un año usar avg() y aclarar que es un promedio simple de meses.';
comment on column datos.turismo_ocupacion_hotelera.anio is 'Año';
comment on column datos.turismo_ocupacion_hotelera.mes is 'Mes (1-12)';
comment on column datos.turismo_ocupacion_hotelera.categoria is 'Categoría tal como la publica el municipio (ej. 5 estrellas, 4 estrellas, Apart Hotel, Promedio). Explorar con SELECT DISTINCT';
comment on column datos.turismo_ocupacion_hotelera.ocupacion_pct is 'Ocupación en % (0 a 100)';

create or replace function bot.armar_turismo_ocupacion()
returns int language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  delete from datos.turismo_ocupacion_hotelera;
  insert into datos.turismo_ocupacion_hotelera (anio, mes, categoria, ocupacion_pct)
  select distinct on (1, 2, 3)
         coalesce(substring(recurso from '(?:19|20)\d\d'), substring(r.url from '(?:19|20)\d\d'))::int,
         bot.mes_numero(k), btrim(coalesce(d->>'categoria', d->>'categoria_2', d->>'tipo')),
         bot.a_numero(replace(v, '%', ''))
  from crudo.filas f join crudo.recursos r using (paquete, recurso)
  cross join lateral jsonb_each_text(f.d) as e(k, v)
  where paquete = 'ocupación-hotelera' and bot.mes_numero(k) is not null
    and btrim(coalesce(d->>'categoria', d->>'categoria_2', d->>'tipo', '')) <> ''
    and bot.a_numero(replace(v, '%', '')) is not null
  order by 1, 2, 3;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Gastos devengados mensuales (RAFAM, objeto del gasto)
-- ---------------------------------------------------------------------------
create table if not exists datos.gastos_municipales (
  anio            int  not null,
  mes             int  not null,
  inciso          int  not null,
  inciso_nombre   text,
  partida         int  not null,
  partida_nombre  text,
  devengado       numeric,
  primary key (anio, mes, inciso, partida)
);
comment on table datos.gastos_municipales is
  'Gasto devengado mensual de la Municipalidad de General Pueyrredon (administración central) por objeto del gasto: inciso y partida principal, 2006 a noviembre de 2026. Presupuesto, gasto público, sueldos, personal, obras, transferencias, deuda, publicidad. En PESOS NOMINALES, sin ajustar por inflación: no comparar montos entre años como si fueran reales, mejor comparar la participación de cada inciso en el total del año. Los meses tienen ajustes (montos negativos, meses en cero) y aguinaldos: comparar sumas anuales. El año en curso está incompleto.';
comment on column datos.gastos_municipales.anio is 'Año';
comment on column datos.gastos_municipales.mes is 'Mes (1-12)';
comment on column datos.gastos_municipales.inciso is 'Inciso RAFAM: 1 personal, 2 bienes de consumo, 3 servicios no personales, 4 bienes de uso (obras y equipamiento), 5 transferencias, 6 activos financieros, 7 deuda, 8 otros, 9 figurativos';
comment on column datos.gastos_municipales.inciso_nombre is 'Nombre del inciso';
comment on column datos.gastos_municipales.partida is 'Partida principal dentro del inciso';
comment on column datos.gastos_municipales.partida_nombre is 'Nombre de la partida (ej. Personal permanente, Publicidad y propaganda, Construcciones)';
comment on column datos.gastos_municipales.devengado is 'Monto devengado en el mes, en pesos corrientes';

create or replace function bot.armar_gastos()
returns int language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  delete from datos.gastos_municipales;
  with incisos as (
    select distinct on (num) num, nombre from (
      select substring(d->>'inciso' from '^\s*(\d+)')::int num,
             btrim(substring(d->>'inciso' from '^\s*\d+\s*-\s*(.*)$')) nombre
      from crudo.filas where paquete = 'gastos-devengados-mensuales-datos-históricos' and recurso ~* 'clasificador'
    ) x where num is not null and nombre is not null order by num
  )
  insert into datos.gastos_municipales (anio, mes, inciso, inciso_nombre, partida, partida_nombre, devengado)
  select substring(k from 3 for 4)::int, substring(k from 8 for 2)::int,
         (d->>'inciso')::int, upper(left(i.nombre, 1)) || lower(substr(i.nombre, 2)),
         (d->>'par_prin')::int, upper(left(btrim(d->>'denominacion'), 1)) || substr(btrim(d->>'denominacion'), 2),
         coalesce(bot.a_numero(v), case when btrim(v) = '-' then 0 end)
  from crudo.filas f
  cross join lateral jsonb_each_text(f.d) as e(k, v)
  left join incisos i on i.num::text = f.d->>'inciso'
  where f.paquete = 'gastos-devengados-mensuales-datos-históricos' and f.recurso ~* 'devengados'
    and k ~ '^c_\d{4}_\d{2}$' and d->>'inciso' ~ '^\d+$' and d->>'par_prin' ~ '^\d+$';
  get diagnostics n = row_count;
  return n;
end $$;
