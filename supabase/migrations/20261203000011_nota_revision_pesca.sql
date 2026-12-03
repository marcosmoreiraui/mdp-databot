-- La nota decía "puede cambiar levemente entre consultas", que la IA repetía
-- como si el bot diera cifras distintas cada vez. Se aclara a qué se refiere.
update datos.fuentes set notas = 'El organismo revisa sus tablas: las cifras de los años más recientes pueden cambiar levemente entre una publicación y la siguiente. No hay desglose especie×mes por puerto en estas tablas.' where id = 'magyp_desembarques';
