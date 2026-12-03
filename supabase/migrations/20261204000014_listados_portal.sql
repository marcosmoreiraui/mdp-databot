-- Listado de recursos de un paquete del portal, hecho desde la base con pg_net.
-- El API del portal municipal responde 400 a las Edge Functions (los archivos
-- sí se bajan bien), así que el package_show se pide desde acá y cada CSV
-- se encola como trabajo "municipio_recurso" para la función cargar-municipio.

create table if not exists crudo.listados (
  id          bigserial primary key,
  portal      text not null default 'mgp' check (portal in ('mgp', 'pba')),
  paquete     text not null,
  solo        text,                       -- regex opcional sobre nombre/URL del recurso
  forzar      boolean not null default false,
  request_id  bigint,
  estado      text not null default 'enviado',  -- enviado | ok | error
  detalle     text,
  creado_en   timestamptz not null default now()
);
revoke all on crudo.listados from public, anon, authenticated;
revoke all on sequence crudo.listados_id_seq from public, anon, authenticated;

-- Codifica en UTF-8 %XX todo lo que no sea letra ASCII, dígito o - _ . ~ (los ids del portal llevan tildes).
create or replace function bot.codificar_url(t text)
returns text
language sql
immutable
set search_path to ''
as $$
  select string_agg(
    case when c ~ '^[A-Za-z0-9._~-]$' then c
         else (select string_agg('%' || upper(lpad(to_hex(get_byte(b, i)), 2, '0')), '')
               from (select convert_to(c, 'UTF8') b) x, generate_series(0, length(convert_to(c, 'UTF8')) - 1) i)
    end, '' order by ord)
  from regexp_split_to_table(t, '') with ordinality as s(c, ord)
$$;

-- Pide el package_show; bot.procesar_listados() encola los CSV cuando llega la respuesta.
create or replace function bot.listar_paquete(p_paquete text, p_portal text default 'mgp',
                                              p_solo text default null, p_forzar boolean default false)
returns bigint
language plpgsql
security definer
set search_path to ''
as $$
declare
  url text := case p_portal
    when 'mgp' then 'https://datos.mardelplata.gob.ar/?q=api/3/action/package_show&id=' || bot.codificar_url(p_paquete)
    when 'pba' then 'https://catalogo.datos.gba.gob.ar/api/3/action/package_show?id=' || bot.codificar_url(p_paquete)
  end;
  rid bigint;
  lid bigint;
begin
  if url is null then raise exception 'portal desconocido: %', p_portal; end if;
  rid := net.http_get(url, timeout_milliseconds := 60000);
  insert into crudo.listados (portal, paquete, solo, forzar, request_id)
    values (p_portal, p_paquete, p_solo, p_forzar, rid) returning id into lid;
  return lid;
end $$;

create or replace function bot.procesar_listados()
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  l crudo.listados;
  r record;
  recursos jsonb;
  n int;
  total int := 0;
begin
  for l in select * from crudo.listados where estado = 'enviado' order by id for update skip locked loop
    select status_code, content, error_msg into r from net._http_response where id = l.request_id;
    if not found then
      if l.creado_en < now() - interval '10 minutes' then
        update crudo.listados set estado = 'error', detalle = 'sin respuesta' where id = l.id;
      end if;
      continue;
    end if;
    if r.status_code <> 200 then
      update crudo.listados set estado = 'error', detalle = coalesce(r.status_code::text, '') || ' ' || coalesce(r.error_msg, '') where id = l.id;
      continue;
    end if;
    recursos := r.content::jsonb -> 'result';
    if jsonb_typeof(recursos) = 'array' then recursos := recursos -> 0; end if;
    recursos := recursos -> 'resources';
    with csv as (
      select coalesce(nullif(trim(x->>'name'), ''), x->>'url') as nombre, x->>'url' as url
      from jsonb_array_elements(coalesce(recursos, '[]')) x
      where (lower(x->>'format') = 'csv' or x->>'url' ~* '\.csv(\?|$)')
        and (l.solo is null or (coalesce(x->>'name', '') || ' ' || (x->>'url')) ~* l.solo)
    )
    select count(bot.encolar(jsonb_build_object('fuente', 'municipio_recurso', 'paquete', l.paquete,
             'recurso', nombre, 'url', url, 'forzar', l.forzar))) into n
    from csv;
    update crudo.listados set estado = 'ok', detalle = n || ' recursos encolados' where id = l.id;
    total := total + n;
  end loop;
  return total || ' encolados';
end $$;

revoke all on function bot.listar_paquete(text, text, text, boolean) from public, anon, authenticated;
revoke all on function bot.procesar_listados() from public, anon, authenticated;

select cron.schedule('procesar-listados', '* * * * *', 'select bot.procesar_listados()');
