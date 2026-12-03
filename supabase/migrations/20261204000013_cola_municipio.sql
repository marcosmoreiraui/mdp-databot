-- La cola manda los trabajos del portal municipal/provincial a la función
-- "cargar-municipio"; el resto sigue yendo a "cargar-datos".
create or replace function bot.llamar_cargar_datos(cuerpo jsonb)
returns bigint
language sql
security definer
set search_path to ''
as $$
  select net.http_post(
    url := bot.url_funcion(case when cuerpo->>'fuente' like 'municipio%' then 'cargar-municipio' else 'cargar-datos' end),
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cargas-token', bot.secreto('cargas_token')),
    body := cuerpo,
    timeout_milliseconds := 150000)
$$;
