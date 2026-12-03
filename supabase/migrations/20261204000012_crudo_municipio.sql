-- Área de carga cruda para fuentes con muchos archivos de formato variable
-- (portal de datos abiertos de la Municipalidad de General Pueyrredon).
--
-- El cargador genérico baja cada CSV de un paquete del portal y guarda sus
-- filas tal cual (texto, con encabezados normalizados) en crudo.filas.
-- Después, una función SQL por conjunto de datos arma la tabla limpia y tipada
-- en el esquema datos, que es lo único que ve el bot.
--
-- El rol databot_lector NO tiene acceso a este esquema.

create schema if not exists crudo;
revoke all on schema crudo from public, anon, authenticated;

create table if not exists crudo.recursos (
  paquete      text not null,              -- id del paquete en el portal (CKAN)
  recurso      text not null,              -- nombre del recurso (archivo)
  url          text not null,
  columnas     text[] not null default '{}',
  filas        integer not null default 0,
  bytes        integer,
  sha256       text,                       -- para no recargar si el archivo no cambió
  codificacion text,
  cargado_en   timestamptz not null default now(),
  primary key (paquete, recurso)
);
comment on table crudo.recursos is 'Archivos del portal municipal cargados en crudo (uno por recurso CSV).';

create table if not exists crudo.filas (
  paquete text not null,
  recurso text not null,
  n       integer not null,                -- número de fila dentro del archivo (desde 1)
  d       jsonb not null,                  -- {columna_normalizada: "texto tal cual"}
  primary key (paquete, recurso, n),
  foreign key (paquete, recurso) references crudo.recursos on delete cascade
);
comment on table crudo.filas is 'Filas crudas de los CSV del portal municipal; las tablas limpias de datos.* se arman a partir de acá.';

revoke all on all tables in schema crudo from public, anon, authenticated;

insert into datos.fuentes (id, grupo, nombre, organismo, url, licencia, descripcion, tablas, frecuencia, notas) values
('mgp_crudo', 'Municipio',
 'Portal de Datos Abiertos de General Pueyrredon (carga cruda)',
 'Municipalidad de General Pueyrredon',
 'https://datos.mardelplata.gob.ar/',
 'Datos abiertos municipales. Citar: "Fuente: Municipalidad de General Pueyrredon, Datos Abiertos".',
 'Registro interno de los archivos bajados del portal municipal antes de transformarlos.',
 '{}', 'Según cada conjunto de datos', null)
on conflict (id) do nothing;
