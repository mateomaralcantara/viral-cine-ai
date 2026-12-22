import type { Metadata } from 'next';
import V7AdStudio from '@/components/V7AdStudio';

export const metadata: Metadata = {
  title: 'ViralCine — Anuncios virales',
  description: 'Anuncios verticales con calidad de cine: ficha del producto, guiones puntuados, producción y acabado para redes.'
};

export default function ViralCineAdsPage() {
  return <V7AdStudio />;
}
