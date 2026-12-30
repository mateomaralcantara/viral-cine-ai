# ViralCine MCP Gateway

Permite que **ChatGPT, Claude y cualquier cliente MCP** dirijan ViralCine V7 en lenguaje natural.
Es una capa de transporte y control: **no duplica la lógica cinematográfica**, llama a los
servicios V7 existentes (harness, quality-gate, scene-veo-engine, preflight, presupuesto…).

- Endpoint MCP: `POST /mcp` (Streamable HTTP, sin estado, respuesta JSON).
- OAuth 2.1: `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`,
  `/oauth/register` (DCR), `/oauth/authorize` (consentimiento), `/oauth/token`, `/oauth/revoke`.
- Control Center: `/v7/mcp` (solo sesión local de administrador).

## 1. Auditoría inicial (estado real de la rama)

| Componente | Estado | Dónde |
|---|---|---|
| Harness agéntico: 12 familias / 41 roles | Operativo (planificación) | `lib/v7/orchestration/scene-family-engine.ts` |
| Master Director / Showrunner | Operativo (plan + informe) | `planCompleteFilmScenes`, `director_report` |
| Studio harness (montar, revisar archivos) | Operativo (local, lanza scripts) | `lib/v7/production/studio-harness.ts` |
| Continuity Brain (preflight, cadena) | Operativo | `scenePreflight`, `continuity-chain` |
| Quality Gate + revisiones | Operativo | `lib/v7/qa/quality-gate.ts`, `<toma>/calidad/*.json` |
| Identity Lock | Parcial (fichas; retrato maestro se aprueba a mano) | `lib/v7/production/character-identity.ts` |
| Voice DNA | Parcial (esquema + ficha `voz`) | `lib/v7/domain/voice-profile.ts` |
| Voice Vault, Asset Registry, Worker V8 | Pendiente en esta rama (borrados en 88c34d9; siguen en `main`) | — |
| Provider Gateway / Router | Parcial (Veo por toma con frase AUTORIZO; sin router multi-proveedor) | `scene-veo-engine.ts` |
| Financial Intelligence | Operativo (estimación) | `lib/v7/creation/budget-estimate.ts` |
| Supabase (cola V8, `db/v7`) | Experimental: SQL sin cablear | `supabase/migrations/*v8*`, `db/v7/*.sql` |
| Timeline Engine | Pendiente (no hay motor persistido; `build_timeline` lo calcula) | — |
| Aprobación / recuperación | Operativo en local (fijar tomas, puerta, autocorrección) | `shot-lock`, `puerta.json` |

## 2. Arquitectura (`lib/mcp/`)

| Módulo | Archivo |
|---|---|
| MCP Server + registro de herramientas/recursos/prompts | `server.ts`, `tool-registry.ts`, `resource-registry.ts`, `prompt-registry.ts` |
| Auth Gateway (OAuth 2.1, PKCE S256, DCR, RFC 8707/9728/7009) | `auth/oauth.ts`, `auth/gateway.ts` |
| Permission Engine (org, usuario, película, scopes) | `permissions.ts` |
| Film Context Manager (memoria compartida versionada) | `film-context.ts` |
| Agent Bridge (herramientas sobre V7) | `tools/*.ts`, `executors.ts` |
| Job Dispatcher (cola, lease, checkpoints, reconciliación, idempotencia) | `jobs.ts` |
| Financial Guard | `finance.ts` |
| Audit Logger (JSONL encadenado con hash) | `audit.ts` |
| Defensa: rate limit, validación estricta, anti-inyección, URLs firmadas | `rate-limit.ts`, `guard.ts`, `signed-url.ts` |

Datos en `.data/mcp/` (no se versiona): usuarios (scrypt), clientes y tokens OAuth (solo hash sha256),
ACL de películas, versiones de bundle, decisiones, guiones, trabajos, aprobaciones, libro de gasto, auditoría.

**Memoria compartida:** ChatGPT y Claude leen y escriben la misma película. Cada cambio guarda la versión
anterior (`versions/<film>/vN.json`), una decisión (`decisions/<film>.jsonl`) y una entrada de auditoría.
Escrituras concurrentes: `expectedSavedAt` → `conflict` si alguien cambió la película antes.

## 3. Control financiero (inviolable)

Consultas, planes y estimaciones = **US$0** (`providerCalls: 0`). Una generación pagada exige, en orden:
1. Interruptor «Bloquear generación pagada» apagado en el Control Center (por defecto **encendido**).
2. LOCK-PAID-APIS abierto en `.env.local` (`ALLOW_PAID_GENERATION`, `ALLOW_EXTERNAL_API_CALLS`).
3. Scope `viralcine.generate` en la conexión.
4. Aprobación **humana** en el Control Center (`request_spend_approval` → owner/productor aprueba). La IA nunca aprueba.
5. Importe ≤ aprobado, ≤ `VIRALCINE_MCP_MAX_SINGLE_CALL_USD` / `SAFE_MAX_SINGLE_CALL_USD`, ≤ presupuesto de la película.
6. Límite de 3 llamadas pagadas por hora; reserva en el libro de gasto; aprobación de un solo uso.

Cobro dudoso → `blocked-unknown` / `uncertain`: **nunca se reintenta**; se concilia a mano en el Control Center.
Sin cambio automático de proveedor pagado. Las frases AUTORIZO nunca salen hacia el modelo.

## 4. Matriz de herramientas (40)

| Categoría | Herramienta | Estado | Nota |
|---|---|---|---|
| Proyectos | list_films, get_film | operativa | fase 1 |
| Proyectos | create_film, update_film | operativa | idempotente, versionado, conflicto |
| Guiones | create_script, update_script, breakdown_script | operativa | versiones con sha256; desglose preview/aplicar |
| Guiones | review_script | parcial | revisión heurística, sin LLM |
| Dirección | plan_film, plan_scene, direct_shot, director_report | operativa | 12 familias / 41 roles, US$0 |
| Casting | create_character, get_character, assign_voice | operativa | assign_voice no llama a ElevenLabs |
| Casting | lock_identity | parcial | bloqueo de texto; retrato maestro manual |
| Producción | generate_video | parcial | cableado con Financial Guard; **sin ejecución real verificada** (requiere tu autorización y gasto) |
| Producción | generate_image, generate_voice, generate_audio | pendiente | falta adaptador por toma con tope |
| Continuidad | check_continuity, get_scene_memory | operativa | |
| Continuidad | compare_shots, check_identity | parcial | metadatos + QA guardado, sin visión nueva |
| Calidad | inspect_shot, inspect_scene, audit_film | operativa | |
| Calidad | repair_shot | parcial | devuelve el plan; no ejecuta |
| Edición | assemble_scene, export_film | operativa | trabajo `harness:montar` / URLs firmadas |
| Edición | build_timeline | parcial | calculado, no persistido |
| Edición | mix_audio | pendiente | |
| Finanzas | estimate_cost, get_budget, get_spend, request_spend_approval | operativa | |
| Supervisión | get_job_status, resume_job, get_incidents | operativa | |
| Supervisión | pause_job | parcial | trabajos del harness y pagados no se pausan |

Totales: **28 operativas · 8 parciales · 4 pendientes**. Lo pendiente responde `pending_capability`; nunca simula éxito.

Roles → scopes: owner/productor = read, write, jobs, generate · director = read, write, jobs ·
guionista = read, write · observador = read.

## 5. Instalación

1. `npm ci` (incluye `@modelcontextprotocol/sdk`).
2. En `.env.local` (nunca se sube): `VIRALCINE_MCP_SIGNING_SECRET` (32+ caracteres aleatorios) y,
   para clientes externos, `VIRALCINE_MCP_PUBLIC_URL=https://<tu-túnel>`. Deja LOCK-PAID-APIS cerrado.
3. Levanta el estudio como siempre (PowerShell) y abre `http://127.0.0.1:3010/v7/mcp`.
4. En «Usuarios y permisos» crea tu usuario **owner** (contraseña de 10+ caracteres).
5. Expón HTTPS con un túnel (por ejemplo `cloudflared tunnel --url http://127.0.0.1:3010`) y pon esa URL en
   `VIRALCINE_MCP_PUBLIC_URL`; reinicia.
6. **Claude**: Ajustes → Conectores → Añadir conector personalizado → `https://<túnel>/mcp`. Inicia sesión en la
   pantalla de ViralCine y elige permisos.
7. **ChatGPT**: Ajustes → Conectores (modo desarrollador) → Crear → URL `https://<túnel>/mcp`, autenticación OAuth.
8. **MCP Inspector**: en el Control Center pulsa «Token» junto a tu usuario y ejecuta
   `npx @modelcontextprotocol/inspector --cli http://127.0.0.1:3010/mcp --transport http --header "Authorization: Bearer <token>" --method tools/list`.

## 5b. Seguridad del túnel

Por el túnel **solo** se publican `/mcp`, `/oauth/*`, `/.well-known/*` y `/api/mcp/media`. Cualquier otra ruta
(estudio, `/api/v7/*`, Control Center) responde **404** si la petición trae un Host que no es local o cabeceras de
túnel (`cf-connecting-ip`, `ngrok-trace-id`…). La sesión local de administrador también se niega en ese caso
(`lib/v7/security/external-request.ts`). Para abrir el estudio en remoto a propósito: `STUDIO_ALLOW_REMOTE=true`
más `STUDIO_ACCESS_KEY`.

## 6. Pruebas (sin llamadas pagadas)

`node --import tsx --test tests/mcp-gateway.test.ts` — 18 pruebas: discovery OAuth, 401, PKCE, reuso de código,
rotación y robo de refresh, initialize, 40 herramientas con esquema, recursos/prompts, crear/recuperar/persistir,
versionado y conflictos, aislamiento entre organizaciones, scopes, validación estricta, costes, cadena completa de
bloqueo de gasto, cobro incierto sin reintento, recuperación por lease, concurrencia, interruptor general,
revocación, auditoría encadenada (detección de manipulación), URLs firmadas.

## 7. Verificación por fases

| Fase | Estado | Evidencia |
|---|---|---|
| 1 Solo lectura | Verificada | Pruebas + cliente oficial SDK e Inspector sobre HTTP con la película real |
| 2 Escritura | Verificada | create_film/create_script/update_film por HTTP; versionado y conflictos en pruebas |
| 3 Familias agénticas y colas | Verificada | plan_film (12/41, US$0); trabajos `harness:montar` con lease y reconciliación |
| 4 Producción pagada autorizada | **Parcial** | Bloqueos verificados; ejecución real de Veo **no** realizada (necesita tu autorización y gasto) |
| 5 Edición, exportación, auditoría | Verificada (mix_audio pendiente) | export_film, audit_film, auditoría encadenada |
| 6 Conexión real ChatGPT/Claude | **Pendiente** | Requiere URL HTTPS pública y que añadas el conector |
| 7 Multiusuario comercial | **Parcial** | Organizaciones/roles/ACL en archivos; falta backend Supabase y facturación |
