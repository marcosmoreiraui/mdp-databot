-- Conversación: el bot recuerda las últimas preguntas del chat para entender
-- repreguntas ("¿y en Bahía Blanca?", "¿y el año anterior?") y ofrece
-- preguntas sugeridas como botones.
alter table bot.consultas
  add column if not exists pregunta_interpretada text,
  add column if not exists sugerencias text[];

comment on column bot.consultas.pregunta_interpretada is
  'La pregunta reescrita completa por la IA usando el contexto de la conversación (ej. "¿y en Bahía Blanca?" → "Desocupación en Bahía Blanca en el último trimestre").';
comment on column bot.consultas.sugerencias is
  'Preguntas de seguimiento ofrecidas como botones (sin cifras).';

-- Historial reciente por chat (el contexto se corta con /nuevo, tipo = reinicio).
create index if not exists consultas_chat_reciente on bot.consultas (chat_id, id desc);
