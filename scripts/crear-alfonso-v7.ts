import nextEnv from '@next/env';
import { FilmV7Schema } from '../lib/v7/domain/film';
import { VoiceProfileSchema } from '../lib/v7/domain/voice-profile';
import { createInitialV7Workflow } from '../lib/v7/domain/workflow';
import {
  saveV7FilmBundle,
  readV7FilmBundle,
  v7FilmBundleExists,
  v7FilmBundlePath
} from '../lib/v7/storage/film-store';
import {
  indexedScenes
} from '../lib/v7/production/scene-approval-board';

nextEnv.loadEnvConfig(process.cwd());

const ID = 'film-alfonso-genelibros-v7';
const TITLE = 'EL PRECIO DE NO CREER EN MI';
const now = new Date().toISOString();

const story = `
Alfonso es un joven dominicano pobre que sueña con ser
escritor. Laura, su novia, lo abandona por su pobreza.
Destruido emocionalmente, Alfonso descubre GeneLibros,
en https://gene.libroseller.com/, y escribe su primer libro:
Los sueños que no compraste.

Tras meses de trabajo, publica su obra, se convierte en
bestseller y alcanza fama internacional y riqueza.

Laura pierde su vida de lujos y termina abandonada en
las calles. Una noche lluviosa vuelve a encontrarse
con Alfonso. El la ayuda, pero se despide para siempre.

Historia original de ficción y superación.
`;

const ALFONSO = `
Alfonso, dominicano de 26 años, piel morena,
cabello negro rizado corto, barba ligera,
ojos marrones profundos, complexión delgada.
Mantener exactamente la misma identidad facial.
`;

const LAURA = `
Laura, dominicana de 25 años, piel canela clara,
cabello castaño oscuro ondulado hasta los hombros,
ojos marrones, facciones delicadas.
Mantener exactamente la misma identidad facial.
`;

const STYLE = `
Fotografía cinematográfica fotorrealista, drama dominicano,
16:9, iluminación volumétrica natural, lente anamórfica,
texturas realistas, profundidad de campo cinematográfica,
movimientos suaves, una sola acción continua, sin cortes.
Bocas cerradas, voces añadidas posteriormente.
Sin subtítulos, marcas de agua ni texto generado.
`;

const raw = `
# La pobreza
A|Plano detalle|Alfonso cuenta sus últimas tres monedas sobre una mesa deteriorada|A|Eso era todo lo que me quedaba.
A|Plano detalle|Una taza vieja y un pedazo de pan sobre la mesa de Alfonso|A|Había días en que ni siquiera podía comer.
AL|Plano medio|Alfonso entrega una pequeña flor a Laura en su habitación humilde|A|Pero todavía tenía amor para darte.
L|Primer plano|Laura contempla con frustración las paredes deterioradas de la habitación|L|Estoy cansada de vivir así.
AL|Plano medio|Alfonso muestra a Laura su cuaderno de historias escritas a mano|A|Algún día escribiré un gran libro.
L|Primer plano|Laura mira discretamente un mensaje en su teléfono móvil|L|Yo necesito hechos, no promesas.

# El abandono
L|Plano medio|Laura guarda apresuradamente su ropa dentro de una maleta|L|Me voy, Alfonso.
L|Primer plano|Laura sostiene su maleta y mira fríamente hacia la puerta|L|No quiero seguir siendo pobre.
A|Primer plano|Alfonso suplica entre lágrimas frente a la puerta abierta|A|Por favor, no me abandones ahora.
L|Plano general|Laura entra en un automóvil negro de lujo bajo la lluvia|L|Perdóname. Elegí otra vida.
A|Plano general|Alfonso permanece inmóvil viendo alejarse el automóvil|A|Aquella noche te llevaste todo.
A|Plano medio|Alfonso cae de rodillas dentro de su habitación y llora|| 

# La noche mas triste
A|Plano detalle|Alfonso sostiene una vieja fotografía de ambos y la dobla lentamente|A|Todavía guardaba nuestros recuerdos.
A|Plano general|Alfonso sentado en una cama vacía bajo una tenue luz azul|A|La soledad comenzó a dormir conmigo.
A|Plano medio|Alfonso abre una nevera prácticamente vacía||
A|Plano detalle|Alfonso espera una respuesta mirando su teléfono apagado|A|Nunca volviste a escribirme.
A|Primer plano|Una lágrima cae por el rostro agotado de Alfonso|A|En qué momento dejé de valer para ti.
A|Plano medio|Alfonso recupera su viejo cuaderno de escritor desde una gaveta|A|Entonces recordé quién era.

# El descubrimiento de GeneLibros
A|Plano medio|Alfonso navega de madrugada frente a su vieja computadora|A|Una noche encontré GeneLibros.
A|Plano sobre hombro|Alfonso observa la pantalla del portátil reservada para captura real de GeneLibros|A|Entré en gene punto libroseller punto com.
A|Primer plano|La luz del portátil ilumina el rostro sorprendido de Alfonso|A|Tal vez todavía podía comenzar.
A|Plano detalle|Alfonso escribe el título de su libro en el teclado|A|Los sueños que no compraste.
A|Plano sobre hombro|Alfonso crea su proyecto editorial con una pantalla preparada para insertar GeneLibros|A|GeneLibros me ayudó a organizar mis ideas.
A|Plano medio|Alfonso escribe sus primeras páginas con una pequeña expresión de esperanza|A|Por primera vez dejé de sentirme derrotado.

# Nace un escritor
A|Plano sobre hombro|Alfonso organiza la estructura de capítulos en su computadora|A|Comencé a construir mi historia.
A|Plano detalle|Sus manos escriben junto a un cuaderno lleno de anotaciones|A|Cada recuerdo se convirtió en palabras.
A|Plano medio|Alfonso revisa cuidadosamente hojas impresas de su manuscrito|A|Corregí cada página una y otra vez.
A|Primer plano|Alfonso contempla un diseño de portada en su pantalla|A|Mi sueño comenzaba a tener forma.
A|Plano general|Alfonso trabaja durante la madrugada rodeado de tazas de café|A|Fueron meses de esfuerzo y desvelos.
A|Plano medio|Alfonso sostiene su primer manuscrito terminado contra su pecho|A|Lo logré. Escribí mi primer libro.

# El primer bestseller
A|Plano sobre hombro|Alfonso prepara la publicación digital de su primer libro|A|Finalmente decidí publicarlo.
A|Plano detalle|Su teléfono vibra con la primera notificación de venta|A|Alguien compró mi libro.
A|Primer plano|Alfonso lee comentarios de lectores con los ojos llorosos|A|Personas desconocidas creyeron en mí.
A|Plano medio|Alfonso graba contenido promocional de su libro en casa|A|Seguí trabajando para llegar a más lectores.
A|Plano general|Alfonso abre cajas llenas de ejemplares de su novela|A|Mi historia comenzó a viajar.
A|Primer plano|Alfonso sostiene emocionado un ejemplar con una medalla dorada en la portada|A|Mi primer libro se convirtió en bestseller.

# De pobre a millonario
A|Plano medio|Alfonso participa en una entrevista en un estudio profesional|A|GeneLibros me ayudó a transformar mi dolor.
A|Plano general|Alfonso firma ejemplares ante una fila de lectores adultos|A|Ahora mi historia pertenece a miles de personas.
A|Plano detalle|Alfonso firma un importante contrato editorial en una oficina elegante||
A|Plano medio|Alfonso recibe un reconocimiento durante una feria internacional del libro||
A|Plano general|Alfonso contempla la ciudad desde su nuevo apartamento de lujo|A|Mi vida había cambiado para siempre.
A|Primer plano|Alfonso sostiene su antiguo cuaderno desgastado|A|Pero nunca olvidé de dónde venía.

# La caida de Laura
L|Plano medio|Laura permanece en la entrada de una casa lujosa mientras la puerta se cierra|L|Ahora también me abandonaron a mí.
L|Primer plano|Laura llora frente a la puerta cerrada||
L|Plano general|Laura está sola en un banco público junto a su maleta|L|Perdí todo lo que había elegido.
L|Plano sobre hombro|Laura observa una exhibición de libros de Alfonso en una librería|L|Ese libro era de Alfonso.
L|Primer plano|Laura contempla sorprendida un cartel promocional con el retrato de Alfonso|L|No podía creerlo.
L|Plano general|Laura camina desamparada por una calle dominicana bajo la lluvia|L|Ojalá hubiera creído en ti.

# El reencuentro
A|Plano general|Alfonso sale de un evento editorial nocturno vestido de traje elegante||
AL|Plano a dos|Alfonso y Laura se encuentran frente a frente bajo la lluvia||
L|Primer plano|Laura mira a Alfonso desesperada con lágrimas en el rostro|L|Alfonso, perdóname por favor.
A|Primer plano|Alfonso mira a Laura con una profunda tristeza contenida|A|Yo te amaba de verdad.
L|Primer plano|Laura extiende su mano hacia Alfonso|L|Podemos empezar de nuevo.
AL|Plano medio|Alfonso entrega a Laura un paraguas y ayuda económica|A|Te ayudaré, pero no volveré contigo.

# El precio de no creer
A|Primer plano|Alfonso mira a Laura por última vez bajo la lluvia|A|Cuando no tenía nada te ofrecí todo lo que era.
A|Plano medio|Alfonso se despide con tristeza junto a la acera|A|Hoy tengo todo lo que querías.
L|Primer plano|Laura llora desconsoladamente sentada en la acera|A|Pero ya no soy tuyo.
A|Plano general|Alfonso se aleja lentamente sin mirar atrás||
A|Plano detalle|El bestseller de Alfonso descansa junto a su viejo cuaderno|A|Mi dolor se convirtió en mi historia.
A|Plano fijo|Libro protagonista sobre una mesa oscura con espacio para cierre de GeneLibros|A|GeneLibros. Tu historia todavía no ha terminado.
`;

const names = {
  A: 'alfonso',
  L: 'laura'
};

const charId = (key: string) =>
  `${ID}-character-${key}`;

const pad = (n: number) =>
  String(n).padStart(2, '0');

const blocks = raw.trim()
  .split(/^# /m)
  .filter(s => s.trim());

const wardrobe = (key: string, scene: number) => {
  if (key === 'A') {
    return scene <= 6
      ? 'Camisa azul desgastada, pantalón oscuro sencillo.'
      : 'Traje azul marino elegante, camisa blanca.';
  }

  return scene <= 2
    ? 'Blusa crema, jeans azules y zapatos sencillos.'
    : 'Ropa deteriorada, cabello desordenado y aspecto cansado.';
};

const acts = [0, 1, 2].map(actIndex => {
  const actId = `${ID}-act-${actIndex + 1}`;
  const seqId = `${actId}-sequence-1`;

  const selected = blocks
    .map((block, index) => ({ block, index }))
    .filter(({ index }) =>
      actIndex === 0 ? index < 3 :
      actIndex === 1 ? index >= 3 && index < 7 :
      index >= 7
    );

  return {
    id: actId,
    filmId: ID,
    order: actIndex + 1,
    title: ['La destrucción', 'El renacimiento', 'El arrepentimiento'][actIndex],
    dramaticObjective: [
      'Pobreza y abandono emocional',
      'Transformación mediante GeneLibros',
      'Éxito, arrepentimiento y despedida'
    ][actIndex],

    sequences: [{
      id: seqId,
      actId,
      order: 1,
      title: `Secuencia ${actIndex + 1}`,

      scenes: selected.map(({ block, index }) => {
        const lines = block.trim().split('\n');
        const title = lines.shift()!.trim();
        const sceneNo = index + 1;
        const sceneId = `${ID}-scene-${pad(sceneNo)}`;

        const shots = lines
          .filter(line => line.includes('|'))
          .map((line, shotIndex) => {
            const [cast, camera, action, voice, speech] =
              line.split('|').map(s => s.trim());

            const visible = cast.split('')
              .filter(k => k === 'A' || k === 'L');

            const identity = visible.map(k =>
              (k === 'A' ? ALFONSO : LAURA)
              + wardrobe(k, sceneNo)
            ).join(' ');

            const mood = sceneNo <= 3
              ? 'Paleta azul fría, grises, tristeza profunda.'
              : sceneNo <= 7
              ? 'Luz ámbar y dorada, esperanza y transformación.'
              : 'Lluvia, sombras profundas y melancolía nocturna.';

            return {
              id: `${sceneId}-shot-${pad(shotIndex + 1)}`,
              sceneId,
              order: shotIndex + 1,
              title: action,
              intention: title,
              durationSeconds: 6,
              camera,
              visualPrompt: `${camera}. ${action}. ${identity} ${mood} ${STYLE}`,
              spokenText: speech || '',
              ...(voice && speech
                ? { speakerId: charId(names[voice as 'A' | 'L']) }
                : {}),
              characterIds: visible.map(k =>
                charId(names[k as 'A' | 'L'])
              ),
              strategy: 'cinematic-video-candidate',
              takes: [],
              metadata: {
                curatedPrompt: true,
                voiceOver: true,
                onCameraDialogue: false,
                lipsyncStatus: 'not-needed',
                providerCalls: 0,
                photoFilename: `E${pad(sceneNo)}-P${pad(shotIndex + 1)}.jpg`
              }
            };
          });

        return {
          id: sceneId,
          sequenceId: seqId,
          order: sceneNo,
          title,
          summary: shots.map(s => s.title).join('. '),
          durationSeconds: shots.length * 6,
          timeIndex: index * 36,
          characterIds: [...new Set(
            shots.flatMap(s => s.characterIds)
          )],
          narrativeGoal: title,
          emotionalGoal: sceneNo <= 3
            ? 'Tristeza devastadora'
            : sceneNo <= 7
            ? 'Esperanza y superación'
            : 'Arrepentimiento y despedida dolorosa',
          continuityNotes: [
            'Mantener identidad facial de cada personaje.',
            'Referencias fotográficas JPG en formato 16:9.',
            'Un único movimiento cinematográfico por toma.',
            'Insertar capturas reales de GeneLibros en postproducción.'
          ],
          shots
        };
      })
    }]
  };
});

const profiles = [
  {
    key: 'alfonso',
    name: 'Alfonso',
    age: 26,
    role: 'Protagonista',
    appearance: ALFONSO,
    timbre: 'Masculina dominicana, joven, profunda, triste y contenida.'
  },
  {
    key: 'laura',
    name: 'Laura',
    age: 25,
    role: 'Exnovia de Alfonso',
    appearance: LAURA,
    timbre: 'Femenina dominicana, joven, fría al inicio y arrepentida al final.'
  }
];

const film = FilmV7Schema.parse({
  id: ID,
  title: TITLE,
  premise: story,
  durationMinutes: 6,
  genre: 'Drama romántico y superación',
  audience: 'Público adulto general',
  visualStyle: STYLE,
  language: 'es',
  aspectRatio: '16:9',
  budgetUsd: 0,
  acts,

  characters: profiles.map(p => ({
    id: charId(p.key),
    filmId: ID,
    name: p.name,
    age: p.age,
    role: p.role,
    appearance: p.appearance,
    identityLock: p.appearance,
    immutableTraits: [p.appearance],
    personality: p.timbre,
    voiceProfileId: `${ID}-voice-${p.key}`,
    metadata: {
      canonicalImageApproved: false,
      castingStatus: 'pending'
    }
  })),

  createdAt: now,
  updatedAt: now,

  metadata: {
    storyTreatmentApproved: true,
    copyrightStatus: 'original-fiction',
    productionMode: 'PREPRODUCTION_ONLY',
    locationalSetting: 'República Dominicana',
    brands: ['GeneLibros', 'LibroSeller'],
    brandUrl: 'https://gene.libroseller.com/',
    bookTitle: 'Los sueños que no compraste',
    brandPolicy: 'Capturas reales y logotipos en postproducción.',
    musicPrompt: 'Piano melancólico a 62 BPM, violonchelo, cuerdas suaves y silencios dramáticos. Sin voces.',
    moneySpentUsd: 0
  }
});

const voiceProfiles = profiles.map(p =>
  VoiceProfileSchema.parse({
    id: `${ID}-voice-${p.key}`,
    characterId: charId(p.key),
    provider: 'unassigned',
    language: 'es-DO',
    accent: 'dominicano',
    ageProfile: String(p.age),
    timbre: p.timbre,
    speed: 1,
    approved: false,
    rightsStatus: 'unknown',
    voiceVersion: 1
  })
);

async function main() {
  const scenes = indexedScenes(film);
  const shots = scenes.flatMap(s => s.shots);
  const seconds = shots.reduce(
    (sum, s) => sum + s.shot.durationSeconds, 0
  );

  if (
    scenes.length !== 10 ||
    shots.length !== 60 ||
    seconds !== 360 ||
    scenes.some(s => s.shots.length !== 6)
  ) {
    throw new Error('Duración o cantidad de tomas incorrecta');
  }

  if (await v7FilmBundleExists(ID)) {
    console.log('La película ya existe. No se sobrescribirá.');
  } else {
    await saveV7FilmBundle({
      film,
      assets: [],
      voiceProfiles,
      workflow: createInitialV7Workflow(now),
      creationInput: {
        title: TITLE,
        story,
        durationMinutes: 6,
        genre: film.genre,
        aspectRatio: '16:9',
        language: 'es',
        budgetUsd: 0,
        quality: 'cine'
      }
    });
  }

  const stored = await readV7FilmBundle(ID);
  const savedScenes = indexedScenes(stored.film);
  const savedShots = savedScenes.flatMap(s => s.shots);

  console.log('\n====================================');
  console.log(' VIRALCINE V7 - PELICULA INSTALADA');
  console.log('====================================');
  console.log('ID: ' + ID);
  console.log('Escenas: ' + savedScenes.length);
  console.log('Tomas: ' + savedShots.length);
  console.log('Segundos: ' + savedShots.reduce((n,s) =>
    n + s.shot.durationSeconds, 0));
  console.log('Archivo: ' + v7FilmBundlePath(ID));
  console.log('Costo de instalacion: US$0');
  console.log('\nABRIR PELICULA:');
  console.log('http://127.0.0.1:3010/v7/films/' + ID + '?tab=studio');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});