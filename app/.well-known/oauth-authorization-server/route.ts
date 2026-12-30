import { authorizationServerMetadata } from '@/lib/mcp/auth/oauth';
import { publicBaseUrl } from '@/lib/mcp/config';
import { jsonResponse, preflight } from '@/lib/mcp/http';

export const dynamic = 'force-dynamic';
export function GET(request: Request) { return jsonResponse(authorizationServerMetadata(publicBaseUrl(request))); }
export const OPTIONS = preflight;
