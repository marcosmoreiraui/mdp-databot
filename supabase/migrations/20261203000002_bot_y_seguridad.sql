-- MDP Databot: tablas internas del bot, rol de solo lectura y secretos.

create schema if not exists bot;
comment on schema bot is 'Datos internos del bot (usuarios, auditoría). La IA NO tiene acceso.';
revoke all on schema bot from anon, authenticated;

-- Usuarios autorizados. Se cargan por teléfono; al compartir su contacto en
-- Telegram el bot completa telegram_user_id.
create table if not exists bot.usuarios (
  id                bigserial primary key,
  nombre            text not null,
  telefono          text not null unique,      -- solo dígitos, como lo pasa el admin
  telefono_clave    text generated always as (right(regexp_replace(telefono, '\D', '', 'g'), 10)) stored,
  telegram_user_id  bigint unique,
  chat_id           bigint,
  es_admin          boolean not null default false,
  activo            boolean not null default true,
  alertas           boolean not null default true,
  creado_en         timestamptz not null default now(),
  vinculado_en      timestamptz
);
create unique index if not exists usuarios_telefono_clave_idx on bot.usuarios (telefono_clave);
comment on column bot.usuarios.telefono_clave is 'Últimos 10 dígitos (código de área + número) para comparar con el contacto de Telegram, que puede venir con +54 9.';

-- Auditoría de todas las consultas.
create table if not exists bot.consultas (
  id                bigserial primary key,
  creado_en         timestamptz not null default now(),
  telegram_user_id  bigint,
  chat_id           bigint,
  tipo              text not null,              -- libre | comando | rechazada
  pregunta          text not null,
  sql               text,
  filas             integer,
  resultado         jsonb,                      -- primeras filas devueltas por la base
  respuesta         text,
  fuentes           text[],
  proveedor_ia      text,
  modelo_ia         text,
  verificacion      text,                       -- ok | sin_datos | fallback_tabla | error
  error             text,
  duracion_ms       integer,
  grafico           boolean not null default false
);
create index if not exists consultas_usuario_idx on bot.consultas (telegram_user_id, creado_en desc);

-- ---------------------------------------------------------------------------
-- Rol de solo lectura para ejecutar el SQL que genera la IA.
-- Sin login, solo SELECT sobre el schema "datos". El bot ejecuta cada consulta
-- dentro de una transacción READ ONLY con SET LOCAL ROLE databot_lector.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'databot_lector') then
    create role databot_lector nologin noinherit;
  end if;
end $$;

grant usage on schema datos to databot_lector;
grant select on all tables in schema datos to databot_lector;
alter default privileges in schema datos grant select on tables to databot_lector;
revoke select on datos.cargas from databot_lector;  -- interno
grant databot_lector to postgres;                    -- para poder hacer SET ROLE

alter role databot_lector set statement_timeout = '8s';
alter role databot_lector set search_path = datos;

-- ---------------------------------------------------------------------------
-- Extensiones para la actualización automática.
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Secretos internos (generados en la base; nunca salen al repo):
--  * cargas_token: autoriza a pg_cron a invocar la función cargar-datos.
--  * telegram_webhook_secret: Telegram lo envía en cada webhook.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'cargas_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cargas_token', 'Token interno para invocar cargar-datos');
  end if;
  if not exists (select 1 from vault.secrets where name = 'telegram_webhook_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'telegram_webhook_secret', 'Secret token del webhook de Telegram');
  end if;
end $$;

-- Lectura de secretos solo para el rol postgres (lo usan las Edge Functions).
create or replace function bot.secreto(nombre text) returns text
language sql security definer set search_path = '' stable as $$
  select decrypted_secret from vault.decrypted_secrets where name = nombre limit 1;
$$;
revoke all on function bot.secreto(text) from public, anon, authenticated;
