import { z } from 'zod';
import { hasMaster, listPhotos, readSheet, serieOf, writeSheet, uniqueKey, nextOrder, newSheet, characterKeyFromId } from '@/lib/v7/production/character-identity';
import { VoiceProfileSchema } from '@/lib/v7/domain/voice-profile';
import { mutateFilm, readFilm } from '../film-context';
import { cleanText, FilmIdSchema, untrusted } from '../guard';
import { notFound } from '../errors';
import { defineTool, out } from './define';

const CharacterKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,60}$/, 'Clave de personaje inválida (minúsculas, números, guiones).');

async function findCharacter(ctx: Parameters<typeof readFilm>[0], filmId: string, key: string) {
  const bundle = await readFilm(ctx, filmId);
  const c = bundle.film.characters.find((x) => characterKeyFromId(x.id) === key);
  if (!c) throw notFound('No existe el personaje «' + key + '» en esta película.');
  return { bundle, character: c, serie: serieOf(bundle.film) };
}

export const castingTools = [
  defineTool({
    name: 'create_character', title: 'Crear personaje', category: 'Casting', phase: 2, status: 'operativa', kind: 'write', scope: 'viralcine.write', family: 'casting',
    description: 'Añade un personaje a la película (con aspecto fijo para la continuidad) y crea su ficha en la serie. Sin imagen ni gasto: el retrato maestro se aprueba a mano en el estudio.',
    input: { filmId: FilmIdSchema, name: cleanText(120, 1), role: cleanText(240, 1), age: z.number().int().min(1).max(120).optional(), appearance: cleanText(1200, 10), personality: cleanText(1200).default(''), voice: cleanText(400).default(''), hasImage: z.boolean().default(true) },
    output: out({ key: z.string(), version: z.number() }),
    handler: async (ctx, a) => {
      const { film } = await readFilm(ctx, a.filmId);
      const serie = serieOf(film);
      const key = await uniqueKey(serie, a.name);
      const id = a.filmId + '-character-' + key;
      const appearance = a.hasImage ? a.appearance : 'Voz en off, sin imagen';
      const r = await mutateFilm(ctx, a.filmId, 'character.create', `Personaje «${a.name}» (${key})`, (b) => {
        if (b.film.characters.some((c) => c.id === id)) throw new Error('Ese personaje ya existe.');
        b.film.characters.push({ id, filmId: a.filmId, name: a.name, role: a.role, age: a.age, appearance, personality: a.personality, identityLock: appearance, immutableTraits: [appearance], voiceProfileId: a.filmId + '-voice-' + key, metadata: { canonicalImageApproved: false, castingStatus: 'pending', createdVia: 'mcp' } });
        b.voiceProfiles.push(VoiceProfileSchema.parse({ id: a.filmId + '-voice-' + key, characterId: id, provider: 'unassigned', language: film.language, timbre: a.voice, speed: 1, approved: false, rightsStatus: 'unknown', voiceVersion: 1, emotionPresets: {}, pronunciationDictionary: {} }));
        return b;
      });
      if (a.hasImage && !(await readSheet(serie, key))) await writeSheet(serie, { ...newSheet(key, a.name, appearance), notas: a.role, orden: await nextOrder(serie) });
      return { ok: true, key, characterId: id, version: r.version };
    }
  }),
  defineTool({
    name: 'get_character', title: 'Ver personaje', category: 'Casting', phase: 1, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'casting',
    description: 'Ficha de un personaje: aspecto fijo (Identity Lock), rasgos inmutables, voz asignada, fotos de referencia y si su retrato maestro está aprobado.',
    input: { filmId: FilmIdSchema, key: CharacterKey },
    output: out({ character: z.looseObject({ key: z.string() }) }),
    handler: async (ctx, a) => {
      const { bundle, character, serie } = await findCharacter(ctx, a.filmId, a.key);
      const sheet = await readSheet(serie, a.key);
      const voice = bundle.voiceProfiles.find((v) => v.id === character.voiceProfileId);
      return {
        ok: true,
        character: { key: a.key, name: character.name, role: character.role, age: character.age ?? null },
        creative: untrusted({ appearance: character.appearance, identityLock: character.identityLock, immutableTraits: character.immutableTraits, personality: character.personality, wardrobe: sheet?.vestuarios ?? {} }),
        identity: { sheet: Boolean(sheet), masterPortrait: sheet ? await hasMaster(serie, a.key) : false, masterApproved: Boolean(sheet?.aprobado), approvedAt: sheet?.aprobado?.fecha ?? null, referencePhotos: sheet ? (await listPhotos(serie, a.key)).length : 0 },
        voice: { assigned: sheet?.voz ?? null, profile: voice ? { provider: voice.provider, approved: voice.approved, rightsStatus: voice.rightsStatus, version: voice.voiceVersion } : null }
      };
    }
  }),
  defineTool({
    name: 'lock_identity', title: 'Fijar identidad', category: 'Casting', phase: 2, status: 'parcial', gap: 'Fija el Identity Lock textual (aspecto y rasgos inmutables). La aprobación del retrato maestro sigue siendo manual en el estudio, por diseño.',
    kind: 'write', scope: 'viralcine.write', family: 'casting',
    description: 'Fija el Identity Lock de un personaje: descripción física exacta y rasgos inmutables que todas las tomas deben respetar. Versionado. La aprobación del retrato maestro (imagen) solo se hace en el estudio, a mano.',
    input: { filmId: FilmIdSchema, key: CharacterKey, identityLock: cleanText(1200, 20), immutableTraits: z.array(cleanText(300, 2)).min(1).max(20), reason: cleanText(500, 3) },
    output: out({ version: z.number() }),
    handler: async (ctx, a) => {
      await findCharacter(ctx, a.filmId, a.key);
      const r = await mutateFilm(ctx, a.filmId, 'character.identity-lock', `${a.key}: ${a.reason}`, (b) => {
        const c = b.film.characters.find((x) => characterKeyFromId(x.id) === a.key)!;
        c.identityLock = a.identityLock; c.immutableTraits = a.immutableTraits;
        if (!/sin imagen/i.test(c.appearance)) c.appearance = a.identityLock;
        c.metadata = { ...c.metadata, identityLockedAt: new Date().toISOString(), identityLockedBy: ctx.userId };
        return b;
      });
      return { ok: true, key: a.key, version: r.version, masterPortraitApproval: 'manual-en-el-estudio' };
    }
  }),
  defineTool({
    name: 'assign_voice', title: 'Asignar voz', category: 'Casting', phase: 2, status: 'operativa', kind: 'write', scope: 'viralcine.write', family: 'voice',
    description: 'Asigna una voz de ElevenLabs (voiceId) a un personaje (Voice DNA). No llama a ElevenLabs ni gasta créditos; la voz se usa cuando una persona autorice generar voces.',
    input: { filmId: FilmIdSchema, key: CharacterKey, voiceId: z.string().regex(/^[A-Za-z0-9]{10,40}$/, 'voiceId de ElevenLabs inválido.'), voiceName: cleanText(120, 1), rights: z.enum(['owned', 'licensed', 'consented', 'provider-stock']), reason: cleanText(500, 3) },
    output: out({ version: z.number() }),
    handler: async (ctx, a) => {
      const { serie } = await findCharacter(ctx, a.filmId, a.key);
      const r = await mutateFilm(ctx, a.filmId, 'character.voice', `${a.key} → ${a.voiceName}: ${a.reason}`, (b) => {
        const c = b.film.characters.find((x) => characterKeyFromId(x.id) === a.key)!;
        const v = b.voiceProfiles.find((x) => x.id === c.voiceProfileId);
        if (v) { v.provider = 'elevenlabs'; v.providerVoiceId = a.voiceId; v.rightsStatus = a.rights; v.voiceVersion += 1; v.approved = false; }
        return b;
      });
      const sheet = await readSheet(serie, a.key);
      if (sheet) await writeSheet(serie, { ...sheet, voz: { voiceId: a.voiceId, nombre: a.voiceName } });
      return { ok: true, key: a.key, version: r.version, voiceApproved: false, note: 'La voz queda pendiente de aprobación humana en el estudio.' };
    }
  })
];
