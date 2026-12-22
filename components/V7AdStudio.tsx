'use client';

import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Download, Megaphone, LoaderCircle, Package, Sparkles, TriangleAlert, Wand2 } from 'lucide-react';
import { AD_DURATIONS, AD_PLATFORMS, type AdPlatform } from '@/lib/v7/ads/ad-brief';
import { AD_FORMATS, AD_FORMAT_KEYS, type AdFormatKey } from '@/lib/v7/ads/ad-formats';
import { ensureLocalStudioSession } from '@/lib/v7/security/local-studio-client';

type Check = { ok: boolean; label: string; points: number; max: number; tip?: string };
type Beat = { role: string; type: 'dialogo' | 'voz' | 'imagen'; speaker: string; line: string; screenText: string; camera: string; description: string; seconds: number; showsProduct: boolean };
type Variant = {
  index: number; formato: AdFormatKey; angulo: string; gancho: string; ganchoPantalla: string; copy: string; hashtags: string[];
  beats: Beat[]; totalSeconds: number; characters: Array<{ key: string; name: string; image: boolean }>;
  score: { score: number; grade: string; checks: Check[]; risks: string[] };
  budget: { total: number };
};
type Draft = { id: string; createdAt: string; model: string; variants: Variant[]; created: Record<string, string>; brief: { marca: string; producto: string } };
type AdFile = { name: string; bytes: number };
type AdItem = {
  filmId: string; title: string; marca: string; formato: AdFormatKey; plataforma: AdPlatform; score: number; grade: string;
  shots: number; seconds: number; createdAt: string; montaje: boolean; acabado: { folder: string; files: AdFile[] } | null; studioUrl: string;
};

const EMPTY = {
  marca: '', producto: '', descripcion: '', aspectoProducto: '', publico: '', dolor: '', beneficio: '', oferta: '', prueba: '',
  cta: '', contacto: '', plataforma: 'tiktok' as AdPlatform, duracion: 30 as 15 | 30 | 45, formatos: ['problema-solucion', 'ugc-testimonio', 'micro-drama'] as AdFormatKey[],
  tono: '', variantes: 3, colorPrimario: '#FFD400', colorSecundario: '#111111', prohibido: '', idioma: 'es' as 'es' | 'en'
};
const STORAGE = 'viralcine.anuncios.ficha';
const ROLE_LABEL: Record<string, string> = { gancho: 'Gancho', problema: 'Problema', solucion: 'Solución', demo: 'Demo', prueba: 'Prueba', oferta: 'Oferta', cta: 'Llamada a la acción' };
const FILE_LABEL: Record<string, string> = { 'anuncio-9x16.mp4': 'Video 9:16 (TikTok, Reels, Shorts)', 'anuncio-4x5.mp4': 'Video 4:5 (feed)', 'anuncio-1x1.mp4': 'Video 1:1 (cuadrado)', 'paquete.json': 'Paquete para CAPTIA (paquete.json)', 'publicacion.txt': 'Texto y hashtags' };
const size = (b: number) => b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
const fileUrl = (filmId: string, name: string, download = false) => `/api/v7/anuncios/archivo?filmId=${encodeURIComponent(filmId)}&nombre=${encodeURIComponent(name)}${download ? '&descargar=1' : ''}`;

export default function V7AdStudio() {
  const [brief, setBrief] = useState(EMPTY);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ads, setAds] = useState<AdItem[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    try { const saved = localStorage.getItem(STORAGE); if (saved) setBrief({ ...EMPTY, ...JSON.parse(saved) }); } catch { /* ficha guardada dañada */ }
    void refresh(true);
  }, []);
  useEffect(() => { try { localStorage.setItem(STORAGE, JSON.stringify(brief)); } catch { /* sin almacenamiento */ } }, [brief]);

  async function refresh(loadDraft = false) {
    try {
      const res = await fetch('/api/v7/anuncios', { cache: 'no-store' });
      const body = await res.json() as { ok?: boolean; ads?: AdItem[]; drafts?: Draft[]; error?: string };
      if (!res.ok || !body.ok) throw new Error(body.error || 'No pude leer los anuncios.');
      setAds(body.ads ?? []);
      if (loadDraft && body.drafts?.[0]) setDraft(body.drafts[0]);
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
  }

  async function post<T>(payload: Record<string, unknown>): Promise<T> {
    await ensureLocalStudioSession();
    const res = await fetch('/api/v7/anuncios', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const body = await res.json() as T & { ok?: boolean; error?: string };
    if (!res.ok || !body.ok) throw new Error(body.error || 'La acción falló.');
    return body;
  }

  async function writeScripts() {
    setBusy('guiones');
    setMessage('Escribiendo guiones con IA (30–90 s, unos céntimos)…');
    try {
      const body = await post<{ draft: Draft }>({ action: 'guiones', brief: { ...brief, duracion: Number(brief.duracion), variantes: Number(brief.variantes) } });
      setDraft(body.draft);
      setMessage(`Listo: ${body.draft.variants.length} guiones, ordenados de mejor a peor puntuación.`);
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }

  async function createAd(variant: number) {
    if (!draft) return;
    setBusy('crear-' + variant);
    try {
      const body = await post<{ filmId: string; nextUrl: string; created: boolean }>({ action: 'crear', draftId: draft.id, variant });
      setDraft({ ...draft, created: { ...draft.created, [String(variant)]: body.filmId } });
      setMessage(body.created ? 'Anuncio creado. Ábrelo en el estudio para producirlo.' : 'Ese anuncio ya estaba creado.');
      await refresh();
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }

  async function finish(filmId: string) {
    setBusy('acabado-' + filmId);
    setMessage('Haciendo el acabado para redes (1–3 minutos, gratis)…');
    try {
      await post({ action: 'acabado', filmId });
      setMessage('Acabado listo: descarga los videos y el paquete para publicar.');
      await refresh();
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }

  const set = <K extends keyof typeof EMPTY>(key: K, value: (typeof EMPTY)[K]) => setBrief((b) => ({ ...b, [key]: value }));
  const toggleFormat = (k: AdFormatKey) => setBrief((b) => {
    const has = b.formatos.includes(k);
    const next = has ? b.formatos.filter((x) => x !== k) : [...b.formatos, k].slice(-4);
    return { ...b, formatos: next.length ? next : b.formatos };
  });
  const ready = brief.marca.trim().length >= 2 && brief.producto.trim().length >= 2 && brief.descripcion.trim().length >= 20 && brief.publico.trim().length >= 3 && brief.beneficio.trim().length >= 3 && brief.cta.trim().length >= 2;

  return (
    <main className="mx-auto min-h-screen max-w-[1500px] px-4 py-6 md:px-8">
      <header className="panel rounded-3xl p-6 md:p-8">
        <div className="flex items-center gap-3 text-amber-300">
          <Megaphone className="h-6 w-6" />
          <span className="text-xs font-black uppercase tracking-[.24em]">ViralCine · Modo anuncio</span>
        </div>
        <h1 className="mt-3 text-3xl font-black md:text-5xl">Anuncios virales con calidad de cine</h1>
        <p className="mt-3 max-w-3xl leading-7 text-slate-400">
          Rellena la ficha de tu producto, la IA escribe varias versiones con ganchos distintos, las puntúa antes de gastar y
          produces la mejor en vertical con el mismo estudio de las películas. Al final, el acabado añade subtítulos grandes,
          gancho y llamada a la acción, y deja el paquete listo para publicar con CAPTIA.
        </p>
        <ol className="mt-5 grid gap-2 text-sm text-slate-300 md:grid-cols-5">
          {['Ficha del producto', 'Guiones puntuados', 'Crear el anuncio', 'Producir en el estudio', 'Acabado y paquete'].map((s, i) => (
            <li key={s} className="rounded-xl border border-slate-700/60 px-3 py-2"><b className="text-amber-300">{i + 1}.</b> {s}</li>
          ))}
        </ol>
        <a href="/v7" className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-violet-300 hover:text-violet-200">← Volver a películas</a>
      </header>

      {message && <p role="status" className="mt-4 rounded-2xl border border-amber-400/30 bg-amber-500/[.08] px-4 py-3 text-sm font-bold text-amber-200">{message}</p>}

      <section className="mt-6 grid gap-6 xl:grid-cols-[.95fr_1.05fr]">
        <div className="panel rounded-3xl p-5 md:p-7">
          <h2 className="text-2xl font-black">1 · FICHA DEL PRODUCTO</h2>
          <p className="text-sm text-slate-500">Solo datos reales: la IA no inventa cifras, premios ni testimonios.</p>
          <div className="mt-5 grid gap-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Marca *"><input className="field" value={brief.marca} onChange={(e) => set('marca', e.target.value)} placeholder="Ej. MonseoWeb" /></Field>
              <Field label="Producto o servicio *"><input className="field" value={brief.producto} onChange={(e) => set('producto', e.target.value)} placeholder="Ej. Página web profesional en 7 días" /></Field>
            </div>
            <Field label="Descripción *"><textarea className="field min-h-24" value={brief.descripcion} onChange={(e) => set('descripcion', e.target.value)} placeholder="Qué es, cómo funciona y qué lo hace distinto." /></Field>
            <Field label="Cómo se ve el producto (para que salga igual en todas las tomas)"><input className="field" value={brief.aspectoProducto} onChange={(e) => set('aspectoProducto', e.target.value)} placeholder="Ej. web en un portátil plateado, diseño blanco y azul" /></Field>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Público *"><input className="field" value={brief.publico} onChange={(e) => set('publico', e.target.value)} placeholder="Ej. dueños de negocios locales" /></Field>
              <Field label="Dolor del cliente"><input className="field" value={brief.dolor} onChange={(e) => set('dolor', e.target.value)} placeholder="Ej. nadie los encuentra en Google" /></Field>
              <Field label="Beneficio principal *"><input className="field" value={brief.beneficio} onChange={(e) => set('beneficio', e.target.value)} placeholder="Ej. más clientes por WhatsApp" /></Field>
              <Field label="Oferta"><input className="field" value={brief.oferta} onChange={(e) => set('oferta', e.target.value)} placeholder="Ej. dominio gratis el primer año" /></Field>
              <Field label="Pruebas reales"><input className="field" value={brief.prueba} onChange={(e) => set('prueba', e.target.value)} placeholder="Ej. 120 negocios atendidos" /></Field>
              <Field label="Llamada a la acción *"><input className="field" value={brief.cta} onChange={(e) => set('cta', e.target.value)} placeholder="Ej. Escríbenos por WhatsApp" /></Field>
              <Field label="Contacto o usuario"><input className="field" value={brief.contacto} onChange={(e) => set('contacto', e.target.value)} placeholder="Ej. @monseoweb" /></Field>
              <Field label="Tono"><input className="field" value={brief.tono} onChange={(e) => set('tono', e.target.value)} placeholder="Ej. cercano y con humor" /></Field>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Plataforma">
                <select className="field" value={brief.plataforma} onChange={(e) => set('plataforma', e.target.value as AdPlatform)}>
                  {(Object.keys(AD_PLATFORMS) as AdPlatform[]).map((k) => <option key={k} value={k}>{AD_PLATFORMS[k].label}</option>)}
                </select>
              </Field>
              <Field label="Duración">
                <div className="flex gap-2">
                  {AD_DURATIONS.map((d) => (
                    <button key={d} type="button" className={`${brief.duracion === d ? 'button-primary' : 'button-secondary'} whitespace-nowrap px-3`} onClick={() => set('duracion', d)}>{d} s</button>
                  ))}
                </div>
              </Field>
              <Field label="Versiones">
                <input className="field" type="number" min={1} max={6} value={brief.variantes} onChange={(e) => set('variantes', Math.max(1, Math.min(6, Number(e.target.value) || 1)))} />
              </Field>
            </div>
            <Field label="Formatos (hasta 4)">
              <div className="grid gap-2 md:grid-cols-2">
                {AD_FORMAT_KEYS.map((k) => (
                  <label key={k} className={`cursor-pointer rounded-xl border px-3 py-2 text-sm ${brief.formatos.includes(k) ? 'border-amber-400/60 bg-amber-500/[.08]' : 'border-slate-700/60'}`}>
                    <input type="checkbox" className="mr-2" checked={brief.formatos.includes(k)} onChange={() => toggleFormat(k)} />
                    <b>{AD_FORMATS[k].label}</b>
                    <span className="block text-xs text-slate-400">{AD_FORMATS[k].description}</span>
                  </label>
                ))}
              </div>
            </Field>
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Color de marca"><input className="field h-11" type="color" value={brief.colorPrimario} onChange={(e) => set('colorPrimario', e.target.value.toUpperCase())} /></Field>
              <Field label="Color secundario"><input className="field h-11" type="color" value={brief.colorSecundario} onChange={(e) => set('colorSecundario', e.target.value.toUpperCase())} /></Field>
              <Field label="Idioma">
                <select className="field" value={brief.idioma} onChange={(e) => set('idioma', e.target.value as 'es' | 'en')}><option value="es">Español</option><option value="en">Inglés</option></select>
              </Field>
            </div>
            <Field label="Lo que NO se puede prometer"><input className="field" value={brief.prohibido} onChange={(e) => set('prohibido', e.target.value)} placeholder="Ej. no prometer primer lugar en Google" /></Field>
            <button type="button" className="button-primary" disabled={!ready || busy !== null} onClick={() => void writeScripts()}>
              {busy === 'guiones' ? <LoaderCircle className="mr-2 inline h-4 w-4 animate-spin" /> : <Wand2 className="mr-2 inline h-4 w-4" />}
              Escribir {brief.variantes} guion{brief.variantes === 1 ? '' : 'es'} con IA (céntimos)
            </button>
            {!ready && <p className="text-xs text-slate-500">Completa los campos con * para continuar.</p>}
          </div>
        </div>

        <div className="panel rounded-3xl p-5 md:p-7">
          <h2 className="text-2xl font-black">2 · GUIONES PUNTUADOS</h2>
          <p className="text-sm text-slate-500">Puntuación gratis antes de producir: gancho, producto visible pronto, marca, llamada a la acción, ritmo y promesas de riesgo.</p>
          {!draft && <p className="mt-6 text-sm text-slate-400">Todavía no hay guiones. Rellena la ficha y pulsa «Escribir guiones».</p>}
          {draft && (
            <div className="mt-5 grid gap-4">
              <p className="text-xs text-slate-500">{draft.brief.marca} · {draft.brief.producto} · {new Date(draft.createdAt).toLocaleString('es-DO')} · {draft.model}</p>
              {draft.variants.map((v) => {
                const created = draft.created[String(v.index)];
                return (
                  <article key={v.index} className="rounded-2xl border border-slate-700/60 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <span className="text-xs font-black uppercase tracking-wider text-amber-300">{AD_FORMATS[v.formato]?.label ?? v.formato} · {v.totalSeconds} s · {v.beats.length} tomas</span>
                        <h3 className="mt-1 text-lg font-black">«{v.ganchoPantalla || v.gancho}»</h3>
                        <p className="text-sm text-slate-400">{v.angulo}</p>
                      </div>
                      <div className={`rounded-xl px-3 py-2 text-center ${v.score.score >= 85 ? 'bg-emerald-500/15 text-emerald-300' : v.score.score >= 70 ? 'bg-cyan-500/15 text-cyan-300' : 'bg-rose-500/15 text-rose-300'}`}>
                        <div className="text-2xl font-black">{v.score.score}</div>
                        <div className="text-xs font-bold">nota {v.score.grade}</div>
                      </div>
                    </div>
                    <ol className="mt-3 grid gap-1 text-sm">
                      {v.beats.map((b, i) => (
                        <li key={i} className="rounded-lg bg-slate-900/50 px-3 py-2">
                          <b className="text-slate-200">{ROLE_LABEL[b.role] ?? b.role}</b> <span className="text-xs text-slate-500">{b.seconds} s · {b.type === 'dialogo' ? 'habla a cámara' : b.type === 'voz' ? 'voz en off' : 'sin voz'}{b.showsProduct ? ' · 📦 producto' : ''}</span>
                          {b.line && <span className="block text-slate-300">«{b.line}»</span>}
                          {b.screenText && <span className="block text-xs text-amber-200">En pantalla: {b.screenText}</span>}
                          <span className="block text-xs text-slate-500">{b.camera}. {b.description}</span>
                        </li>
                      ))}
                    </ol>
                    {v.score.checks.some((c) => !c.ok) && (
                      <ul className="mt-3 grid gap-1 text-xs text-rose-200">
                        {v.score.checks.filter((c) => !c.ok).map((c) => <li key={c.label}><TriangleAlert className="mr-1 inline h-3 w-3" />{c.label}{c.tip ? ` — ${c.tip}` : ''}</li>)}
                      </ul>
                    )}
                    {v.score.risks.length > 0 && <p className="mt-2 text-xs font-bold text-rose-300">Promesas de riesgo: {v.score.risks.join(', ')}. Meta y TikTok pueden rechazar el anuncio.</p>}
                    <p className="mt-3 text-sm text-slate-300"><b>Texto de la publicación:</b> {v.copy} <span className="text-cyan-300">{v.hashtags.map((h) => '#' + h).join(' ')}</span></p>
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <span className="text-sm text-slate-400">Producirlo cuesta ~US${v.budget.total.toFixed(2)}</span>
                      {created
                        ? <a className="button-secondary inline-flex items-center gap-2" href={`/v7/films/${encodeURIComponent(created)}?tab=studio`}><CheckCircle2 className="h-4 w-4 text-emerald-300" /> Abrir en el estudio <ArrowRight className="h-4 w-4" /></a>
                        : <button type="button" className="button-primary" disabled={busy !== null} onClick={() => void createAd(v.index)}>
                            {busy === 'crear-' + v.index ? <LoaderCircle className="mr-2 inline h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 inline h-4 w-4" />}Crear este anuncio (gratis)
                          </button>}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className="panel mt-6 rounded-3xl p-5 md:p-7">
        <h2 className="text-2xl font-black">3 · MIS ANUNCIOS</h2>
        <p className="text-sm text-slate-500">
          En el estudio: aprueba el retrato de cada personaje, sube la foto real de tu producto en las tomas donde aparece (el video no puede escribir tu logo),
          produce las tomas y pulsa «Montar el episodio completo». Después vuelve aquí para el acabado.
        </p>
        {!ads.length && <p className="mt-4 text-sm text-slate-400">Todavía no has creado ningún anuncio.</p>}
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {ads.map((ad) => (
            <article key={ad.filmId} className="rounded-2xl border border-slate-700/60 p-4">
              <span className="text-xs font-black uppercase tracking-wider text-amber-300">{AD_PLATFORMS[ad.plataforma]?.label} · {AD_FORMATS[ad.formato]?.label} · nota {ad.score}</span>
              <h3 className="mt-1 text-lg font-black">{ad.title}</h3>
              <p className="text-sm text-slate-400">{ad.shots} tomas · {ad.seconds} s · {ad.montaje ? 'montaje listo' : 'falta producir y montar en el estudio'}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <a className="button-secondary inline-flex items-center gap-2" href={ad.studioUrl}>Estudio <ArrowRight className="h-4 w-4" /></a>
                <button type="button" className="button-primary" disabled={!ad.montaje || busy !== null} onClick={() => void finish(ad.filmId)}>
                  {busy === 'acabado-' + ad.filmId ? <LoaderCircle className="mr-2 inline h-4 w-4 animate-spin" /> : <Package className="mr-2 inline h-4 w-4" />}
                  {ad.acabado ? 'Rehacer el acabado' : 'Acabado para redes'}
                </button>
              </div>
              {ad.acabado && (
                <div className="mt-4 grid gap-3 md:grid-cols-[180px_1fr]">
                  {ad.acabado.files.some((f) => f.name === 'anuncio-9x16.mp4') && (
                    <video className="aspect-[9/16] w-full rounded-xl border border-slate-700/60 bg-black" controls preload="metadata" src={fileUrl(ad.filmId, 'anuncio-9x16.mp4')} />
                  )}
                  <ul className="grid content-start gap-1 text-sm">
                    {ad.acabado.files.map((f) => (
                      <li key={f.name}>
                        <a className="inline-flex items-center gap-2 text-cyan-300 hover:text-cyan-200" href={fileUrl(ad.filmId, f.name, true)}><Download className="h-4 w-4" />{FILE_LABEL[f.name] ?? f.name}</a>
                        <span className="ml-2 text-xs text-slate-500">{size(f.bytes)}</span>
                      </li>
                    ))}
                    <li className="mt-2 text-xs text-slate-500">Al publicar, activa la etiqueta de «contenido generado con IA».</li>
                  </ul>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-2">
      <span className="text-xs font-black uppercase tracking-wider text-slate-400">{label}</span>
      {children}
    </label>
  );
}
