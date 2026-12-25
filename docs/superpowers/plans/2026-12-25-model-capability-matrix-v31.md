# GameStudio v3.1 Capability Matrix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement GameStudio v3.1 "Step 1 Select My Models (App-Wide Hiding) + Step 2 6-Column Capability Matrix Single Source of Truth + Row-Order Preference" across protocol, SQLite migration `046`, server runtime/routes/org/MCP, and React UI + dual-end visual QA.

**Architecture:** Place the shared pure core (`resolveModelPoolDispatch`, `migrateV2ToV3ModelPool`, `filterProvidersToSelectedPool`, matrix schemas) in `@gamestudio/protocol`, add non-destructive column `studio_settings.model_pool_json` via migration `046_model_pool_tag_dispatch.sql`, enforce server-side `scope=selected` default filtering (`?includeUnselected=1` / `?includeLegacy=1` gated by `governance_manage`) and strict `MODEL_NOT_SELECTED` rejection on explicit unselected models, and build a restrained Quiet-aesthetic React Capability Matrix UI consuming the exact same pure resolver.

**Tech Stack:** TypeScript, Zod, SQLite (`better-sqlite3`), Fastify 5.2.2, React 19 + Vite 7.3.8 + Tailwind 4 + `var(--gs-*)` Quiet theme, Vitest, Playwright.

**Spec:** [docs/superpowers/specs/2026-12-24-model-pool-tag-dispatch-design.md](../specs/2026-12-24-model-pool-tag-dispatch-design.md) (v3.1)

## Confirmed Owner Decisions

1. **Decision #1 (`video_generation` capability source) — Option A (Lightweight & Focused):** Deliver the `video_generation` (`生视频`) matrix column, `native_video_gen` ACP probe token, cell prefill/edit, and `buildVideoGenExecutionContractPrompt()`. Defer plugin SDK `VideoGenCapabilityRegistry` / `StudioServerPlugin.videoGenProvider` until a real video plugin integrates.
2. **Decision #2 (Historical API/MCP passing an unselected `modelId`) — Option A (Strict Error):** Whenever HTTP write routes (`400 MODEL_NOT_SELECTED`) or MCP tools (`coord_route`, `global_coord_route`, `worker_consult_peer`, `worker_request_review`, `worker_delegate_stage`, `org_dispatch_ticket`) explicitly receive an unselected `modelId`, immediately return a structured `MODEL_NOT_SELECTED` error listing currently selected models and active matrix capabilities rather than silently substituting another model.
3. **Aesthetic Craft Requirement (Mandatory for Phase 3–4 UI Craft Worker):** Owner noted the offline HTML prototype looked clunky; the real React UI **must** be clean, restrained, and refined (aligned with Linear / Raycast / Orca Quiet aesthetic):
   - Replace heavy grid borders with subtle `1px` hairline dividers and generous whitespace.
   - Use comfortable row heights and crisp typographic hierarchy (model display name, subtle CLI short label, muted `1M`/`200K` context hint).
   - Style `— / 简 / 中 / 难` cell states as low-saturation tonal pills (`—` muted dash, `简` soft neutral, `中` tinted neutral/steel border, `难` restrained steel-blue soft fill + steel-blue text).
   - Show row drag handles only on hover/focus (while keeping touch-accessible `↑` / `↓` buttons in the row action area).
   - Keep `ModelPickerModal`, inline 4-choice cell popover, and mobile `ActionSheet` airy and uncrowded.
   - Verify with real Playwright screenshots on Quiet Dark (`1440×900`), Quiet Light (`1440×900`), and Mobile (`390×844`), iteratively refining spacing/alignment/contrast until genuinely crisp.

## Global Constraints

- **App-Wide Hiding Invariant:** Unselected models never appear in `CLI 与模型` main screen, chat composer dropdown, Bot/member selectors, member template modal, manual handoff form, pinned coordinator dropdown, onboarding finish state, simulator dropdowns/`skippedCandidates`, default runtime/catalog APIs, or automatic dispatch candidates. The ONLY place unselected models appear is the explicitly opened `+ 选择模型` modal (or Step 1 empty-state onboarding) requesting `?includeUnselected=1` (`governance_manage`).
- **Single Source of Truth (`—` No-Bypass Rule):** Cell `(model, capability) ∈ {undefined(—), low(简), medium(中), high(难)}` is the sole runtime truth. Setting a cell to `—` deletes the key; runtime NEVER bypasses `—` using CLI `native_image_gen` or `native_video_gen`.
- **Hard Capability & Floor Preservation:** Never silently drop `vision`, `image_generation`, `video_generation`, or `custom:*` requirements; never silently downgrade high-difficulty tasks; no native image/video difficulty-floor exemption.
- **UI v3 Geometry & Quiet Tokens (`CONSTRAINTS.md` / `ui-design-system.md` v4.0):** `TitleBar 32px` (chrome + `⌘K`, no nav Tabs) · `ProjectRail 56px` · `ProjectSidebar 268px` (P-B 50/50) · `WorkspaceOutlet ≥340px` (≤3 title actions) · `RightDock 382px / 340..680px` (non-overlay) · `UtilityRail 40px` · `BottomStatusBar 26px` (right-aligned quota CD + bell). Zero hardcoded hex, zero neon gradients, zero native `<select>`, zero manual save buttons. Forbidden copy: `团队与机器人`, `143/144`-style ratio chips, header `项目总管`/`添加` chips. Mobile `390×844` uses 4-Tab `MobileTabBar` + `26px` strip + zero horizontal scroll + `Dialog` auto-Sheet + `minNativeVersion=0.5.0`.
- **Superintend Role Boundary:** Coordinator outputs `requiredTags[]` + `difficulty` strictly for triage/routing; zero technical designs/architectures/topologies. Keep `auditCoordinatorBoundary` intact.
- **External Disk & Migration Hygiene:** Always set `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio` and `STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`. Next unique 3-digit migration prefix is `046_model_pool_tag_dispatch.sql` (46 total).
- **TDD & Deterministic Gate:** Red → Green → Refactor for every production behavior change; preserve `.gamestudio/gate.json` (`typecheck`).

## Review Focus

1. **Offline / empty-probe lazy migration guard & fresh install Step 1 empty state:** When no CLI returns probed models, `migrateV2ToV3ModelPool` returns `deferredOffline: true` and never overwrites `model_pool_json` with an empty matrix; a brand-new install with empty v1/v2 config yields `isFreshEmpty: true, entries: []` (no silent 4-model pre-seeding) — pinned to **Task 1.3** and **Task 2.3**.
2. **`—` cell strict no-bypass over CLI media tools:** When a row's CLI declares `native_image_gen` or `native_video_gen`, setting that row's `image_generation` or `video_generation` cell to `—` guarantees the resolver never selects it for that task — pinned to **Task 1.2** and **Task 2.2**.
3. **Stale model bindings, warm coordinator protection & partial PATCH safety:** Unselecting a model bound to `pinnedCoordinator`, a project thread, a member template, or a Bot hides it everywhere immediately, does not interrupt healthy warm coordinator sessions on cell/order edits, prevents partial `PATCH /api/studio/settings` (without `modelPool`) from force-upgrading `dispatch_schema_version` to `3`, and makes `BotTurnRunner` auto-fallback (`low` → borrow `medium`/`high`) or cleanly `hold` when matrix is empty — pinned to **Task 2.3**, **Task 2.4**, and **Task 2.5**.
4. **Zero unselected model leakage across APIs & failover:** Default `GET /api/runtime/status`, `/providers`, `/model-catalog` filter to `scope=selected`; `GET /api/studio/settings` redacts unselected legacy IDs unless `?includeLegacy=1` + `governance_manage` (else `403`); `?includeUnselected=1` requires `governance_manage` (else `403`); `POST /simulate` omits unselected names from `skippedCandidates` (anonymous `unselectedMatchingCount` only); `cross_cli_same_model` failover never selects an unselected model — pinned to **Task 1.2**, **Task 2.3**, and **Task 4.1**.
5. **Strict `MODEL_NOT_SELECTED` + undefined `custom:*` tag errors vs non-blocking historical copies:** Direct edits/dispatches (`POST/PATCH /api/member-templates`, `PATCH .../profile`, `POST .../dispatch-ticket`, `PATCH .../dispatch/settings`, `POST .../handoff`, MCP `coord_route`/`global_coord_route`/`worker_*`/`org_dispatch_ticket`) reject unselected models with `MODEL_NOT_SELECTED` and undefined `custom:*` tags with `UNKNOWN_CUSTOM_TAG`; `clone`/`import`/`instantiate-from-template`/`profile/rollback` remain non-blocking — pinned to **Task 2.4** and **Task 2.5**.

---

## Phase 1: Protocol, Shared Pure Core & Migration `046`

### Task 1.1: Protocol Vocabularies, Layer Split, Matrix Schemas & Family Rules

**Files:**
- Modify: `packages/protocol/src/scheduling-routing.ts`
- Modify: `packages/protocol/src/execution-trace.ts`
- Modify: `packages/protocol/src/capability-dispatch.ts`
- Modify: `packages/protocol/tests/capability-dispatch.test.ts`
- Test: `packages/protocol/tests/model-capability-matrix.test.ts`

**Interfaces:**
- Consumes: Existing `DiscoveredProviderModelSchema`, `ModelCapabilityTierSchema`, `TaskDifficultySchema`, `ModelFallbackPolicySchema`, `ManualHandoffRequestSchema`.
- Produces:
  - `ModelAuthStatusSchema` / `ModelAuthStatus` (`"authenticated" | "unauthenticated" | "unknown"`).
  - `DiscoveredProviderModel` optional fields `authStatus?: ModelAuthStatus`, `inPool?: boolean`.
  - `ManualHandoffRequestSchema` with `mode?: "manual" | "auto"` (default `"manual"`) refining `providerId` non-empty when `mode === "manual"`.
  - `ExecutionModelSourceSchema` adding `"model_pool_dispatch"` | `"pool_upward_borrow"`.
  - `MATRIX_CORE_CAPABILITIES = ["text", "reasoning", "coding", "vision", "image_generation", "video_generation"]` & `HIDDEN_META_CAPABILITIES = ["tool_calling", "long_context", "fast_low_cost"]`.
  - `BuiltinModelCapability` adding `"video_generation"`; `ProviderCapabilityId` adding `"native_video_gen"`.
  - `CUSTOM_CAPABILITY_RE = /^custom:[\p{L}\p{N}_-]{1,40}$/u`; `ModelCapabilityId` (alias `CapabilityTagId`) supporting `BuiltinModelCapability | \`custom:${string}\` | \`ext:${string}\``.
  - `EffectiveVideoGenMode`, `VideoGenerationVia`, `evaluateJointVideoGenCapability(modelCaps, cliCaps)`.
  - `DispatchBiasSchema` (`"balanced" | "quality" | "economy"`), `MatrixColumnDefSchema`, `ModelMetaOverrideSchema`, `ModelPoolEntrySchema`, `PinnedCoordinatorSchema` (forbids `modelId: ""`), `ModelPoolConfigSchema`, `DEFAULT_MODEL_POOL_CONFIG`, `normalizeModelPoolConfig(raw)`.
  - `DispatchSkipReasonSchema` (+5: `"not_in_pool"`, `"missing_required_capability"`, `"below_difficulty_floor"`, `"upward_borrow_disabled"`, `"context_window_too_small"`).
  - `DispatchSelectionSourceSchema` (+6: `"matrix_exact_match"`, `"matrix_upward_borrow"`, `"matrix_quality_bias"`, `"matrix_economy_fast"`, `"matrix_retry_effort_bump"`, `"stopped_matrix_empty"`).
  - `DispatchActionHintSchema`, `DispatchDecisionRecordSchema` (`poolRank?`, `videoGenVia?`, `videoGenSource?`, optional `activity`, `requiredTags?`, `dispatchBias?`, `poolSize?`, `actionHint?`, `unselectedMatchingCount?`).
  - `DispatchRequestSchema` / `DispatchRequest` (optional `activity`, `requiredTags?`, `preferredTags?`).
  - `mapLegacyActivityToMatrixRequirements(activity)` matching spec §7.3.
  - Updated `BUILTIN_MODEL_FAMILY_RULES`: DeepSeek Flash/Lite/Fast (`low`, no `reasoning`/`vision`), native video models (`veo-3`/`sora-2`/`kling.*pro`/`runway.*gen-4`/`wan-2.x-pro` high, general video medium), Gemini Builder Check #2 (only `gemini.*[-_.]image` gets unconditional `image_generation`).

- [ ] **Step 1:** Write failing schema, vocabulary, `PinnedCoordinatorSchema` (rejects `""`, accepts `null`), `ManualHandoffRequestSchema` (`mode: "auto"`), `CUSTOM_CAPABILITY_RE`, and family-rule tests in `packages/protocol/tests/model-capability-matrix.test.ts`.
- [ ] **Step 2:** Run `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run packages/protocol/tests/model-capability-matrix.test.ts` — verify RED.
- [ ] **Step 3:** Implement schemas, vocabularies, family rules, and backward-compatible exports across `scheduling-routing.ts`, `execution-trace.ts`, and `capability-dispatch.ts`. Update vocabulary assertions in `packages/protocol/tests/capability-dispatch.test.ts`.
- [ ] **Step 4:** Verify GREEN.

### Task 1.2: Pure Core `resolveModelPoolDispatch` & Pool Visibility Helpers

**Files:**
- Modify: `packages/protocol/src/capability-dispatch.ts`
- Test: `packages/protocol/tests/model-capability-matrix.test.ts`

**Interfaces:**
- Consumes: Task 1.1 schemas & `inferBuiltinModelProfile`, `mapLegacyActivityToMatrixRequirements`, `stripModelVariantSuffix`.
- Produces:
  - `isModelSelectedInPool(pool, providerId, modelId): boolean`
  - `hasAnySelectedModelForProvider(pool, providerId): boolean`
  - `isTargetAllowedByPool(pool, providerId, modelId?): boolean`
  - `filterProvidersToSelectedPool<T>(providers, pool): T[]`
  - `inferEffectiveModelMeta(entry, model?, builtin?): { toolCalling: boolean; longContext: boolean; fastLowCost: boolean; contextWindowK: number | null }`
  - `buildDefaultMatrixEntry(input: { providerId, model, cliCapabilities }): ModelPoolEntry`
  - `defaultExtractPoolId(providerId, modelId): string`
  - `defaultExtractCanonicalModelId(modelId): string`
  - `ModelPoolDispatchEnv` interface & `resolveModelPoolDispatch(request: DispatchRequest, env: ModelPoolDispatchEnv): DispatchDecisionRecord`.

- [ ] **Step 1:** Write failing unit tests covering:
  - Empty matrix → `stopped_matrix_empty` + `actionHint: "select_models"` + anonymous `unselectedMatchingCount` (zero leaked names).
  - Strict `—` no-bypass (CLI has `native_image_gen` / `native_video_gen`, cell is `—` → NEVER selected).
  - `min()` effective tier across domain cols (`text` does not drag down `coding`; `[coding: medium, video_generation: high]` on `high` fails `below_difficulty_floor`).
  - `video_generation` exact split (`low` vs `high`, no native media floor exemption).
  - `contextWindowK` hard guard (`context_window_too_small`).
  - `preferredTags` / `preferredMeta` (`>=150k` tokens → `long_context`) soft tie-break before `rowIndex`.
  - Pure `rowIndex` tie-break (`balanced` / `quality` / `economy` bands).
  - Upward tier borrow on/off (`upward_borrow_disabled`).
  - `cross_cli_same_model` failover strictly inside `modelPool.entries`.
  - Heterogeneous 3-tier relaxation strictly inside `modelPool.entries`.
  - `retry_escalate` in-place effort bump (`matrix_retry_effort_bump`) on `high`.
  - `fallbackPreview` max 5 unique `quotaPoolKey`s with `poolRank`, `effectiveTier`, `selectionBand`.
  - `filterProvidersToSelectedPool` preserves provider connectivity, empties unselected `models`, normalizes `defaultModelId`.
- [ ] **Step 2:** Verify RED.
- [ ] **Step 3:** Implement helpers and 6-step `resolveModelPoolDispatch` in `packages/protocol/src/capability-dispatch.ts`.
- [ ] **Step 4:** Verify GREEN.

### Task 1.3: Lossless `migrateV2ToV3ModelPool`

**Files:**
- Modify: `packages/protocol/src/capability-dispatch.ts`
- Test: `packages/protocol/tests/model-capability-matrix.test.ts`

**Interfaces:**
- Consumes: `migrateV1ToV2DispatchConfig`, `buildDefaultMatrixEntry`, `ModelPoolConfig`, `ModelPoolEntry`.
- Produces: `MigrateV2ToV3Input`, `MigrateV2ToV3Result` (`{ modelPool: ModelPoolConfig; deferredOffline: boolean; isFreshEmpty: boolean; droppedDisabledRules: string[] }`), `migrateV2ToV3ModelPool(input)`.

- [ ] **Step 1:** Write failing tests covering:
  - Offline/empty-probe guard (`deferredOffline: true`, empty entries not persisted).
  - Fresh install empty v1/v2 config (`isFreshEmpty: true, entries: []`, NO silent 4-model pre-seeding).
  - 7-stage deduped seeding (cap 64), preserving `capabilityTiers` into `cells`, preserving v2 CLI `native_image_gen` routing into `cells.image_generation`, skipping `enabled: false` catalog overrides, dropping `activityRule.enabled === false` dirty rules, idempotency.
- [ ] **Step 2:** Verify RED.
- [ ] **Step 3:** Implement `migrateV2ToV3ModelPool` in `packages/protocol/src/capability-dispatch.ts`.
- [ ] **Step 4:** Verify GREEN.

### Task 1.4: Database Migration `046` & Phase 1 Commit

**Files:**
- Create: `apps/server/src/db/migrations/046_model_pool_tag_dispatch.sql`

- [ ] **Step 1:** Create `046_model_pool_tag_dispatch.sql` adding `ALTER TABLE studio_settings ADD COLUMN model_pool_json TEXT NOT NULL DEFAULT '{}';`.
- [ ] **Step 2:** Run `node scripts/check-migrations.mjs` (expect `46 files, prefixes 001..046 all unique`) and full `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run packages/protocol/tests/`.
- [ ] **Step 3:** Commit: `feat(protocol,db): add v3.1 capability matrix schemas, pure resolver, migration helpers & migration 046`.

---

## Phase 2: Server Engine, Upstream Integration & App-Wide Model Visibility

### Task 2.1: ACP Probing (`native_video_gen`, `authStatus`) & Video Execution Contract

**Files:**
- Modify: `apps/server/src/scheduling/acp-provider-registry.ts`
- Modify: `apps/server/src/scheduling/image-gen-providers.ts`
- Test: `apps/server/tests/model-capability-matrix-resolver.test.ts`

**Interfaces:**
- Consumes: `ModelAuthStatus`, `ProviderCapabilityId`, `ModelCapabilityId`, `detectOpenCodeLocalAuthAndConfig`.
- Produces:
  - `normalizeProbedModelCapabilityToken` mapping `video`/`video_gen`/`video_generation`/`video-generation` → `"video_generation"`.
  - `AcpProviderDescriptor.supportsNativeVideoGen?: boolean`; `deriveProviderCapabilities` emitting `"native_video_gen"`.
  - `annotateProviderModelsAuthStatus(providerId, models, authContext?)` (OpenCode real detection, others `"unknown"`).
  - `buildVideoGenExecutionContractPrompt(input): string`.

- [ ] **Step 1:** Write failing tests for video probe token normalization, `supportsNativeVideoGen`, OpenCode `authStatus` annotation vs non-OpenCode `"unknown"`, and `buildVideoGenExecutionContractPrompt`.
- [ ] **Step 2:** Verify RED.
- [ ] **Step 3:** Implement in `acp-provider-registry.ts` and `image-gen-providers.ts`.
- [ ] **Step 4:** Verify GREEN.

### Task 2.2: `CapabilityDispatchResolver` & `resolveWorkerRouting` v3.1 Integration

**Files:**
- Modify: `apps/server/src/scheduling/capability-dispatch.ts`
- Modify: `apps/server/src/services/routing-and-skills-service.ts`
- Test: `apps/server/tests/model-capability-matrix-resolver.test.ts`

**Interfaces:**
- Consumes: `resolveModelPoolDispatch`, `migrateV2ToV3ModelPool`, `ModelPoolConfig`.
- Produces:
  - `DispatchSettingsV2Like` / `ResolvedEffectiveDispatchSettings` with `dispatchSchemaVersion: 1 | 2 | 3`, `modelPool?: ModelPoolConfig`, `modelPoolMeta?: { seededHint: "persisted" | "migrated_from_v2" | "fresh_empty" | "deferred_offline" }`.
  - `computePoolBufferExhaustedKeys({ providers, profilesByProvider, cooldowns, usageSummary, safetyBufferPercent }): Set<string>`.
  - `CapabilityDispatchEnv` accepting `modelPool?` and `poolBufferExhaustedKeys?`.
  - `CapabilityDispatchResolver.resolve` delegating to `resolveModelPoolDispatch` when `env.modelPool !== undefined` (augmented providers passed through `imageGenRegistry`), and fixing v2 `activityRule.enabled === false` leak.
  - `resolveWorkerRouting` routing via `CapabilityDispatchResolver` whenever `dispatchSchemaVersion === 3`.

- [ ] **Step 1:** Write failing tests for resolver delegation, augmented `native_image_gen` prefill vs `—` no-bypass, `computePoolBufferExhaustedKeys`, v2 `activityRule.enabled === false` bug fix, and `resolveWorkerRouting` v3 strict matrix path.
- [ ] **Step 2:** Verify RED.
- [ ] **Step 3:** Implement in `capability-dispatch.ts` and `routing-and-skills-service.ts`.
- [ ] **Step 4:** Verify GREEN (including existing `apps/server/tests/capability-dispatch-resolver.test.ts`).
- [ ] **Step 5:** Commit: `feat(server): wire v3.1 matrix dispatch resolver, video contract & ACP video/auth probing`.

### Task 2.3: App-Wide Visibility APIs, Settings Compatibility, Catalog Adapter & Handoff Auto Mode

**Files:**
- Modify: `apps/server/src/services/dispatcher-service.ts`
- Modify: `apps/server/src/http/routes/dispatch.routes.ts`
- Modify: `apps/server/src/scheduling/scheduling-orchestrator.ts` (snapshot, `getModelCatalog` augmented-provider fix, `simulateDispatch`, `manualHandoffTicket`, `resolveEffectiveCoordinatorTarget`, `resolveBotTurnModelTarget`, `assertSelectedModelOrThrow`)
- Test: `apps/server/tests/model-capability-matrix-api.test.ts`

**Interfaces:**
- Consumes: `filterProvidersToSelectedPool`, `isModelSelectedInPool`, `isTargetAllowedByPool`, `buildDefaultMatrixEntry`, `computePoolBufferExhaustedKeys`.
- Produces:
  - `StudioSettings.dispatchSchemaVersion: 1 | 2 | 3`, `StudioSettings.modelPool: ModelPoolConfig`.
  - `GET /api/runtime/status` / `GET /api/runtime/providers` / `GET /api/runtime/model-catalog` default `scope=selected` in v3 (`?includeUnselected=1` gated by `governance_manage` → `403` otherwise); catalog includes `seededHint`, `cooldowns`, `poolBufferExhaustedKeys`, `dailyBudgetExceeded`, and when `?includeUnselected=1`, `discoveredModels[]` with `inPool`, `authStatus`, `isFreeTier`, `isNew`, `defaultCells`.
  - `GET /api/studio/settings` redacts unselected legacy columns in v3 unless `?includeLegacy=1` + `governance_manage` (`403` otherwise).
  - `PATCH /api/studio/settings`: partial update without `modelPool` never upgrades to v3; saving `modelPool` never touches `dispatcher_*` or sets `coordinatorTargetChanged` unless `pinnedCoordinator` changed; rejects unselected direct `dispatcherModel`/`workerModel` with `400 MODEL_NOT_SELECTED`.
  - `PATCH /api/runtime/model-catalog`: v3 compat adapter mutating only pooled rows, never auto-enrolling, returning `ignoredUnpooledKeys[]`.
  - `POST /api/studio/dispatch/simulate`: accepts optional `activity`, `requiredTags`, `preferredTags`, `needsWorkspaceEdit`, `modelPoolOverride`; never leaks unselected names in `skippedCandidates`.
  - `PATCH /api/projects/:projectId/dispatch/settings` & `POST .../handoff`: strict `400 MODEL_NOT_SELECTED` on unselected targets; `handoff` supports `mode: "auto"`.

- [ ] **Step 1:** Write failing HTTP integration tests in `apps/server/tests/model-capability-matrix-api.test.ts` covering all visibility, permission (`403`), redaction, partial PATCH safety, warm-coordinator non-interruption, catalog compat adapter (`ignoredUnpooledKeys`), simulate `modelPoolOverride` + anonymous count, `dispatch/settings` `400 MODEL_NOT_SELECTED`, and `handoff` `mode: "auto"` + `400 MODEL_NOT_SELECTED` cases.
- [ ] **Step 2:** Verify RED.
- [ ] **Step 3:** Implement in `dispatcher-service.ts`, `dispatch.routes.ts`, and `scheduling-orchestrator.ts`.
- [ ] **Step 4:** Verify GREEN (including `capability-dispatch-integration.test.ts` and `windows-silent-spawn-and-acp.test.ts`).
- [ ] **Step 5:** Commit: `feat(server): enforce v3.1 app-wide model visibility, settings/catalog compat & handoff auto mode`.

### Task 2.4: `org.routes.ts`, `BotTurnRunner`, `AcpBotDriver` & `GsorgToolExecutor`

**Files:**
- Modify: `apps/server/src/http/routes/org.routes.ts`
- Modify: `apps/server/src/org/bot-turn-runner.ts`
- Modify: `apps/server/src/org/gsorg-tool-executor.ts`
- Modify: `apps/server/src/app.ts`
- Test: `apps/server/tests/model-capability-matrix-upstream.test.ts`

**Interfaces:**
- Consumes: `isTargetAllowedByPool`, `schedulingOrchestrator.resolveDynamicCoordinatorTarget`, `schedulingOrchestrator.resolveBotTurnModelTarget`, `schedulingOrchestrator.assertSelectedModelOrThrow`.
- Produces:
  - Direct edit/dispatch validation (`400 MODEL_NOT_SELECTED`) on `POST /api/member-templates`, `PATCH /api/member-templates/:id`, `PATCH /api/projects/:projectId/members/:memberId/profile`, `POST /api/projects/:projectId/work-items/:itemId/dispatch-ticket`, and `org_dispatch_ticket` (via `createDirectTicketForWorkItem`).
  - Non-blocking tolerance on `clone`, `import`, `instantiate-from-template`, `profile/rollback`.
  - `BotTurnRunnerOptions.resolveBotModelTarget` auto-fallback (`low` → borrow `medium`/`high` → clean `hold` if empty) on stale/cooled bindings.
  - `AcpBotDriver` dynamic coordinator resolution when `dispatchSchemaVersion === 3`.

- [ ] **Step 1:** Write failing tests for strict `400 MODEL_NOT_SELECTED` on the 4 org write/dispatch routes, non-blocking `clone`/`import`/`instantiate`/`rollback`, `BotTurnRunner` stale-binding fallback and empty-matrix clean `hold`, and `org_dispatch_ticket` rejection.
- [ ] **Step 2:** Verify RED.
- [ ] **Step 3:** Implement across `org.routes.ts`, `bot-turn-runner.ts`, `gsorg-tool-executor.ts`, and `app.ts`.
- [ ] **Step 4:** Verify GREEN.

### Task 2.5: MCP Gateway, Coordinator Prompts, Merge Escalation & Cross-CLI Collaboration

**Files:**
- Modify: `apps/server/src/scheduling/scheduling-mcp-gateway.ts`
- Modify: `apps/server/src/scheduling/scheduling-engine.ts`
- Modify: `apps/server/src/scheduling/scheduling-orchestrator.ts`
- Modify: `apps/server/src/scheduling/merge-escalation-router.ts`
- Modify: `apps/server/src/scheduling/cross-cli-collaboration.ts`
- Test: `apps/server/tests/model-capability-matrix-upstream.test.ts`

**Interfaces:**
- Consumes: `ModelCapabilityIdSchema`, `isTargetAllowedByPool`, `CapabilityDispatchResolver`, `buildVideoGenExecutionContractPrompt`.
- Produces:
  - Optional `requiredTags?: ModelCapabilityId[]` on `coord_route`, `global_coord_route`, `worker_consult_peer`, `worker_request_review`, `worker_delegate_stage`.
  - `SchedulingMcpCallbacks.onValidateDispatchTargetAndTags` returning `{ ok: true }` or `{ ok: false; code: "MODEL_NOT_SELECTED" | "UNKNOWN_CUSTOM_TAG"; message; selectedModels?; activeCustomTags? }`.
  - Coordinator prompts (global + project) dynamically listing core columns + active `custom:*` tags and `difficulty` without violating `auditCoordinatorBoundary`.
  - Explorer (`explore_decide`) using v3 matrix `[reasoning] + high`.
  - Worker launch pre-check & prompt assembly supporting `video_generation` and `buildVideoGenExecutionContractPrompt`.
  - `resolveIntegratorTarget`, `selectConsultPeer`, `selectHeterogeneousReviewer`, `selectDelegateTarget` strictly scoped to `modelPool` in v3.

- [ ] **Step 1:** Write failing tests for MCP Option A `MODEL_NOT_SELECTED` error (listing selected models), `UNKNOWN_CUSTOM_TAG` error (listing active custom tags), `requiredTags` merging, `merge-escalation-router` and `cross-cli-collaboration` strictly ignoring unselected models, and `auditCoordinatorBoundary` compliance.
- [ ] **Step 2:** Verify RED.
- [ ] **Step 3:** Implement across the 5 scheduling files.
- [ ] **Step 4:** Verify GREEN.
- [ ] **Step 5:** Commit: `feat(server): integrate v3.1 matrix enforcement across org routes, BotTurnRunner, MCP & orchestrator`.

### Task 2.6: Minimal `apps/web` Type-Compatibility Labels

**Files:**
- Modify: `apps/web/src/lib/capability-dispatch-labels.ts`
- Modify: `apps/web/src/lib/capability-dispatch-ui.ts`
- Modify: `apps/web/src/components/ExecutionTraceNetworkView.tsx`
- Modify: `apps/web/src/lib/api.ts`

- [ ] **Step 1:** Add `video_generation: "生视频"`, `native_video_gen: "视频工具"`, 5 new skip-reason labels, 6 new selection-source labels, 2 new `ExecutionModelSource` labels, `custom:` prefix stripping, and additive `dispatchSchemaVersion?: 1 | 2 | 3` / `modelPool?: ModelPoolConfig` / `mode?: "manual" | "auto"` / `requiredTags` types.
- [ ] **Step 2:** Run `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck`.
- [ ] **Step 3:** Commit: `chore(web): add minimal v3.1 protocol type compatibility labels for Phase 1-2 build`.

---

## Phase 3: High-Craft React Capability Matrix UI & All 16 Surfaces (UI Craft Worker)

> **Aesthetic Bar:** Linear / Raycast / Orca Quiet — hairline dividers, generous spacing, low-saturation tonal `— / 简 / 中 / 难` pills, hover-revealed drag handles (+ touch `↑↓`), uncrowded modals/sheets, zero hardcoded hex, zero native `<select>`.

### Task 3.1: `model-pool-ui.ts` & Quiet Hairline Styles (`settings.css`)

**Files:**
- Create: `apps/web/src/lib/model-pool-ui.ts`
- Modify: `apps/web/src/styles/v3/settings.css`

**Interfaces:**
- Consumes: `ModelPoolConfig`, `ModelPoolEntry`, `MatrixColumnDef`, `resolveModelPoolDispatch`, `buildDefaultMatrixEntry`, `MATRIX_CORE_CAPABILITIES`.
- Produces: Pure UI view-model helpers (`getMatrixColumns`, `reorderMatrixRow`, `pinPreferredFamily`, `setMatrixCell`, `resetMatrixRow`, `computeMatrixPreviewHighlight`, `pickRecommendedStarterModels`, `findStaleModelReferences`), plus Quiet hairline CSS classes using exclusively `var(--gs-*)`.

### Task 3.2: `CapabilityMatrixPanel.tsx` + Inline 4-Choice Popover + `试测选模` Compact Bar

**Files:**
- Create: `apps/web/src/components/settings/CapabilityMatrixPanel.tsx`
- Create: `apps/web/src/components/settings/MatrixCellPopover.tsx`

- [ ] Build desktop 6-column + custom-column matrix table (row order = preference, hover-revealed drag handle + `↑↓`, `⋯` menu with `默认推理强度` / `技术属性` / `恢复默认能力` / `移出矩阵` + Undo toast) and mobile `390×844` card list with compact 3×2 tappable grid + bottom `ActionSheet`.
- [ ] Build collapsible single-row `试测选模` compact bar (hidden by default) calling `resolveModelPoolDispatch` and highlighting `#1 首选` / `#2 回退` directly on matrix rows while dimming skipped rows with short reason pills.

### Task 3.3: `ModelPickerModal.tsx` & `MatrixEmptyOnboarding.tsx`

**Files:**
- Create: `apps/web/src/components/settings/ModelPickerModal.tsx`
- Create: `apps/web/src/components/settings/MatrixEmptyOnboarding.tsx`

- [ ] Build Step 1 modal (`Dialog` on desktop, auto-`Sheet` on mobile) fetching `GET /api/runtime/model-catalog?includeUnselected=1` with search, quick filters (`全部`/`Gemini`/`DeepSeek`/`Claude`/`生视频`/`Antigravity`/`OpenCode`/`隐藏未鉴权`), `刷新探测`, CLI capability badges, `新发现` badge, non-blocking in-use binding hint, and instant auto-save.
- [ ] Build two-step empty-state onboarding when `modelPool.entries.length === 0` with `一键选推荐 4 个模型` shortcut.

### Task 3.4: `GlobalDispatchPreferencesSection.tsx`, `StudioSettingsView.tsx` & Cleanup

**Files:**
- Create: `apps/web/src/components/settings/GlobalDispatchPreferencesSection.tsx`
- Modify: `apps/web/src/components/StudioSettingsView.tsx`
- Modify: `apps/web/src/lib/settings-catalog.ts`
- Remove: `apps/web/src/components/settings/CapabilityLaddersPanel.tsx`
- Remove: `apps/web/src/components/settings/ActivityRoutingPanel.tsx`
- Remove: `apps/web/src/components/settings/ModelCatalogPanel.tsx`

- [ ] Wire `CLI 与模型` (`models`) to header (≤2 actions: `试测选模` + `+ 选择模型`) + matrix + collapsed `GlobalDispatchPreferencesSection` (`dispatchBias`, independent `strictCapabilityFloor` & `allowUpwardTierBorrow`, `preferSameCli`, `autoSameModelCrossProvider`, `treatRepeatedRateLimitAsCooldown`, `pinnedCoordinator` using selected models only).
- [ ] Deduplicate `quotas` section with jump link `前往能力矩阵与调度偏好 →`; update `settings-catalog.ts` anchors to `settings-capability-matrix-section` and `settings-global-dispatch-prefs-section`.

### Task 3.5: Remaining Audited App-Wide UI Surfaces (Spec §7.1 #2–#9, #15)

**Files:**
- Modify: `apps/web/src/components/settings/DispatchSimulatorDialog.tsx`
- Modify: `apps/web/src/components/composer/ComposerModelSelector.tsx`
- Modify: `apps/web/src/components/right-dock/execution-pane-shared.tsx` (`ManualHandoffForm` → `StudioSelect`)
- Modify: `apps/web/src/components/ProjectDispatcherChatView.tsx` & `StudioGlobalDispatcherChatView.tsx` (stale badge + `切回自动`)
- Modify: `apps/web/src/components/right-dock/MemberProfileRightDockPane.tsx` (selected-only `StudioSelect` + stale badge)
- Modify: `apps/web/src/components/team/MemberTemplateEditorModal.tsx` (selected-only `StudioSelect` + stale badge)
- Modify: `apps/web/src/components/onboarding/steps/RuntimeStep.tsx` & `FinishStep.tsx` (two-step Step 1/Step 2)
- Modify: `apps/web/src/components/ExecutionTraceNetworkView.tsx` (display matched matrix columns, difficulty, `#rank`, Chinese summary)
- Modify: `apps/web/src/components/v3/qa/P6aOverlayGallery.tsx` & `P6bMobileGallery.tsx`

- [ ] Ensure every selector lists ONLY selected models, supports `自动（按能力矩阵调度）` (`mode: "auto"` where applicable), and shows `已移出我的模型` + `切回自动` for stale bindings.

---

## Phase 4: Regression Verification & Aesthetic Visual QA

### Task 4.1: App-Wide Hiding & Parity Automated Regression

**Files:**
- Create: `apps/web/tests/model-capability-matrix-ui.test.tsx`

- [ ] Assert zero unselected model leakage across `CapabilityMatrixPanel`, `ComposerModelSelector`, `ManualHandoffForm`, `MemberProfileRightDockPane`, `MemberTemplateEditorModal`, `pinnedCoordinator`, and `DispatchSimulatorDialog`.
- [ ] Assert parity between inline `试测选模` (`resolveModelPoolDispatch`) and `POST /api/studio/dispatch/simulate`.
- [ ] Assert `—` cell UI toggle deletes key from `cells` and Undo toast restores removed row in original index.

### Task 4.2: Real Playwright Visual QA & Full Gate

- [ ] Capture and inspect Quiet Dark `1440×900`, Quiet Light `1440×900`, Step 1 `ModelPickerModal`, `试测选模` active state, empty-state onboarding, and Mobile `390×844` (main cards + 3×2 grid + `ActionSheet` + Step 1 `Sheet`).
- [ ] Verify `0 console errors`, zero horizontal overflow, zero hardcoded hex, zero forbidden copy, and polish spacing/hairlines/contrast based on real pixels.
- [ ] Run:
  ```bash
  node scripts/check-migrations.mjs
  TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build
  TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck
  TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test -- --maxWorkers=4
  node scripts/verify-ui-v3-visual.mjs
  npm run verify:ui-real
  ```
