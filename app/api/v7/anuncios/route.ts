import { NextResponse } from 'next/server';
import { localAdminAuthorized, localOriginAllowed } from '@/lib/v7/security/local-studio-session';
import { parseAdBrief } from '@/lib/v7/ads/ad-brief';
import { finishAd } from '@/lib/v7/ads/ad-finisher';
import { adBudget, createAdFilm, generateAdDraft, listAdDrafts, listAdFilms } from '@/lib/v7/ads/ad-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const noStore = { 'Cache-Control': 'private, no-store' };
const fail = (status: number, error: unknown) =>
  NextResponse.json({ ok: false, error: (error instanceof Error ? error.message : String(error)).slice(0, 600) }, { status, headers: noStore });

/** Variantes con su presupuesto estimado (para mostrarlas sin recalcular en el navegador). */
function withBudgets<T extends { variants: Array<{ totalSeconds: number; beats: unknown[] }> }>(draft: T) {
  return { ...draft, variants: draft.variants.map((v) => ({ ...v, budget: adBudget(v.totalSeconds, v.beats.length) })) };
}

/** MODO ANUNCIO: anuncios del estudio y últimos borradores de guiones. */
export async function GET(request: Request) {
  if (!localOriginAllowed(request)) return fail(403, 'El modo anuncio funciona en el estudio local (tu PC).');
  try {
    const drafts = await listAdDrafts(5);
    return NextResponse.json({ ok: true, ads: await listAdFilms(), drafts: drafts.map(withBudgets), providerCalls: 0 }, { headers: noStore });
  } catch (error) {
    return fail(500, error);
  }
}

export async function POST(request: Request) {
  if (!localOriginAllowed(request) || !localAdminAuthorized(request)) {
    return fail(403, 'Abre ViralCine desde 127.0.0.1 para habilitar la sesión local del estudio.');
  }
  if (Number(request.headers.get('content-length') || 0) > 32000) return fail(413, 'Solicitud demasiado grande.');
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return fail(400, 'JSON inválido.'); }
  try {
    if (body.action === 'guiones') {
      const parsed = parseAdBrief(body.brief);
      if (!parsed.ok) return NextResponse.json({ ok: false, error: 'Revisa la ficha: ' + parsed.errors.join(' · '), errors: parsed.errors }, { status: 400, headers: noStore });
      const draft = await generateAdDraft(parsed.brief);
      return NextResponse.json({ ok: true, draft: withBudgets(draft) }, { headers: noStore });
    }
    if (body.action === 'crear') {
      const draftId = typeof body.draftId === 'string' ? body.draftId : '';
      const variant = Number(body.variant);
      if (!Number.isInteger(variant) || variant < 0) return fail(400, 'Variante inválida.');
      const result = await createAdFilm(draftId, variant);
      return NextResponse.json({ ok: true, ...result, nextUrl: '/v7/films/' + encodeURIComponent(result.filmId) + '?tab=studio', providerCalls: 0 }, { headers: noStore });
    }
    if (body.action === 'acabado') {
      const filmId = typeof body.filmId === 'string' ? body.filmId : '';
      if (!/^film-[a-z0-9-]{2,120}$/.test(filmId)) return fail(400, 'Anuncio inválido.');
      return NextResponse.json({ ok: true, result: await finishAd(filmId), providerCalls: 0 }, { headers: noStore });
    }
    return fail(400, 'Acción no permitida.');
  } catch (error) {
    return fail(409, error);
  }
}
