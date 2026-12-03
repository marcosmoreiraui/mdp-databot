-- "periodo" es texto: '4T2025' > '2T2026' en orden alfabético. Se avisa a la IA
-- en el comentario (además, validarSQL rechaza ORDER BY / max / min sobre periodo).
comment on column datos.eph_tasas.periodo is
  'Etiqueta del período, formato ''2T2026'' = segundo trimestre de 2026. Es TEXTO: no sirve para ordenar ni comparar; ordenar por anio, trimestre.';
comment on column datos.eph_pobreza.periodo is
  'Etiqueta del período, formato ''1S2026'' = primer semestre de 2026. Es TEXTO: no sirve para ordenar ni comparar; ordenar por anio, semestre.';
