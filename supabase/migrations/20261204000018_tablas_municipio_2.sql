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
