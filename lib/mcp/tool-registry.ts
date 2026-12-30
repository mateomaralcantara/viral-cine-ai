/** Tool Registry: las 40 herramientas cinematográficas, con estado real (operativa / parcial / pendiente). */
import type { ToolDef } from './tools/define';
import { projectTools } from './tools/projects';
import { scriptTools } from './tools/scripts';
import { directionTools } from './tools/direction';
import { castingTools } from './tools/casting';
import { productionTools } from './tools/production';
import { continuityTools } from './tools/continuity';
import { qualityTools } from './tools/quality';
import { editingTools } from './tools/editing';
import { financeTools } from './tools/finance';
import { supervisionTools } from './tools/supervision';

export const TOOL_ORDER = [
  'create_film', 'list_films', 'get_film', 'update_film',
  'create_script', 'update_script', 'breakdown_script', 'review_script',
  'plan_film', 'plan_scene', 'direct_shot', 'director_report',
  'create_character', 'get_character', 'lock_identity', 'assign_voice',
  'generate_image', 'generate_video', 'generate_voice', 'generate_audio',
  'check_continuity', 'get_scene_memory', 'compare_shots', 'check_identity',
  'inspect_shot', 'inspect_scene', 'repair_shot', 'audit_film',
  'assemble_scene', 'build_timeline', 'mix_audio', 'export_film',
  'estimate_cost', 'get_budget', 'get_spend', 'request_spend_approval',
  'get_job_status', 'pause_job', 'resume_job', 'get_incidents'
] as const;

const all: ToolDef[] = [...projectTools, ...scriptTools, ...directionTools, ...castingTools, ...productionTools, ...continuityTools, ...qualityTools, ...editingTools, ...financeTools, ...supervisionTools];
const byName = new Map(all.map((t) => [t.name, t]));
if (byName.size !== all.length || TOOL_ORDER.some((n) => !byName.has(n)) || all.length !== TOOL_ORDER.length) {
  throw new Error('Tool Registry inconsistente: se esperaban exactamente las 40 herramientas.');
}

export const TOOLS: ToolDef[] = TOOL_ORDER.map((n) => byName.get(n)!);
export const getTool = (name: string) => byName.get(name) ?? null;

/** Matriz para el Control Center y la documentación (sin handlers). */
export function toolMatrix() {
  return TOOLS.map((t) => ({ name: t.name, title: t.title, category: t.category, phase: t.phase, status: t.status, gap: t.gap ?? null, kind: t.kind, scope: t.scope, family: t.family }));
}
