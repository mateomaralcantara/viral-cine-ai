import nextEnv from '@next/env';
import path from 'node:path';
import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { readV7FilmBundle, v7FilmRoot } from '../lib/v7/storage/film-store';
import { serieOf, readSheet, writeSheet, sheetPath } from '../lib/v7/production/character-identity';

nextEnv.loadEnvConfig(process.cwd());

async function main() {
  const id = 'film-alfonso-genelibros-v7';
  const { film } = await readV7FilmBundle(id);
  const serie = serieOf(film);

  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error('Falta ELEVENLABS_API_KEY');

  const archivo = path.join(v7FilmRoot(id), 'voces', 'casting.json');
  const casting = JSON.parse(await readFile(archivo, 'utf8'));

  const ficha = await readSheet(serie, 'laura');
  if (!ficha) throw new Error('No existe la ficha de Laura');

  const res = await fetch('https://api.elevenlabs.io/v1/voices', {
    headers: { 'xi-api-key': key }
  });

  if (!res.ok) throw new Error('ElevenLabs: HTTP ' + res.status);

  const data = await res.json();

  const mujeres = (data.voices ?? []).filter(
    (v: { voice_id: string; name: string; labels?: Record<string, string> }) => v.labels?.gender?.toLowerCase() === 'female'
      && v.voice_id !== casting.alfonso?.voiceId
  );

  const voz = mujeres.find((v: { name: string; labels?: Record<string, string> }) =>
    /spanish|latin|español/i.test(
      JSON.stringify(v.labels)
    )
  ) ?? mujeres.find((v: { name: string; labels?: Record<string, string> }) =>
    /sarah|lily|jessica|charlotte/i.test(v.name)
  ) ?? mujeres[0];

  if (!voz) throw new Error('No hay voces femeninas disponibles');

  const stamp = Date.now();

  await copyFile(archivo, archivo + '.' + stamp + '.bak');

  const fichaPath = sheetPath(serie, 'laura');
  await copyFile(fichaPath, fichaPath + '.' + stamp + '.bak');

  casting.laura = {
    voiceId: voz.voice_id,
    name: voz.name
  };

  ficha.voz = {
    voiceId: voz.voice_id,
    nombre: voz.name
  };

  await writeFile(archivo, JSON.stringify(casting, null, 2));
  await writeSheet(serie, ficha);

  console.log('ALFONSO: ' + casting.alfonso.name);
  console.log('LAURA: ' + voz.name);
  console.log('CASTING CORREGIDO');
}

main().catch(e => {
  console.error(e.message);
  process.exitCode = 1;
});