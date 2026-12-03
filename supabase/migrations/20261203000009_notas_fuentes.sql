-- Notas de fuentes más claras (la IA las parafrasea al redactar) y corrección
-- de una cifra: el total oficial 2019 de Mar del Plata es 361.261,7 t.
update datos.fuentes set notas = replace(notas, '2T2020: pandemia.',
  '2T2020: relevamiento hecho mayormente por teléfono durante el aislamiento por la pandemia de COVID-19.')
where id = 'indec_eph_tasas';
update datos.fuentes set notas = replace(notas, '361.261,9 t', '361.261,7 t')
where id = 'magyp_desembarques_csv';
