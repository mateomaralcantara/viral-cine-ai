/**
 * FICHA DEL PRODUCTO (brief) de un anuncio: todo lo que el estudio necesita saber para escribir,
 * producir y acabar anuncios virales. Lo rellena el autor en /v7/anuncios. Funciones puras.
 */
import { z } from 'zod';
import { AD_FORMAT_KEYS } from './ad-formats';

/** Plataformas de destino. Todas son verticales 9:16; el acabado exporta además 4:5 y 1:1 para el feed. */
export const AD_PLATFORMS = {
  tiktok: { label: 'TikTok', hashtags: 4 },
  reels: { label: 'Instagram Reels', hashtags: 5 },
  shorts: { label: 'YouTube Shorts', hashtags: 3 },
  'meta-ads': { label: 'Anuncio pagado Meta (Facebook / Instagram)', hashtags: 0 }
} as const;
export type AdPlatform = keyof typeof AD_PLATFORMS;
const PLATFORM_KEYS = Object.keys(AD_PLATFORMS) as [AdPlatform, ...AdPlatform[]];

/** Duraciones que mejor rinden en anuncios cortos (segundos). */
export const AD_DURATIONS = [15, 30, 45] as const;

const hex = z.string().trim().regex(/^#?[0-9a-fA-F]{6}$/, 'Color en formato #RRGGBB.').transform((c) => (c.startsWith('#') ? c : '#' + c).toUpperCase());
const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));

export const AdBriefSchema = z.object({
  marca: z.string().trim().min(2, 'Escribe el nombre de la marca.').max(80),
  producto: z.string().trim().min(2, 'Escribe qué vendes.').max(160),
  descripcion: z.string().trim().min(20, 'Describe el producto en al menos 20 caracteres.').max(2000),
  /** Cómo se ve el producto (para que salga igual en todas las tomas). */
  aspectoProducto: optionalText(400),
  publico: z.string().trim().min(3, 'Di a quién va dirigido.').max(300),
  dolor: optionalText(300),
  beneficio: z.string().trim().min(3, 'Escribe el beneficio principal.').max(300),
  oferta: optionalText(200),
  /** Pruebas reales (clientes, años, premios, garantía). Solo se usan si las escribes tú. */
  prueba: optionalText(300),
  cta: z.string().trim().min(2, 'Escribe la llamada a la acción (p. ej. «Escríbenos por WhatsApp»).').max(80),
  contacto: optionalText(80),
  plataforma: z.enum(PLATFORM_KEYS).default('tiktok'),
  duracion: z.union([z.literal(15), z.literal(30), z.literal(45)]).default(30),
  formatos: z.array(z.enum(AD_FORMAT_KEYS)).min(1, 'Elige al menos un formato.').max(4).default(['problema-solucion']),
  tono: optionalText(120),
  variantes: z.number().int().min(1).max(6).default(3),
  colorPrimario: hex.optional(),
  colorSecundario: hex.optional(),
  /** Promesas que NO se pueden hacer (p. ej. «no decir que cura»), además de las reglas generales. */
  prohibido: optionalText(300),
  idioma: z.enum(['es', 'en']).default('es')
});

export type AdBrief = z.infer<typeof AdBriefSchema>;

/** Valida la ficha y devuelve errores legibles (campo: mensaje). */
export function parseAdBrief(input: unknown): { ok: true; brief: AdBrief } | { ok: false; errors: string[] } {
  const parsed = AdBriefSchema.safeParse(input);
  if (parsed.success) return { ok: true, brief: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((i) => (i.path.length ? i.path.join('.') + ': ' : '') + i.message) };
}

/** Colores de la marca con valores por defecto legibles (amarillo de gancho y fondo oscuro). */
export function brandColors(brief: Pick<AdBrief, 'colorPrimario' | 'colorSecundario'>) {
  return { primary: brief.colorPrimario ?? '#FFD400', secondary: brief.colorSecundario ?? '#111111' };
}
