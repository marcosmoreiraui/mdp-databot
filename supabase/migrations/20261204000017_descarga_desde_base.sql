-- Respaldo de descarga para el portal municipal.
-- El portal (Drupal) le responde 400 a las Edge Functions en algunos archivos
-- de forma persistente, y a la base no. Cuando pasa, cargar-municipio pide el
-- archivo con esta función, que lo baja con la extensión http (sincrónica) y
-- devuelve los bytes tal cual (text_to_bytea no recodifica: Latin-1 intacto).
create extension if not exists http with schema extensions;

create or replace function bot.descargar_bytes(p_url text)
returns table (status int, cuerpo bytea)
language plpgsql
security definer
set search_path to ''
as $$
begin
  if p_url !~ '^https://(datos\.mardelplata\.gob\.ar|catalogo\.datos\.gba\.gob\.ar)/' then
    raise exception 'host no permitido: %', p_url;
  end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '90');
  return query
    select r.status, extensions.text_to_bytea(r.content)
    from extensions.http_get(p_url) r;
end $$;

revoke all on function bot.descargar_bytes(text) from public, anon, authenticated;
