-- bot.procesar_listados(): una respuesta que no es JSON (el portal devuelve
-- una página HTML con 200 cuando el id no existe) o que trae success=false
-- marcaba error en todo el lote. Ahora se marca solo ese listado.
create or replace function bot.procesar_listados()
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  l crudo.listados;
  r record;
  cuerpo jsonb;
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
    begin
      cuerpo := r.content::jsonb;
    exception when others then
      update crudo.listados set estado = 'error', detalle = 'respuesta no JSON (¿id de paquete inexistente?): ' || left(r.content, 80) where id = l.id;
      continue;
    end;
    if coalesce((cuerpo->>'success')::boolean, true) is false then
      update crudo.listados set estado = 'error', detalle = left(coalesce(cuerpo->'error'->>'message', cuerpo::text), 200) where id = l.id;
      continue;
    end if;
    recursos := cuerpo -> 'result';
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

revoke all on function bot.procesar_listados() from public, anon, authenticated;
