import type { Metadata } from 'next';
import V7McpControlCenter from '@/components/V7McpControlCenter';

export const metadata: Metadata = {
  title: 'ViralCine — MCP Control Center',
  description: 'Conexiones de ChatGPT, Claude y clientes MCP: permisos, llamadas, trabajos, gasto y bloqueo general.'
};

export default function McpControlCenterPage() {
  return <V7McpControlCenter />;
}
