-- Cola de cargas: permite encolar muchos pedidos a la función cargar-datos
-- (por ejemplo, la carga histórica de 34 planillas de INDEC) y procesarlos de
-- a uno, porque las Edge Functions del plan gratuito tienen poco CPU por
-- invocación y en paralelo se quedan sin recursos. pg_cron llama a
-- bot.procesar_cola() cada 15 segundos.

create table if not exists bot.cola_cargas (
  id          bigserial primary key,
  cuerpo      jsonb not null,               -- cuerpo JSON para cargar-datos
  estado      text not null default 'pendiente'
              check (estado in ('pendiente','enviado','ok','error')),
  intentos    int not null default 0,
  request_id  bigint,                       -- id de net.http_post
  respuesta   text,
  creado_en   timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
comment on table bot.cola_cargas is 'Pedidos a cargar-datos que se procesan de a uno (ver bot.procesar_cola).';

create or replace function bot.url_funcion(nombre text) returns text
language sql stable as $$
  select 'https://umsvyefgcjxsprswvaws.supabase.co/functions/v1/' || nombre
$$;

-- Envía un pedido a cargar-datos con el token guardado en Vault.
create or replace function bot.llamar_cargar_datos(cuerpo jsonb) returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := bot.url_funcion('cargar-datos'),
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cargas-token', bot.secreto('cargas_token')),
    body := cuerpo,
    timeout_milliseconds := 150000)
$$;

create or replace function bot.encolar(cuerpo jsonb) returns bigint
language sql security definer set search_path = '' as $$
  insert into bot.cola_cargas (cuerpo) values (cuerpo) returning id
$$;

-- 1) Revisa el pedido en curso; si respondió, lo marca ok o error (reintenta
--    hasta 3 veces). 2) Si no hay ninguno en curso, envía el siguiente.
create or replace function bot.procesar_cola() returns text
language plpgsql security definer set search_path = '' as $$
declare
  c bot.cola_cargas;
  r record;
begin
  select * into c from bot.cola_cargas where estado = 'enviado' order by id limit 1 for update;
  if found then
    select status_code, timed_out, error_msg, content into r
      from net._http_response where id = c.request_id;
    if not found then
      -- Sin respuesta todavía; si pasaron más de 3 minutos, se da por perdida.
      if c.actualizado_en < now() - interval '3 minutes' then
        update bot.cola_cargas set estado = case when intentos >= 3 then 'error' else 'pendiente' end,
          respuesta = 'sin respuesta', actualizado_en = now() where id = c.id;
      end if;
      return 'esperando ' || c.id;
    end if;
    if r.status_code = 200 then
      update bot.cola_cargas set estado = 'ok', respuesta = left(r.content, 2000), actualizado_en = now() where id = c.id;
    else
      update bot.cola_cargas set
        estado = case when intentos >= 3 then 'error' else 'pendiente' end,
        respuesta = left(coalesce(r.status_code::text, '') || ' ' || coalesce(r.error_msg, '') || ' ' || coalesce(r.content, ''), 2000),
        actualizado_en = now()
      where id = c.id;
    end if;
  end if;

  select * into c from bot.cola_cargas where estado = 'pendiente' order by id limit 1 for update skip locked;
  if not found then return 'vacía'; end if;
  update bot.cola_cargas set estado = 'enviado', intentos = intentos + 1,
    request_id = bot.llamar_cargar_datos(c.cuerpo), actualizado_en = now()
  where id = c.id;
  return 'enviado ' || c.id;
end $$;

revoke all on function bot.llamar_cargar_datos(jsonb), bot.encolar(jsonb), bot.procesar_cola()
  from public, anon, authenticated;

select cron.schedule('procesar-cola-cargas', '15 seconds', 'select bot.procesar_cola()');
