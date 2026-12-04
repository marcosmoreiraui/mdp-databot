-- Tablas limpias del portal municipal (datos.*), armadas desde crudo.*.
--
-- Cada conjunto de datos tiene:
--   - una tabla tipada en datos, con COMMENT en la tabla y en cada columna
--     (de ahí sale el esquema que lee la IA; las palabras clave del COMMENT
--     de la tabla sirven para elegir qué tablas se le mandan);
--   - una fila en datos.fuentes con la URL del paquete, para el pie;
--   - un bloque en bot.armar_municipio(), que vacía la tabla y la vuelve a
--     llenar desde crudo.filas. Se puede correr las veces que haga falta.
--
-- bot.armar_municipio() corre todos los días a las 05:10 (ART) y, a mano,
-- después de cargar archivos nuevos con bot.listar_paquete().

-- Convierte texto con formato argentino o inglés a numeric ("1.234,5", "1234.5", "1,234.5", "-", "").
create or replace function bot.a_numero(t text)
returns numeric
language sql
immutable
set search_path to ''
as $$
  select case
    when t is null or btrim(t) in ('', '-', 's/d', 'null', 'NULL', 'N/A', 'ND') then null
    when btrim(t) ~ '^-?\d{1,3}(\.\d{3})+(,\d+)?$' then replace(replace(btrim(t), '.', ''), ',', '.')::numeric
    when btrim(t) ~ '^-?\d+,\d+$' then replace(btrim(t), ',', '.')::numeric
    when btrim(t) ~ '^-?\d{1,3}(,\d{3})+(\.\d+)?$' then replace(btrim(t), ',', '')::numeric
    when btrim(t) ~ '^-?\d+(\.\d+)?$' then btrim(t)::numeric
    else null
  end
$$;

-- Algunos archivos llegan en CP850 leído como Windows-1252 (F¡SICO = FÍSICO).
create or replace function bot.arreglar_cp850(t text)
returns text
language sql
immutable
set search_path to ''
as $$
  select translate(t, '¡¢£¤¥µÖàé', 'íóúñÑÁÍÓÚ')
$$;

-- ---------------------------------------------------------------------------
-- Nacidos vivos
-- ---------------------------------------------------------------------------
create table if not exists datos.nacidos_vivos (
  anio           int  not null,
  sexo           text not null,
  peso_al_nacer  text not null,
  nacidos        int  not null,
  primary key (anio, sexo, peso_al_nacer)
);
comment on table datos.nacidos_vivos is
  'Nacimientos (nacidos vivos) de madres residentes en General Pueyrredon por año, sexo y peso al nacer, 2005-2024. Natalidad, nacimientos, bebés, partos, peso al nacer, bajo peso. Fuente: Municipalidad de General Pueyrredon. Para el total anual sumar todas las filas del año.';
comment on column datos.nacidos_vivos.anio is 'Año del nacimiento';
comment on column datos.nacidos_vivos.sexo is 'Masculino | Femenino | Ignorado';
comment on column datos.nacidos_vivos.peso_al_nacer is 'Intervalo de peso en gramos: menos de 500 | 500-999 | 1000-1499 | 1500-1999 | 2000-2499 | 2500-2999 | 3000-3499 | 3500 y más | Ignorado. Bajo peso = menos de 2500 g';
comment on column datos.nacidos_vivos.nacidos is 'Cantidad de nacidos vivos';

-- ---------------------------------------------------------------------------
-- Clubes
-- ---------------------------------------------------------------------------
create table if not exists datos.clubes (
  nombre    text not null,
  calle     text,
  altura    int,
  latitud   numeric,
  longitud  numeric
);
comment on table datos.clubes is
  'Listado de clubes deportivos y sociales de General Pueyrredon (relevamiento municipal de 2018, no se actualiza). Clubes, instituciones deportivas, deporte, direcciones. Fuente: Municipalidad de General Pueyrredon.';
comment on column datos.clubes.nombre is 'Nombre del club';
comment on column datos.clubes.calle is 'Calle de la sede (en mayúsculas, apellido primero: OCAMPO VICTORIA)';
comment on column datos.clubes.altura is 'Altura (número) de la calle';
comment on column datos.clubes.latitud is 'Latitud (WGS84)';
comment on column datos.clubes.longitud is 'Longitud (WGS84)';

-- ---------------------------------------------------------------------------
-- Habilitaciones comerciales
-- ---------------------------------------------------------------------------
create table if not exists datos.habilitaciones_comerciales (
  fecha                date,
  anio                 int,
  mes                  int,
  actividad_codigo     text,
  actividad            text,
  forma_juridica       text,
  genero_titular       text,
  archivo              text not null
);
comment on table datos.habilitaciones_comerciales is
  'Habilitaciones comerciales otorgadas por la Municipalidad de General Pueyrredon, una fila por rubro habilitado (un comercio con varios rubros aparece varias veces), 1955-2025. Comercios, locales, negocios, aperturas, rubros, actividad comercial. Para contar por año usar count(*) y decir que son rubros habilitados, no comercios. Huecos de origen: 2019 va de febrero a octubre, 2020 de junio a agosto y 2023 de junio a diciembre. El archivo 1955-2018 parece incluir solo comercios que seguían habilitados al publicarse (por eso los años viejos tienen pocas filas): no sirve para comparar aperturas entre esos años.';
comment on column datos.habilitaciones_comerciales.fecha is 'Fecha de la habilitación (null si el archivo no la trae o es inválida)';
comment on column datos.habilitaciones_comerciales.anio is 'Año de la habilitación';
comment on column datos.habilitaciones_comerciales.mes is 'Mes de la habilitación (1-12)';
comment on column datos.habilitaciones_comerciales.actividad_codigo is 'Código municipal del rubro (8 dígitos, ej. 96210005)';
comment on column datos.habilitaciones_comerciales.actividad is 'Descripción del rubro en mayúsculas (ej. DESPENSAS, GIMNASIO, VERDULERIAS Y FRUTERIAS). Buscar con ILIKE';
comment on column datos.habilitaciones_comerciales.forma_juridica is 'Unipersonal | SRL | SA | Sociedad de hecho | Cooperativa | Asociación civil | Otras (no está en 2020 ni 2025)';
comment on column datos.habilitaciones_comerciales.genero_titular is 'Femenino | Masculino | Mixto (sociedades con titulares de ambos) — solo en algunos años';
comment on column datos.habilitaciones_comerciales.archivo is 'Archivo del portal del que sale la fila';

-- ---------------------------------------------------------------------------
-- Funciones que arman cada tabla desde crudo.filas
-- ---------------------------------------------------------------------------
create or replace function bot.armar_nacidos_vivos()
returns int language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  delete from datos.nacidos_vivos;
  insert into datos.nacidos_vivos (anio, sexo, peso_al_nacer, nacidos)
  select (d->>'anio')::int, initcap(btrim(d->>'sexo')),
         case
           when p ~* '^(menor a|menos de) 500' then 'menos de 500'
           when p ~* '^(mayor a 3500|3500 y m)' then '3500 y más'
           when p ~* 'ignorado|sin dato' then 'Ignorado'
           else regexp_replace(p, '^(\d+)\s*(a|-)\s*(\d+)$', '\1-\3')
         end,
         sum((d->>'nacidos_cantidad')::int)
  from crudo.filas, lateral (select btrim(d->>'intervalo_peso') p) x
  where paquete = 'nacidos-vivos' and d->>'nacidos_cantidad' ~ '^\d+$' and (d->>'nacidos_cantidad')::int > 0
  group by 1, 2, 3;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function bot.armar_clubes()
returns int language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  delete from datos.clubes;
  insert into datos.clubes (nombre, calle, altura, latitud, longitud)
  select btrim(d->>'nombre'), nullif(btrim(d->>'calle'), ''),
         case when d->>'altura' ~ '^\d+$' then (d->>'altura')::int end,
         bot.a_numero(d->>'latitud'), bot.a_numero(d->>'longitud')
  from crudo.filas where paquete = 'clubes' and nullif(btrim(d->>'nombre'), '') is not null;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function bot.armar_habilitaciones()
returns int language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  delete from datos.habilitaciones_comerciales;
  with h as (
    select recurso, d,
           coalesce(d->>'fecha_habilitacion', d->>'habilitacion_fecha') f,
           coalesce(d->>'codigo_actividad', d->>'cod_actividad') cod,
           coalesce(d->>'rubro_descripcion', d->>'actividad') act,
           coalesce(d->>'forma_juridica', d->>'nat_juridica') fj,
           coalesce(d->>'sexo', d->>'genero') gen
    from crudo.filas where paquete = 'habilitaciones-comerciales'
  ),
  -- 2021-2022 y 2022-2024 se superponen en 2022: 2022 sale del segundo (año completo).
  filtradas as (
    select * from h where not (recurso ~ '2021-2022' and f ~ '^2022')
  ),
  -- 2025: varios códigos por fila; se toma cada código municipal (9xxxxxxx).
  expandidas as (
    select recurso, f, cod, act, fj, gen from filtradas where recurso !~ '2025'
    union all
    select recurso, f, c, null, null, null
    from filtradas, regexp_split_to_table(d->>'actividades_codigos', '\s*,\s*') c
    where recurso ~ '2025' and c ~ '^9\d{7}$'
  ),
  -- Descripción más usada de cada código (para 2025, que no la trae alineada).
  rubros as (
    select distinct on (cod) cod, act from (
      select cod, btrim(act) act, count(*) c from expandidas where act is not null and act !~ '\?' group by 1, 2
    ) x order by cod, c desc
  ),
  fechas as (
    select e.*,
      case
        when recurso ~ '2025' and f ~ '^\d{2}/\d{2}/\d{4}' then to_date(left(f, 10), 'MM/DD/YYYY')
        when f ~ '^\d{2}/\d{2}/\d{4}' then to_date(left(f, 10), 'DD/MM/YYYY')
        when f ~ '^\d{8}$' then to_date(f, 'YYYYMMDD')
      end fecha
    from expandidas e
  )
  insert into datos.habilitaciones_comerciales (fecha, anio, mes, actividad_codigo, actividad, forma_juridica, genero_titular, archivo)
  select case when fecha >= date '1950-01-01' then fecha end,
         case when fecha >= date '1950-01-01' then extract(year from fecha)::int end,
         case when fecha >= date '1950-01-01' then extract(month from fecha)::int end,
         nullif(btrim(e.cod), ''),
         coalesce(nullif(btrim(e.act), ''), r.act),
         case
           when fj is null or fj ~* '^\s*(null)?\s*$' then null
           when fj ~* '^unipersonal' then 'Unipersonal'
           when fj ~* '^s\.?r\.?l' then 'SRL'
           when fj ~* '^sas$' then 'SAS'
           when fj ~* '^(s\.a\.|sa[a-z]*$|sociedad an)' then 'SA'
           when fj ~* '^(sh|sociedad de hecho)$' then 'Sociedad de hecho'
           when fj ~* '^cooperativa' then 'Cooperativa'
           when fj ~* '^asociaci' then 'Asociación civil'
           when fj ~* '^fundaci' then 'Fundación'
           when fj ~* '^mutual' then 'Mutual'
           else 'Otras'
         end,
         case
           when gen ~* '^(f|femenino)$' then 'Femenino'
           when gen ~* '^(m|masculino)$' then 'Masculino'
           when gen ~* '/' then 'Mixto'
         end,
         e.recurso
  from fechas e left join rubros r on r.cod = e.cod;
  get diagnostics n = row_count;
  return n;
end $$;
