-- Actualización automática (pg_cron, horarios en UTC; Argentina = UTC-3).
-- Cada tarea solo encola un pedido; bot.procesar_cola() los ejecuta de a uno.
-- Los cargadores son idempotentes: si no hay dato nuevo, no cambia nada y no
-- se envían alertas.

-- EPH (tasas y pobreza): INDEC publica a las 16 h. Se revisa todos los días a
-- las 17:20 y a las 21:20 (hora argentina) para captar el dato el mismo día.
select cron.schedule('eph-tasas', '20 20,0 * * *',
  $$select bot.encolar('{"fuente":"eph_tasas","modo":"actualizar"}')$$);
select cron.schedule('eph-pobreza', '25 20,0 * * *',
  $$select bot.encolar('{"fuente":"eph_pobreza","modo":"actualizar"}')$$);

-- Desembarques: el Ministerio actualiza el año en curso varias veces por mes.
-- Se recargan el año actual y el anterior todos los lunes y jueves.
select cron.schedule('pesca', '43 11 * * 1,4',
  $$select bot.encolar('{"fuente":"pesca","modo":"actualizar"}')$$);

-- Clima: temperaturas extremas (últimos 15 días) y datos horarios de ayer.
select cron.schedule('clima-diario', '7 13 * * *',
  $$select bot.encolar('{"fuente":"clima_diario","modo":"actualizar"}')$$);
select cron.schedule('clima-horario', '13 13 * * *',
  $$select bot.encolar('{"fuente":"clima_horario","modo":"actualizar"}')$$);

-- Normales: cambian muy rara vez; se revisan una vez por mes.
select cron.schedule('clima-normales', '31 14 3 * *',
  $$select bot.encolar('{"fuente":"clima_normales"}')$$);

-- Limpieza: la cola guarda 60 días de historia (las cargas quedan en datos.cargas).
select cron.schedule('limpiar-cola', '50 6 * * 0',
  $$delete from bot.cola_cargas where estado in ('ok','error') and creado_en < now() - interval '60 days'$$);
