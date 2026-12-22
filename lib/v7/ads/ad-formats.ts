/**
 * FORMATOS DE ANUNCIO que funcionan en redes y PATRONES DE GANCHO para los primeros 3 segundos.
 * Es conocimiento de oficio que se le da al guionista (IA) y que el autor elige en la ficha.
 */

/** Papel de cada toma dentro del anuncio. */
export const AD_BEAT_ROLES = ['gancho', 'problema', 'solucion', 'demo', 'prueba', 'oferta', 'cta'] as const;
export type AdBeatRole = typeof AD_BEAT_ROLES[number];

export type AdFormat = {
  label: string;
  /** Para qué sirve, en una frase (se muestra al autor). */
  description: string;
  /** Estructura de tomas, en orden. */
  structure: AdBeatRole[];
  /** Reglas concretas para el guionista. */
  rules: string;
};

export const AD_FORMATS = {
  'problema-solucion': {
    label: 'Problema → solución',
    description: 'Muestra el dolor del cliente y cómo tu producto lo resuelve. El formato más seguro para vender.',
    structure: ['gancho', 'problema', 'solucion', 'demo', 'cta'],
    rules: 'El gancho nombra el problema con las palabras del cliente. La solución aparece antes del segundo 8 y se ve el producto en uso.'
  },
  'ugc-testimonio': {
    label: 'Testimonio estilo UGC',
    description: 'Una persona normal habla a cámara, como en un video casero, y cuenta su experiencia.',
    structure: ['gancho', 'problema', 'solucion', 'prueba', 'cta'],
    rules: 'Una sola persona habla EN CÁMARA (tipo «dialogo»), plano medio o primer plano, luz natural, móvil en mano, tono cercano y espontáneo. Nada de discurso publicitario.'
  },
  'antes-despues': {
    label: 'Antes y después',
    description: 'Contraste visual entre la situación sin tu producto y con él.',
    structure: ['gancho', 'problema', 'demo', 'solucion', 'cta'],
    rules: 'Dos estados claramente distintos con el MISMO lugar y la misma persona. El cambio debe verse, no solo decirse. Sin promesas de resultados garantizados.'
  },
  'tres-razones': {
    label: '3 razones',
    description: 'Lista rápida de 3 motivos para comprar: fácil de seguir y de recordar.',
    structure: ['gancho', 'solucion', 'demo', 'prueba', 'cta'],
    rules: 'El gancho anuncia la lista («3 razones por las que…»). Cada razón en su propia toma, corta y visual.'
  },
  pov: {
    label: 'POV (punto de vista)',
    description: 'Cámara subjetiva: el espectador vive la situación en primera persona.',
    structure: ['gancho', 'problema', 'demo', 'cta'],
    rules: 'Planos subjetivos (manos en primer plano, lo que vería el cliente). El gancho empieza por «POV:» en el texto en pantalla.'
  },
  demo: {
    label: 'Demostración del producto',
    description: 'Enseña cómo funciona en segundos. Ideal para productos visuales o servicios con resultado visible.',
    structure: ['gancho', 'demo', 'demo', 'oferta', 'cta'],
    rules: 'Primeros planos del producto funcionando. El gancho es el resultado final mostrado primero; después, cómo se consigue.'
  },
  'micro-drama': {
    label: 'Micro-drama de cine',
    description: 'Una mini historia con personajes y giro final, con calidad de película. Lo que mejor sabe hacer ViralCine.',
    structure: ['gancho', 'problema', 'problema', 'solucion', 'cta'],
    rules: 'Personajes con conflicto en 1-2 tomas, giro donde el producto resuelve, final emotivo o con humor. Calidad cinematográfica, diálogos cortos en cámara.'
  }
} as const satisfies Record<string, AdFormat>;

export type AdFormatKey = keyof typeof AD_FORMATS;
export const AD_FORMAT_KEYS = Object.keys(AD_FORMATS) as [AdFormatKey, ...AdFormatKey[]];

/** Patrones de gancho probados (se dan como ejemplos al guionista; nunca se copian literalmente). */
export const HOOK_PATTERNS = [
  'Pregunta directa al dolor («¿Cansado de…?»)',
  'Resultado primero (se ve el final y luego cómo se logró)',
  'Contradicción o creencia rota («Deja de…», «Nadie te dice que…»)',
  'Dato concreto sorprendente (solo si es real y está en la ficha)',
  'POV de una situación reconocible',
  'Error común del público («El error que cometen todos al…»)',
  'Reto o promesa de tiempo corto («En 10 segundos te muestro…»)',
  'Interrupción visual (movimiento brusco, objeto inesperado en primer plano)'
] as const;

/** Palabras que suelen indicar promesas engañosas o prohibidas en anuncios (Meta y TikTok las vigilan). */
export const RISKY_CLAIMS = [
  'garantizado', 'garantizada', '100%', '100 %', 'cura', 'curar', 'sin riesgo', 'milagro', 'milagroso',
  'definitivo', 'para siempre', 'adelgaza', 'pierde peso', 'hazte rico', 'dinero fácil', 'ingresos garantizados',
  'el mejor del mundo', 'número uno'
] as const;
