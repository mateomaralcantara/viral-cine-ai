# Modo anuncio (fase 1)

Anuncios verticales para TikTok, Instagram Reels, YouTube Shorts y Meta Ads, hechos con el mismo estudio de las
películas V7. Se abre en **`/v7/anuncios`** (también hay un botón «Anuncios virales» en la portada de V7).

## Flujo

| Paso | Dónde | Coste |
|---|---|---|
| 1. Ficha del producto: marca, producto, público, dolor, beneficio, oferta, pruebas reales, llamada a la acción, colores | `/v7/anuncios` | gratis |
| 2. Guiones: la IA escribe de 1 a 6 versiones con formatos y ganchos distintos | botón «Escribir guiones» | céntimos (una llamada de texto) |
| 3. Puntuación antes de gastar (0–100, nota A–D) y promesas de riesgo | automático | gratis |
| 4. «Crear este anuncio»: película V7 vertical 9:16 con personajes, tomas y presupuesto | botón | gratis |
| 5. Producir en el estudio: retratos, foto real del producto, tomas Veo 9:16, voces, música y «Montar el episodio completo» | `/v7/films/<id>?tab=studio` | el del presupuesto |
| 6. «Acabado para redes»: 9:16, 4:5 y 1:1 con subtítulos grandes, gancho, tarjeta final y volumen de redes | `/v7/anuncios` | gratis (FFmpeg local) |

## Formatos

Problema → solución · Testimonio estilo UGC · Antes y después · 3 razones · POV · Demostración del producto ·
Micro-drama de cine. Cada formato tiene su estructura de tomas (gancho, problema, solución, demo, prueba, oferta,
llamada a la acción) y sus reglas (`lib/v7/ads/ad-formats.ts`).

## Puntuación

`lib/v7/ads/ad-score.ts` revisa, sin llamar a ningún proveedor:

- gancho en los primeros 4 s, con texto en pantalla de 7 palabras o menos y frase corta;
- producto visible antes del segundo 8 y marca mencionada;
- llamada a la acción en la última toma;
- duración cercana a la elegida (15, 30 o 45 s) y ritmo (3 tomas o más, de unos 6 s o menos de media);
- dolor o beneficio, y la prueba real si la ficha la trae;
- promesas de riesgo («garantizado», «100%», «cura», «sin riesgo», «milagro», «para siempre»…): −10 cada una, porque
  Meta y TikTok rechazan esos anuncios.

## Vídeo vertical en el motor

Las películas con `aspectRatio: '9:16'` se producen en vertical de punta a punta (`lib/v7/production/frame-format.ts`):
Veo y Omni piden 9:16, las fotos de continuidad y las del autor se recortan a 720×1280 y el montaje final se arma
en vertical. En los anuncios el montaje no añade cartelas de apertura, pregunta final ni créditos. Las películas
16:9 siguen exactamente igual.

## Acabado para redes

`lib/v7/ads/ad-finisher.ts` toma el último montaje (`final/*.mp4`) y su `.srt`, y escribe en
`<película>/anuncio/<fecha>/`:

- `anuncio-9x16.mp4` (1080×1920), `anuncio-4x5.mp4` (1080×1350) y `anuncio-1x1.mp4` (1080×1080); los dos últimos
  rellenan con el mismo vídeo desenfocado, sin barras negras;
- subtítulos de 2 a 4 palabras dentro de la zona segura de TikTok/Reels, gancho arriba los primeros 2,8 s con el
  color de marca y tarjeta final de 3 s con la llamada a la acción, la marca y el contacto;
- audio normalizado a −14 LUFS (estándar de redes);
- `paquete.json` (esquema `viralcine.anuncio/1`) para CAPTIA Publisher: archivos y medidas, texto de la publicación,
  hashtags, llamada a la acción, puntuación y divulgación de contenido generado con IA;
- `publicacion.txt`: el texto listo para pegar.

## Consejos

- El vídeo generado no sabe escribir logotipos ni etiquetas: en las tomas donde aparece el producto, sube su foto
  real en el estudio («foto del autor») para que la toma parta de ella.
- Al publicar, activa la etiqueta de «contenido generado con IA» de cada red.
- Usa solo datos reales en la ficha: la IA tiene prohibido inventar cifras, premios o testimonios.

## API (solo estudio local)

- `GET /api/v7/anuncios`: anuncios y últimos borradores de guiones.
- `POST /api/v7/anuncios` con `action`: `guiones` (`brief`), `crear` (`draftId`, `variant`) o `acabado` (`filmId`).
  Requiere la sesión local del estudio.
- `GET /api/v7/anuncios/archivo?filmId=…&nombre=…[&descargar=1]`: archivos del último acabado (solo los nombres
  conocidos).

Los borradores se guardan en `.data/v7/anuncios/<id>.json`.
