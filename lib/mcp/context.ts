import type { McpScope, Role } from './permissions';

/** Identidad efectiva de quien llama (resuelta por el Authentication Gateway). */
export type McpContext = {
  via: 'mcp' | 'control-center' | 'test';
  userId: string;
  orgId: string;
  role: Role;
  clientId: string;
  clientName?: string;
  scopes: McpScope[];
  /** Restricción del token a ciertas películas (null = todas las de su organización). */
  films: string[] | null;
  tokenId?: string;
  baseUrl: string;
};
