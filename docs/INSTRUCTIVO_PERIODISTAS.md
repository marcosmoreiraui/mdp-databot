# MDP Databot — Instructivo para la redacción

MDP Databot es un bot de Telegram que responde preguntas sobre datos públicos de Mar del Plata. Las cifras salen de las bases oficiales, no de la IA, y cada respuesta indica de dónde viene el dato.

## 1. Primer uso (una sola vez)

1. Abrí el bot en Telegram (te pasan el enlace desde la coordinación).
2. Tocá **Iniciar**.
3. El bot te pide que compartas tu número: tocá **📱 Compartir mi número**.
4. Si tu teléfono está autorizado, aparece «✅ ¡Listo!». Si no, pedile el alta al administrador.

## 2. Cómo preguntar

Escribí la pregunta como se la harías a un colega:

- *¿Cuál fue la desocupación en Mar del Plata en el último trimestre?*
- *¿Cómo evolucionó la pobreza en Mar del Plata desde 2020 comparada con el total del país?*
- *¿Cuántas toneladas de langostino se desembarcaron en el puerto en 2025?*
- *¿En qué mes de 2025 se desembarcó más pescado en Mar del Plata?*
- *¿Cuál fue la temperatura más alta del último año en Mar del Plata?*
- *¿Cuánto llueve en promedio en julio?*

Consejos:

- **Una pregunta por mensaje.**
- **Si no aclarás el lugar, el bot asume Mar del Plata.**
- **«El país»** para la EPH es el *total de 31 aglomerados urbanos*: es lo que mide la encuesta.
- **Precisá el período** si te interesa uno en particular («en 2023», «en el primer semestre de 2025»).

## 3. Comandos rápidos

| Comando | Qué da |
|---|---|
| `/desempleo` | Desocupación en Mar del Plata y en el total de 31 aglomerados, último trimestre y serie, con gráfico |
| `/pobreza` | Pobreza e indigencia (% de personas), último semestre y serie, con gráfico |
| `/pesca` | Toneladas desembarcadas en el puerto por año |
| `/pesca langostino` | Lo mismo para una especie (merluza, calamar, corvina, caballa, anchoíta…) |
| `/clima` | Temperaturas máxima y mínima de los últimos días y valores normales del mes |
| `/fuentes` | Qué datos hay, de qué organismo, qué período cubren y cuándo se actualizaron |
| `/sql` | La consulta SQL de tu última respuesta |
| `/alertas` | Activa o desactiva los avisos cuando sale un dato nuevo |
| `/ayuda` | Ayuda |

## 4. Cómo leer una respuesta

Cada respuesta trae al pie:

- 📚 **Fuente**: el organismo y el enlace a la publicación oficial.
- 🗓 **Período de los datos**: a qué trimestre, semestre, mes o fecha corresponden las cifras.
- 🔄 **Última actualización**: cuándo se cargó por última vez esa fuente en la base.
- El botón **🔎 Ver SQL** muestra la consulta exacta que se ejecutó, para auditar o pedirle a alguien que la revise.

**Si la respuesta llega como tabla** con la frase «sin redacción automática», el bot no pudo verificar que el texto de la IA coincidiera número por número con la base, así que muestra los datos crudos. Las cifras de la tabla son las de la base.

**Si el bot dice «No tengo ese dato en la base»**, es porque el dato no está. No estima ni completa nada.

## 5. Qué datos hay (y cuáles no)

| Tema | Fuente | Desde | Se actualiza |
|---|---|---|---|
| Desocupación, actividad, empleo, subocupación (por aglomerado) | INDEC, EPH | 1.er trimestre 2018 | cuando INDEC publica (trimestral) |
| Pobreza e indigencia (por aglomerado) | INDEC, EPH | 2.º semestre 2016 | cuando INDEC publica (marzo y septiembre) |
| Desembarques pesqueros por puerto, especie y mes | Secretaría de Agricultura, Ganadería y Pesca | 2010 | dos veces por semana |
| Temperaturas máxima y mínima diarias | SMN, estación Mar del Plata Aero | diciembre 2025 | diaria |
| Valores normales del clima (incluye lluvia media) | SMN, período 1981-2010 | — | fijo |

**Ojo con esto antes de publicar:**

- **Lluvia**: el SMN **no publica la lluvia diaria** como dato abierto. El bot solo tiene la lluvia **promedio** de cada mes (1981-2010); no puede decir cuánto llovió ayer ni en 2025.
- **Récords de temperatura**: valen solo para el período cargado (desde diciembre de 2025). No son récords históricos oficiales.
- **Pesca del año en curso**: el dato es **parcial** y el Ministerio lo revisa. El bot indica hasta qué fecha llega.
- **Especie por mes**: solo hay detalle hasta 2019. Desde 2020 hay totales por mes del puerto y totales anuales por especie.
- **EPH**:
  - Es una encuesta: en aglomerados chicos el margen de error es mayor.
  - El aglomerado «Mar del Plata» no incluye Batán desde 2013.
  - Las diferencias entre tasas son **puntos porcentuales**, no porcentajes.

## 6. Avisos de datos nuevos

Con `/alertas` activado, el bot te manda un mensaje cuando INDEC publica una nueva EPH o un nuevo informe de pobreza, y cuando el Ministerio actualiza los desembarques del mes. El aviso trae las cifras principales y la fuente.

## 7. Privacidad

- El bot solo responde a personas autorizadas de la redacción.
- Las preguntas y respuestas quedan registradas para auditoría interna.
- La IA que usa (Groq) no entrena modelos con lo que le enviamos. Igual, **no escribas datos personales ni información confidencial de fuentes** en las preguntas.

## 8. Si algo no anda

- Si el bot no responde o tira un error, probá de nuevo en un minuto.
- Si sospechás que una cifra está mal, tocá **🔎 Ver SQL** y reenviá la consulta y la respuesta al administrador. Todo queda registrado y se puede revisar.
