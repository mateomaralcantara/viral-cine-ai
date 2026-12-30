import { z } from 'zod';
import type { McpContext } from '../context';
import type { McpScope } from '../permissions';
import type { SceneFamilyId } from '@/lib/v7/orchestration/scene-family-engine';

export type ToolStatus = 'operativa' | 'parcial' | 'pendiente';
export type ToolKind = 'read' | 'write' | 'job' | 'paid' | 'approval';
export type ToolCategory = 'Proyectos' | 'Guiones' | 'Dirección' | 'Casting' | 'Producción' | 'Continuidad' | 'Calidad' | 'Edición' | 'Finanzas' | 'Supervisión';

export type ToolDef = {
  name: string;
  title: string;
  category: ToolCategory;
  /** Fase del plan MCP en la que queda disponible. */
  phase: 1 | 2 | 3 | 4 | 5;
  status: ToolStatus;
  /** Qué falta, si no está completamente operativa (se muestra en la matriz). */
  gap?: string;
  kind: ToolKind;
  scope: McpScope;
  /** Familia agéntica V7 que representa (Agent Bridge). */
  family: SceneFamilyId;
  description: string;
  input: z.ZodObject<z.ZodRawShape>;
  output: z.ZodObject<z.ZodRawShape>;
  handler: (ctx: McpContext, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
};

/** Salida común: toda herramienta devuelve ok + datos propios. */
export const out = (shape: z.ZodRawShape = {}) => z.looseObject({ ok: z.boolean(), ...shape });

export function defineTool<I extends z.ZodRawShape>(def: Omit<ToolDef, 'input' | 'handler'> & {
  input: I;
  handler: (ctx: McpContext, args: z.infer<z.ZodObject<I>>) => Promise<Record<string, unknown>>;
}): ToolDef {
  return { ...def, input: z.object(def.input).strict() as unknown as z.ZodObject<z.ZodRawShape>, handler: def.handler as ToolDef['handler'] };
}
