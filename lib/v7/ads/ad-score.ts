/**
 * PUNTUACIÓN DE VIRALIDAD ANTES DE GASTAR: revisa cada guion con reglas fijas y verificables (sin IA, gratis).
 * Mide lo que más pesa en anuncios cortos: gancho en los primeros segundos, producto visible pronto,
 * marca, llamada a la acción, duración, ritmo y riesgo de promesas engañosas.
 */
import type { AdBrief } from './ad-brief';
import { RISKY_CLAIMS } from './ad-formats';
import type { AdVariant } from './ad-script';

export type AdCheck = { ok: boolean; label: string; points: number; max: number; tip?: string };
export type AdScore = { score: number; grade: 'A' | 'B' | 'C' | 'D'; checks: AdCheck[]; risks: string[] };

const plain = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const wordCount = (t: string) => t.split(/\s+/).filter(Boolean).length;

/** Frases de riesgo encontradas en el guion (que no estén ya en la oferta o las pruebas que escribió el autor). */
export function riskyClaims(text: string, brief: Pick<AdBrief, 'oferta' | 'prueba'>) {
  const source = plain(`${brief.oferta ?? ''} ${brief.prueba ?? ''}`);
  const t = plain(text);
  return RISKY_CLAIMS.filter((w) => t.includes(plain(w)) && !source.includes(plain(w)));
}

export function scoreAdVariant(v: AdVariant, brief: AdBrief): AdScore {
  const checks: AdCheck[] = [];
  const add = (ok: boolean, label: string, max: number, tip?: string, partial?: number) =>
    checks.push({ ok, label, max, points: ok ? max : partial ?? 0, ...(ok ? {} : tip ? { tip } : {}) });
  const first = v.beats[0];
  const last = v.beats[v.beats.length - 1];
  const allText = [v.gancho, v.ganchoPantalla, v.copy, ...v.beats.map((b) => `${b.line} ${b.screenText}`)].join(' ');

  // 1) Gancho (30): primera toma corta con gancho dicho o en pantalla, y texto en pantalla breve.
  add(first.role === 'gancho' && first.seconds <= 4 && Boolean(first.line || v.ganchoPantalla), 'Gancho en los primeros 4 segundos', 15,
    'La primera toma debe ser el gancho, de 4 s, con frase o texto en pantalla.');
  const hookWords = wordCount(v.ganchoPantalla);
  add(hookWords > 0 && hookWords <= 7, 'Texto del gancho corto (máx. 7 palabras)', 10, 'Acorta el texto del gancho: se lee en 1 segundo.', hookWords > 0 && hookWords <= 10 ? 5 : 0);
  add(!first.line || wordCount(first.line) <= 12, 'Frase del gancho breve', 5, 'La frase del gancho debe decirse en menos de 3 segundos.');

  // 2) Producto visible pronto (15).
  let t = 0;
  let productAt: number | null = null;
  for (const b of v.beats) { if (b.showsProduct && productAt === null) productAt = t; t += b.seconds; }
  add(productAt !== null && productAt < 8, 'El producto se ve antes del segundo 8', 15,
    productAt === null ? 'Ninguna toma muestra el producto.' : 'El producto aparece tarde: muéstralo antes del segundo 8.', productAt !== null ? 6 : 0);

  // 3) Marca (10) y llamada a la acción al final (15).
  add(plain(allText).includes(plain(brief.marca)), 'Se menciona la marca', 10, `Di «${brief.marca}» en el guion o en pantalla.`);
  add(last.role === 'cta' && Boolean(last.line || last.screenText), 'Termina con la llamada a la acción', 15, 'La última toma debe pedir la acción (comprar, escribir, visitar).');

  // 4) Duración (10) y ritmo (10).
  const diff = Math.abs(v.totalSeconds - brief.duracion);
  add(diff <= 3, `Duración cercana a ${brief.duracion} s (${v.totalSeconds} s)`, 10, 'Ajusta el número o la duración de las tomas.', diff <= 8 ? 5 : 0);
  const avg = v.totalSeconds / v.beats.length;
  add(v.beats.length >= 3 && avg <= 6.5, 'Ritmo de redes (3+ tomas, ~6 s o menos cada una)', 10, 'Más tomas y más cortas: en redes el plano cambia cada pocos segundos.');

  // 5) Problema/beneficio presente (5) y prueba si el autor la dio (5).
  add(v.beats.some((b) => b.role === 'problema' || b.role === 'solucion' || b.role === 'demo'), 'Muestra el problema o el beneficio', 5, 'Incluye una toma de problema, solución o demostración.');
  if (brief.prueba) add(v.beats.some((b) => b.role === 'prueba'), 'Usa tu prueba real', 5, 'Incluye una toma con la prueba de la ficha (clientes, años, garantía).');

  const max = checks.reduce((n, c) => n + c.max, 0);
  const earned = checks.reduce((n, c) => n + c.points, 0);
  const risks = riskyClaims(allText, brief);
  // Cada promesa de riesgo resta 10 puntos: Meta y TikTok rechazan o limitan esos anuncios.
  const score = Math.max(0, Math.min(100, Math.round((earned / max) * 100) - risks.length * 10));
  const grade = score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : 'D';
  return { score, grade, checks, risks };
}
