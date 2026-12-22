/**
 * Genera una imagen con Gemini (Vertex o AI Studio) a partir de imágenes de
 * referencia + texto, y la guarda como JPG del tamaño que Veo espera (1280×720, o 720×1280 en vertical).
 * Lo reemplazado se mueve a «archivo»; nunca se borra.
 */
import { execFile } from 'node:child_process';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { googleClient, videoPlatform } from '@/lib/v7/production/scene-veo-engine';
import { FRAME_FORMATS, fillFrameFilter, type FrameFormat } from '@/lib/v7/production/frame-format';

const run = promisify(execFile);
const exists = (f: string) => access(f).then(() => true, () => false);
export const IMAGE_MODELS = process.env.V7_IMAGE_MODEL?.trim() ? [process.env.V7_IMAGE_MODEL.trim()] : ['gemini-2.5-flash-image', 'gemini-3-pro-image-preview'];
export const IMAGE_USD = 0.04;

export type ImageRef = { inlineData: { mimeType: string; data: string } };

export async function imageRef(file: string): Promise<ImageRef> {
  const ext = path.extname(file).toLowerCase();
  const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  return { inlineData: { mimeType, data: (await readFile(file)).toString('base64') } };
}

export async function archiveFile(file: string) {
  if (!(await exists(file))) return;
  const dir = path.join(path.dirname(file), 'archivo');
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  await rename(file, path.join(dir, path.basename(file, path.extname(file)) + '-' + stamp + path.extname(file)));
}

export class GeminiImageMaker {
  private modelIndex = 0;
  private quotaRetries = 0;
  private ai = (() => {
    const platform = videoPlatform();
    return googleClient(platform, platform === 'vertex' ? (process.env.V7_QA_LOCATION?.trim() || 'global') : undefined);
  })();

  async make(refs: ImageRef[], prompt: string, out: string, frame: FrameFormat = FRAME_FORMATS['16:9']): Promise<string> {
    for (;;) {
      const model = IMAGE_MODELS[this.modelIndex];
      try {
        const res = await this.ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [...refs, { text: prompt }] }],
          config: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: frame.ratio } }
        });
        const parts = res.candidates?.[0]?.content?.parts ?? [];
        const img = parts.find((p) => p.inlineData?.data && p.inlineData.mimeType?.startsWith('image/'));
        if (!img?.inlineData?.data) {
          const why = res.candidates?.[0]?.finishReason ?? res.promptFeedback?.blockReason ?? 'sin imagen';
          const said = parts.map((p) => p.text).filter(Boolean).join(' ').slice(0, 200);
          throw new Error('Google no devolvió imagen (' + why + ')' + (said ? ': ' + said : '') + '. Reformula o prueba de nuevo (no se cobra imagen no creada).');
        }
        await mkdir(path.dirname(out), { recursive: true });
        const tmp = out + '.tmp' + (img.inlineData.mimeType?.includes('png') ? '.png' : '.jpg');
        await writeFile(tmp, Buffer.from(img.inlineData.data, 'base64'));
        await archiveFile(out);
        try {
          await run('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', tmp, '-vf', fillFrameFilter(frame), '-q:v', '2', out]);
        } finally { await rm(tmp, { force: true }); }
        this.quotaRetries = 0;
        return model;
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        if (/404|NOT_FOUND|not found|is not supported/i.test(msg) && this.modelIndex < IMAGE_MODELS.length - 1) { this.modelIndex++; continue; }
        // 429 = límite por minuto de Google: no se creó imagen ni se cobra. Se espera y se reintenta.
        if (/"code":\s*429|\b429\b|RESOURCE_EXHAUSTED|Resource exhausted/i.test(msg) && this.quotaRetries < 6) {
          const wait = Math.min(90, 15 * 2 ** this.quotaRetries);
          this.quotaRetries++;
          process.stdout.write(`(límite de Google, espero ${wait} s) `);
          await new Promise((r) => setTimeout(r, wait * 1000));
          continue;
        }
        throw new Error(msg.replace(/\s+/g, ' ').slice(0, 300));
      }
    }
  }
}
