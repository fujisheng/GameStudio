import {
  CUSTOM_CAPABILITY_RE,
  DEFAULT_MODEL_POOL_CONFIG,
  MATRIX_CORE_CAPABILITIES,
  buildDefaultMatrixEntry,
  defaultExtractPoolId,
  evaluateJointVisionCapability,
  filterProvidersToSelectedPool,
  inferBuiltinModelProfile,
  inferEffectiveModelMeta,
  isModelSelectedInPool,
  mapDispatchStrategyToLegacyBias,
  mapLegacyBiasToDispatchStrategy,
  normalizeModelPoolConfig,
  parseModelDisplayMeta,
  resolveEntryRoleTier,
  resolveEntrySupportedCapabilities,
  resolveModelPoolDispatch,
  syncPoolEntryLegacyCells,
  type DispatchActivityId,
  type DispatchBias,
  type DispatchDecisionRecord,
  type DispatchSkipReason,
  type DispatchStrategy,
  type MatrixColumnDef,
  type MatrixCoreCapability,
  type ModelCapabilityId,
  type ModelFallbackPolicy,
  type ModelMetaOverride,
  type ModelPoolConfig,
  type ModelPoolDispatchProvider,
  type ModelPoolEntry,
  type ModelRoleTier,
  type ProviderCapabilityId,
  type QuotaPoolCooldown,
  type TaskDifficulty,
} from "@gamestudio/protocol";
import type {
  DiscoveredCatalogModelEntry,
  DiscoveredProviderInfo,
  DiscoveredProviderModel,
  ProviderCatalogSummary,
} from "./api";
import {
  DISPATCH_SKIP_REASON_LABELS,
  formatProviderShortLabel,
} from "./capability-dispatch-ui";
import type { StudioSelectOptionOrGroup } from "./select-controls";

export interface MatrixColumnMeta {
  id: ModelCapabilityId;
  label: string;
  shortLabel: string;
  description: string;
  isCore: boolean;
}

export const MATRIX_CORE_COLUMN_DEFS: ReadonlyArray<
  MatrixColumnMeta & { id: MatrixCoreCapability }
> = [
  {
    id: "text",
    label: "读文档",
    shortLabel: "读文档",
    description: "文档阅读、摘要整理、文案润色与进度汇总",
    isCore: true,
  },
  {
    id: "reasoning",
    label: "深度决策",
    shortLabel: "决策",
    description: "架构权衡、根因排查、盲审与复杂数值系统决策",
    isCore: true,
  },
  {
    id: "coding",
    label: "编码",
    shortLabel: "编码",
    description: "多文件代码实现、重构、脚本工具与单元测试",
    isCore: true,
  },
  {
    id: "vision",
    label: "视觉",
    shortLabel: "视觉",
    description: "界面截图读图、设计稿还原与视觉 QA 盲审",
    isCore: true,
  },
  {
    id: "image_generation",
    label: "生图",
    shortLabel: "生图",
    description: "原画、图标、立绘与贴图素材生成",
    isCore: true,
  },
  {
    id: "video_generation",
    label: "生视频",
    shortLabel: "视频",
    description: "宣传片镜头、动效参考视频与过场视频生成",
    isCore: true,
  },
];

export const DIFFICULTY_CELL_OPTIONS: ReadonlyArray<{
  value: TaskDifficulty | null;
  shortLabel: string;
  label: string;
  hint: string;
}> = [
  { value: null, shortLabel: "—", label: "不承担", hint: "调度时跳过该能力" },
  { value: "low", shortLabel: "简", label: "简单", hint: "轻量/常规快速任务" },
  { value: "medium", shortLabel: "中", label: "中等", hint: "主力研发与分析任务" },
  { value: "high", shortLabel: "难", label: "困难", hint: "复杂架构与高难攻坚" },
];

export const DISPATCH_STRATEGY_OPTIONS: ReadonlyArray<{
  value: DispatchStrategy;
  label: string;
  description: string;
}> = [
  {
    value: "smart_tier",
    label: "智能分档",
    description: "按任务轻重优先匹配对应档位中排最前的健康模型，空缺时无缝按总优先级顺延",
  },
  {
    value: "priority_order",
    label: "顺序优先",
    description: "支持当前任务所需能力后，严格按模型池 #1 → #N 拖拽顺序选用",
  },
  {
    value: "quality_first",
    label: "质量优先",
    description: "优先选用「深度」档模型，其次「主力 / 自动」，同档位按优先级顺序决胜",
  },
];

export const ROLE_TIER_LABELS: Readonly<Record<ModelRoleTier, string>> = {
  deep: "深度",
  primary: "主力",
  light: "轻量",
  auto: "自动",
  media_only: "专用媒体",
};

export const ROLE_TIER_SELECT_OPTIONS: ReadonlyArray<{
  value: Exclude<ModelRoleTier, "media_only">;
  label: string;
  hint: string;
}> = [
  { value: "deep", label: "深度", hint: "适合方案调研、架构权衡与高难攻坚" },
  { value: "primary", label: "主力", hint: "适合日常编码、界面实现与评审" },
  { value: "light", label: "轻量", hint: "适合主管日常回复与快捷摘要" },
  { value: "auto", label: "自动", hint: "灵活参与各档位匹配，按池顺序优先" },
];

export interface ModelPoolTestScenario {
  id: string;
  label: string;
  badge: string;
  activity: DispatchActivityId;
  difficulty: TaskDifficulty;
  requiredTags?: ModelCapabilityId[];
  hasImages?: boolean;
  simulatePrimary429?: boolean;
  respectPinnedCoordinator?: boolean;
  description: string;
}

export const MODEL_POOL_TEST_SCENARIOS: ReadonlyArray<ModelPoolTestScenario> = [
  {
    id: "coord_daily",
    label: "主管日常回复",
    badge: "轻量",
    activity: "dispatch_coordinate",
    difficulty: "low",
    respectPinnedCoordinator: true,
    description: "验证日常对话、简短回复与固定主管模型命中顺序",
  },
  {
    id: "explore_deep",
    label: "方案调研与深度决策",
    badge: "深度",
    activity: "explore_decide",
    difficulty: "high",
    description: "即使深度档全部冷却或移除，仍无缝顺延至其他健康模型",
  },
  {
    id: "frontend_no_img",
    label: "纯前端改代码（无截图）",
    badge: "主力",
    activity: "ui_visual",
    difficulty: "medium",
    hasImages: false,
    description: "无截图时不要求视觉能力，纯文本编码模型也可按优先级承接",
  },
  {
    id: "ui_visual_img",
    label: "带截图 UI 视觉盲审",
    badge: "主力 · 视觉",
    activity: "ui_visual",
    difficulty: "medium",
    hasImages: true,
    description: "带图任务准确跳过无视觉模型，命中支持视觉的最靠前模型",
  },
  {
    id: "image_gen",
    label: "生成游戏立绘 / 原画",
    badge: "图像生成",
    activity: "image_create",
    difficulty: "medium",
    requiredTags: ["image_generation"],
    description: "准确匹配支持图像生成（原生或 CLI）的模型",
  },
  {
    id: "video_gen",
    label: "生成宣传 / 过场视频",
    badge: "视频生成",
    activity: "image_create",
    difficulty: "medium",
    requiredTags: ["video_generation"],
    description: "准确命中专用视频生成模型或带视频工具的模型",
  },
  {
    id: "failover_429",
    label: "高负载 429 限流容灾",
    badge: "顺延",
    activity: "code_build",
    difficulty: "medium",
    simulatePrimary429: true,
    description: "模拟首位模型 429 冷却，实证自动顺延至池内下一顺位健康模型",
  },
];

export function getEffectiveDispatchStrategy(pool: Pick<ModelPoolConfig, "dispatchStrategy" | "dispatchBias">): DispatchStrategy {
  return pool.dispatchStrategy ?? mapLegacyBiasToDispatchStrategy(pool.dispatchBias);
}

export function setDispatchStrategy(
  pool: ModelPoolConfig,
  strategy: DispatchStrategy,
): ModelPoolConfig {
  return {
    ...pool,
    dispatchStrategy: strategy,
    dispatchBias: mapDispatchStrategyToLegacyBias(strategy),
  };
}

export function setEntryRoleTier(
  pool: ModelPoolConfig,
  providerId: string,
  modelId: string,
  roleTier: ModelRoleTier,
  cliCapabilities: ReadonlyArray<ProviderCapabilityId> = [],
): ModelPoolConfig {
  const rowKey = makePoolRowKey(providerId, modelId);
  return {
    ...pool,
    entries: pool.entries.map((entry) => {
      if (makePoolRowKey(entry.providerId, entry.modelId) !== rowKey) return entry;
      return syncPoolEntryLegacyCells({ ...entry, roleTier }, cliCapabilities);
    }),
  };
}

export function setEntryBinaryCapability(
  pool: ModelPoolConfig,
  providerId: string,
  modelId: string,
  capKey: "vision" | "imageGeneration" | "videoGeneration",
  enabled: boolean,
  cliCapabilities: ReadonlyArray<ProviderCapabilityId> = [],
): ModelPoolConfig {
  const rowKey = makePoolRowKey(providerId, modelId);
  return {
    ...pool,
    entries: pool.entries.map((entry) => {
      if (makePoolRowKey(entry.providerId, entry.modelId) !== rowKey) return entry;
      const nextCaps = { ...(entry.capabilities ?? {}), [capKey]: enabled };
      return syncPoolEntryLegacyCells({ ...entry, capabilities: nextCaps }, cliCapabilities);
    }),
  };
}

export function resetEntryBinaryCapabilities(
  pool: ModelPoolConfig,
  providerId: string,
  modelId: string,
  model: DiscoveredProviderModel,
  cliCapabilities: ReadonlyArray<ProviderCapabilityId> = [],
): ModelPoolConfig {
  const rowKey = makePoolRowKey(providerId, modelId);
  const rebuilt = buildDefaultMatrixEntry({ providerId, model, cliCapabilities });
  return {
    ...pool,
    entries: pool.entries.map((entry) => {
      if (makePoolRowKey(entry.providerId, entry.modelId) !== rowKey) return entry;
      const next: ModelPoolEntry = {
        providerId: entry.providerId,
        modelId: entry.modelId,
        cells: rebuilt.cells,
        roleTier: resolveEntryRoleTier(entry),
        ...(entry.defaultEffort !== undefined ? { defaultEffort: entry.defaultEffort } : {}),
        ...(entry.meta ? { meta: entry.meta } : {}),
        ...(entry.note !== undefined ? { note: entry.note } : {}),
        ...(entry.addedAt !== undefined ? { addedAt: entry.addedAt } : {}),
        ...(entry.freeTierLimited ?? entry.isFreeTierHint
          ? { freeTierLimited: true, isFreeTierHint: true }
          : {}),
      };
      return next;
    }),
  };
}

export function toggleEntryFreeTierLimited(
  pool: ModelPoolConfig,
  providerId: string,
  modelId: string,
  limited: boolean,
): ModelPoolConfig {
  const rowKey = makePoolRowKey(providerId, modelId);
  return {
    ...pool,
    entries: pool.entries.map((entry) => {
      if (makePoolRowKey(entry.providerId, entry.modelId) !== rowKey) return entry;
      return {
        ...entry,
        freeTierLimited: limited,
        isFreeTierHint: limited,
      };
    }),
  };
}

export const DISPATCH_BIAS_OPTIONS: ReadonlyArray<{
  value: DispatchBias;
  label: string;
  description: string;
}> = [
  {
    value: "balanced",
    label: "智能分档",
    description: "按任务轻重优先匹配对应档位中排最前的健康模型，空缺时自动顺延",
  },
  {
    value: "quality",
    label: "质量优先",
    description: "优先选用「深度」档模型，同档位内按优先级顺序决胜",
  },
  {
    value: "economy",
    label: "顺序优先",
    description: "严格按模型池 #1 → #N 拖拽顺序选用可用模型",
  },
];

export function formatDifficultyShort(diff: TaskDifficulty | null | undefined): string {
  if (diff === "high") return "难";
  if (diff === "medium") return "中";
  if (diff === "low") return "简";
  return "—";
}

export function formatDifficultyLong(diff: TaskDifficulty | null | undefined): string {
  if (diff === "high") return "困难";
  if (diff === "medium") return "中等";
  if (diff === "low") return "简单";
  return "不承担";
}

export function formatContextWindowBadge(contextWindowK: number | null | undefined): string | null {
  if (!contextWindowK || !Number.isFinite(contextWindowK) || contextWindowK <= 0) {
    return null;
  }
  if (contextWindowK >= 1000) {
    const m = contextWindowK / 1000;
    return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1)}M`;
  }
  return `${Math.round(contextWindowK)}K`;
}

export function makePoolRowKey(providerId: string, modelId: string): string {
  return `${providerId.trim().toLowerCase()}::${modelId.trim().toLowerCase()}`;
}

export function getMatrixColumns(
  pool: Pick<ModelPoolConfig, "customTags">,
): MatrixColumnMeta[] {
  const customCols: MatrixColumnMeta[] = (pool.customTags ?? []).map((col) => ({
    id: col.id as ModelCapabilityId,
    label: col.label,
    shortLabel: col.label.length > 4 ? col.label.slice(0, 4) : col.label,
    description: col.description || `自定义能力列：${col.label}`,
    isCore: false,
  }));
  return [...MATRIX_CORE_COLUMN_DEFS, ...customCols];
}

export function makeCustomColumnId(label: string): string | null {
  const cleaned = label
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^\p{L}\p{N}_-]+/gu, "");
  if (!cleaned) return null;
  const candidate = `custom:${cleaned.slice(0, 40)}`;
  return CUSTOM_CAPABILITY_RE.test(candidate) ? candidate : null;
}

export function addCustomColumn(
  pool: ModelPoolConfig,
  rawLabel: string,
): { ok: true; nextPool: ModelPoolConfig; column: MatrixColumnDef } | { ok: false; error: string } {
  const label = rawLabel.trim().slice(0, 16);
  if (!label) {
    return { ok: false, error: "请输入能力名称" };
  }
  if ((pool.customTags?.length ?? 0) >= 16) {
    return { ok: false, error: "自定义能力列最多支持 16 个" };
  }
  const id = makeCustomColumnId(label);
  if (!id) {
    return { ok: false, error: "能力名称仅支持中英文、数字、下划线或连字符" };
  }
  const coreDup = MATRIX_CORE_COLUMN_DEFS.some(
    (c) => c.label.toLowerCase() === label.toLowerCase(),
  );
  if (coreDup) {
    return { ok: false, error: `「${label}」已为默认核心列` };
  }
  const existingDup = (pool.customTags ?? []).some(
    (c) =>
      c.id.toLowerCase() === id.toLowerCase() ||
      c.label.toLowerCase() === label.toLowerCase(),
  );
  if (existingDup) {
    return { ok: false, error: `能力列「${label}」已存在` };
  }
  const column: MatrixColumnDef = {
    id,
    label,
    createdAt: Date.now(),
  };
  return {
    ok: true,
    column,
    nextPool: normalizeModelPoolConfig({
      ...pool,
      customTags: [...(pool.customTags ?? []), column],
    }),
  };
}

export function removeCustomColumn(
  pool: ModelPoolConfig,
  columnId: string,
): ModelPoolConfig {
  const targetLower = columnId.trim().toLowerCase();
  return {
    ...pool,
    customTags: (pool.customTags ?? []).filter(
      (c) => c.id.toLowerCase() !== targetLower,
    ),
    entries: (pool.entries ?? []).map((entry) => {
      if (!(columnId in entry.cells)) {
        const matchedKey = Object.keys(entry.cells).find(
          (k) => k.toLowerCase() === targetLower,
        );
        if (!matchedKey) return entry;
        const nextCells = { ...entry.cells };
        delete nextCells[matchedKey];
        return { ...entry, cells: nextCells };
      }
      const nextCells = { ...entry.cells };
      delete nextCells[columnId];
      return { ...entry, cells: nextCells };
    }),
  };
}

export function setMatrixCell(
  pool: ModelPoolConfig,
  providerId: string,
  modelId: string,
  columnId: string,
  diff: TaskDifficulty | null,
): ModelPoolConfig {
  const rowKey = makePoolRowKey(providerId, modelId);
  return {
    ...pool,
    entries: pool.entries.map((entry) => {
      if (makePoolRowKey(entry.providerId, entry.modelId) !== rowKey) {
        return entry;
      }
      const nextCells = { ...entry.cells };
      if (diff === null) {
        delete nextCells[columnId];
      } else {
        nextCells[columnId] = diff;
      }
      return { ...entry, cells: nextCells };
    }),
  };
}

export function reorderMatrixRow(
  pool: ModelPoolConfig,
  fromIndex: number,
  toIndex: number,
): ModelPoolConfig {
  const list = [...pool.entries];
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return pool;
  }
  const [moved] = list.splice(fromIndex, 1);
  if (!moved) return pool;
  list.splice(toIndex, 0, moved);
  return { ...pool, entries: list };
}

export function pinPreferredFamily(
  pool: ModelPoolConfig,
  familySlug: string,
): ModelPoolConfig {
  const fam = familySlug.trim().toLowerCase();
  if (!fam) return pool;
  const preferred: ModelPoolEntry[] = [];
  const rest: ModelPoolEntry[] = [];
  for (const entry of pool.entries) {
    if (entry.modelId.toLowerCase().includes(fam)) {
      preferred.push(entry);
    } else {
      rest.push(entry);
    }
  }
  if (preferred.length === 0) return pool;
  const nextFamilies = [
    fam,
    ...(pool.preferredFamilies ?? []).filter((f) => f.toLowerCase() !== fam),
  ].slice(0, 8);
  return {
    ...pool,
    entries: [...preferred, ...rest],
    preferredFamilies: nextFamilies,
  };
}

export function insertSelectedModel(
  pool: ModelPoolConfig,
  entry: ModelPoolEntry,
): ModelPoolConfig {
  const key = makePoolRowKey(entry.providerId, entry.modelId);
  if (pool.entries.some((e) => makePoolRowKey(e.providerId, e.modelId) === key)) {
    return pool;
  }
  if (pool.entries.length >= 64) {
    return pool;
  }
  const nextEntries = [...pool.entries];
  const topFamily = pool.preferredFamilies?.[0]?.trim().toLowerCase();
  if (topFamily && entry.modelId.toLowerCase().includes(topFamily)) {
    let lastMatchIdx = -1;
    for (let i = 0; i < nextEntries.length; i += 1) {
      if (nextEntries[i]!.modelId.toLowerCase().includes(topFamily)) {
        lastMatchIdx = i;
      } else {
        break;
      }
    }
    nextEntries.splice(lastMatchIdx + 1, 0, entry);
  } else {
    nextEntries.push(entry);
  }
  return {
    ...pool,
    entries: nextEntries,
  };
}

export function removeSelectedModel(
  pool: ModelPoolConfig,
  providerId: string,
  modelId: string,
): {
  nextPool: ModelPoolConfig;
  removedEntry: ModelPoolEntry | null;
  removedIndex: number;
} {
  const key = makePoolRowKey(providerId, modelId);
  const removedIndex = pool.entries.findIndex(
    (e) => makePoolRowKey(e.providerId, e.modelId) === key,
  );
  if (removedIndex < 0) {
    return { nextPool: pool, removedEntry: null, removedIndex: -1 };
  }
  const removedEntry = pool.entries[removedIndex]!;
  return {
    nextPool: {
      ...pool,
      entries: pool.entries.filter((_, idx) => idx !== removedIndex),
    },
    removedEntry,
    removedIndex,
  };
}

export function restoreRemovedModel(
  pool: ModelPoolConfig,
  entry: ModelPoolEntry,
  index: number,
): ModelPoolConfig {
  const key = makePoolRowKey(entry.providerId, entry.modelId);
  if (pool.entries.some((e) => makePoolRowKey(e.providerId, e.modelId) === key)) {
    return pool;
  }
  const nextEntries = [...pool.entries];
  const clamped = Math.max(0, Math.min(index, nextEntries.length));
  nextEntries.splice(clamped, 0, entry);
  return {
    ...pool,
    entries: nextEntries.slice(0, 64),
  };
}

export function resetMatrixRow(
  pool: ModelPoolConfig,
  providerId: string,
  modelId: string,
  model: DiscoveredProviderModel,
  cliCapabilities: ReadonlyArray<ProviderCapabilityId>,
): ModelPoolConfig {
  const rowKey = makePoolRowKey(providerId, modelId);
  const rebuilt = buildDefaultMatrixEntry({
    providerId,
    model,
    cliCapabilities,
  });
  return {
    ...pool,
    entries: pool.entries.map((entry) => {
      if (makePoolRowKey(entry.providerId, entry.modelId) !== rowKey) {
        return entry;
      }
      const next: ModelPoolEntry = {
        providerId: entry.providerId,
        modelId: entry.modelId,
        cells: rebuilt.cells,
        ...(entry.defaultEffort !== undefined ? { defaultEffort: entry.defaultEffort } : {}),
        ...(entry.note !== undefined ? { note: entry.note } : {}),
        ...(entry.addedAt !== undefined ? { addedAt: entry.addedAt } : {}),
        ...(rebuilt.isFreeTierHint ? { isFreeTierHint: true } : {}),
      };
      return next;
    }),
  };
}

export function updateMatrixRowEffort(
  pool: ModelPoolConfig,
  providerId: string,
  modelId: string,
  defaultEffort: string | null,
): ModelPoolConfig {
  const rowKey = makePoolRowKey(providerId, modelId);
  return {
    ...pool,
    entries: pool.entries.map((entry) =>
      makePoolRowKey(entry.providerId, entry.modelId) === rowKey
        ? { ...entry, defaultEffort }
        : entry,
    ),
  };
}

export function updateMatrixRowMeta(
  pool: ModelPoolConfig,
  providerId: string,
  modelId: string,
  metaPatch: ModelMetaOverride,
): ModelPoolConfig {
  const rowKey = makePoolRowKey(providerId, modelId);
  return {
    ...pool,
    entries: pool.entries.map((entry) => {
      if (makePoolRowKey(entry.providerId, entry.modelId) !== rowKey) {
        return entry;
      }
      const merged: ModelMetaOverride = {
        ...(entry.meta ?? {}),
        ...metaPatch,
      };
      for (const k of Object.keys(merged) as Array<keyof ModelMetaOverride>) {
        if (merged[k] === undefined) delete merged[k];
      }
      if (Object.keys(merged).length === 0) {
        const rest = { ...entry };
        delete rest.meta;
        return rest;
      }
      return { ...entry, meta: merged };
    }),
  };
}

export function buildMatrixRowFromCatalogModel(
  model: DiscoveredCatalogModelEntry,
  cliCapabilities: ReadonlyArray<ProviderCapabilityId>,
): ModelPoolEntry {
  const hasDefaults = Object.keys(model.defaultCells ?? {}).length > 0;
  if (hasDefaults) {
    return {
      providerId: model.providerId,
      modelId: model.modelId,
      cells: { ...model.defaultCells },
      ...(model.defaultEffort !== undefined ? { defaultEffort: model.defaultEffort } : {}),
      addedAt: Date.now(),
      ...(model.isFreeTier ? { isFreeTierHint: true } : {}),
    };
  }
  return buildDefaultMatrixEntry({
    providerId: model.providerId,
    model: {
      id: model.modelId,
      name: model.displayName || model.modelId,
      displayName: model.displayName,
      defaultEffort: model.defaultEffort,
      supportedEfforts: model.supportedEfforts,
      probedCapabilities: model.capabilities,
      contextWindowK: model.contextWindowK,
    },
    cliCapabilities,
    addedAt: Date.now(),
  });
}

/** 首次空状态 / 引导「快速选用推荐模型」：精选最多 4 个已鉴权、非免费、多档多模态互补模型 */
export function pickRecommendedStarterModels(
  discoveredModels: ReadonlyArray<DiscoveredCatalogModelEntry>,
  providers: ReadonlyArray<{ id: string; available: boolean; capabilities?: ReadonlyArray<ProviderCapabilityId> }>,
): ModelPoolEntry[] {
  const availProvIds = new Set(providers.filter((p) => p.available).map((p) => p.id));
  const candidates = discoveredModels.filter(
    (m) =>
      availProvIds.has(m.providerId) &&
      m.authStatus !== "unauthenticated" &&
      !m.isFreeTier,
  );
  if (candidates.length === 0) {
    const fallback = discoveredModels
      .filter((m) => availProvIds.has(m.providerId) && m.authStatus !== "unauthenticated")
      .slice(0, 4);
    return fallback.map((m) =>
      buildMatrixRowFromCatalogModel(
        m,
        providers.find((p) => p.id === m.providerId)?.capabilities ?? [],
      ),
    );
  }

  const picked: DiscoveredCatalogModelEntry[] = [];
  const usedKeys = new Set<string>();
  const addCandidate = (m: DiscoveredCatalogModelEntry | undefined) => {
    if (!m || picked.length >= 4) return;
    const key = makePoolRowKey(m.providerId, m.modelId);
    if (usedKeys.has(key)) return;
    usedKeys.add(key);
    picked.push(m);
  };

  addCandidate(
    candidates.find(
      (m) =>
        /gemini/i.test(m.modelId) &&
        m.defaultCells.reasoning === "high" &&
        m.defaultCells.coding === "high",
    ) ??
      candidates.find(
        (m) =>
          m.defaultCells.reasoning === "high" && m.defaultCells.coding === "high",
      ),
  );
  addCandidate(
    candidates.find(
      (m) =>
        /flash|lite|mini|haiku/i.test(m.modelId) &&
        m.defaultCells.text !== undefined,
    ),
  );
  const firstPoolKey = picked[0]
    ? `${picked[0].providerId}:${picked[0].poolId}`
    : "";
  addCandidate(
    candidates.find(
      (m) =>
        `${m.providerId}:${m.poolId}` !== firstPoolKey &&
        (m.defaultCells.coding === "high" || m.defaultCells.reasoning === "high"),
    ) ??
      candidates.find(
        (m) => `${m.providerId}:${m.poolId}` !== firstPoolKey,
      ),
  );
  addCandidate(
    candidates.find(
      (m) =>
        m.defaultCells.video_generation !== undefined ||
        /deepseek/i.test(m.modelId),
    ),
  );

  for (const m of candidates) {
    if (picked.length >= 4) break;
    addCandidate(m);
  }

  return picked.map((m) =>
    buildMatrixRowFromCatalogModel(
      m,
      providers.find((p) => p.id === m.providerId)?.capabilities ?? [],
    ),
  );
}

export interface MatrixCellTransportStatus {
  kind: "ok" | "cli_tool" | "warning";
  badgeLabel?: string;
  title?: string;
}

export function evaluateMatrixCellTransportStatus(input: {
  entry: ModelPoolEntry;
  columnId: string;
  cliCapabilities: ReadonlyArray<ProviderCapabilityId>;
  model?: DiscoveredProviderModel | null;
}): MatrixCellTransportStatus {
  const val = input.entry.cells[input.columnId];
  if (!val) return { kind: "ok" };
  if (input.columnId === "vision") {
    const mode = evaluateJointVisionCapability(["vision"], input.cliCapabilities);
    if (mode === "none") {
      return {
        kind: "warning",
        title: "所属 CLI 不支持传图或读图降级，带图任务会安全跳过此行",
      };
    }
    if (mode === "file_fallback") {
      return {
        kind: "cli_tool",
        badgeLabel: "路径",
        title: "通过工作区图片路径降级读图",
      };
    }
    return { kind: "ok" };
  }
  const builtin = inferBuiltinModelProfile(input.entry.modelId);
  if (input.columnId === "image_generation") {
    const isNative =
      builtin.capabilities.includes("image_generation") ||
      Boolean(input.model?.probedCapabilities?.includes("image_generation"));
    if (isNative) return { kind: "ok" };
    if (input.cliCapabilities.includes("native_image_gen")) {
      return {
        kind: "cli_tool",
        badgeLabel: "CLI",
        title: "通过所属 CLI 内置生图工具执行",
      };
    }
    return {
      kind: "warning",
      title: "非原生生图模型且 CLI 无生图工具，需接入插件或改设为 —",
    };
  }
  if (input.columnId === "video_generation") {
    const isNative =
      builtin.capabilities.includes("video_generation") ||
      Boolean(input.model?.probedCapabilities?.includes("video_generation"));
    if (isNative) return { kind: "ok" };
    if (input.cliCapabilities.includes("native_video_gen")) {
      return {
        kind: "cli_tool",
        badgeLabel: "CLI",
        title: "通过所属 CLI 视频工具执行",
      };
    }
    return {
      kind: "warning",
      title: "非原生生视频模型且 CLI 无视频工具，需接入插件或改设为 —",
    };
  }
  return { kind: "ok" };
}

export function getShortSkipReasonLabel(reason: DispatchSkipReason, detail?: string): string {
  switch (reason) {
    case "missing_required_capability": {
      if (detail?.includes("专用媒体")) {
        return "专用媒体";
      }
      const m = detail?.match(/「([^」]+)」/);
      if (m?.[1]) {
        const core = MATRIX_CORE_COLUMN_DEFS.find((c) => c.id === m[1]);
        return `缺「${core?.shortLabel ?? m[1].replace(/^(?:custom|ext):/i, "")}」`;
      }
      return "缺所需能力";
    }
    case "below_difficulty_floor":
      return "低于难度";
    case "upward_borrow_disabled":
      return "禁止借档";
    case "pool_cooldown":
      return "冷却中";
    case "provider_unavailable":
      return "CLI 离线";
    case "context_window_too_small":
      return "窗口不足";
    case "free_tier_blocked":
      return "免费档拦截";
    default:
      return DISPATCH_SKIP_REASON_LABELS[reason] ?? "已跳过";
  }
}

export interface MatrixRowPreviewState {
  kind: "primary" | "fallback" | "skipped" | "idle";
  rank?: number;
  skipReason?: DispatchSkipReason;
  skipShortLabel?: string;
  skipDetail?: string;
  effectiveTier?: TaskDifficulty;
  selectionBand?: "exact" | "borrow" | "bias";
}

export function computeMatrixPreviewHighlight(input: {
  modelPool: ModelPoolConfig;
  providers: ReadonlyArray<ModelPoolDispatchProvider>;
  policy: Partial<ModelFallbackPolicy>;
  cooldowns?: ReadonlyArray<QuotaPoolCooldown>;
  poolBufferExhaustedKeys?: ReadonlyArray<string>;
  dailyBudgetExceeded?: boolean;
  requiredTags: ReadonlyArray<ModelCapabilityId>;
  difficulty: TaskDifficulty;
  hasImages: boolean;
  coolPrimaryPool: boolean;
}): {
  decision: DispatchDecisionRecord;
  baselinePrimaryPoolKey: string | null;
  rowStateByKey: Map<string, MatrixRowPreviewState>;
} {
  const now = Date.now();
  const baseCooled = new Set<string>();
  for (const cd of input.cooldowns ?? []) {
    if (cd.cooldownUntil > now) baseCooled.add(cd.quotaPoolKey);
  }
  for (const key of input.poolBufferExhaustedKeys ?? []) {
    baseCooled.add(key);
  }

  const baseDecision = resolveModelPoolDispatch(
    {
      requiredTags: [...input.requiredTags],
      difficulty: input.difficulty,
      phase: "initial",
      contextHints: { hasImages: input.hasImages },
    },
    {
      providers: input.providers,
      modelPool: input.modelPool,
      policy: input.policy,
      cooledPoolKeys: baseCooled,
      dailyBudgetExceeded: input.dailyBudgetExceeded,
    },
  );
  const baselinePrimaryPoolKey = baseDecision.selected?.poolKey ?? null;

  let decision = baseDecision;
  if (input.coolPrimaryPool && baselinePrimaryPoolKey) {
    const cooledWithPrimary = new Set(baseCooled);
    cooledWithPrimary.add(baselinePrimaryPoolKey);
    decision = resolveModelPoolDispatch(
      {
        requiredTags: [...input.requiredTags],
        difficulty: input.difficulty,
        phase: "initial",
        contextHints: { hasImages: input.hasImages },
      },
      {
        providers: input.providers,
        modelPool: input.modelPool,
        policy: input.policy,
        cooledPoolKeys: cooledWithPrimary,
        dailyBudgetExceeded: input.dailyBudgetExceeded,
      },
    );
  }

  const rowStateByKey = new Map<string, MatrixRowPreviewState>();
  if (decision.resolved && decision.selected) {
    const primaryKey = makePoolRowKey(
      decision.selected.providerId,
      decision.selected.modelId,
    );
    rowStateByKey.set(primaryKey, {
      kind: "primary",
      rank: 1,
      effectiveTier: decision.selected.effectiveTier,
    });
  }
  decision.fallbackPreview.forEach((fb, idx) => {
    const key = makePoolRowKey(fb.providerId, fb.modelId);
    if (!rowStateByKey.has(key)) {
      rowStateByKey.set(key, {
        kind: "fallback",
        rank: idx + 2,
        effectiveTier: fb.effectiveTier,
        selectionBand: fb.selectionBand,
      });
    }
  });
  for (const sk of decision.skippedCandidates) {
    const key = makePoolRowKey(sk.providerId, sk.modelId);
    if (!rowStateByKey.has(key)) {
      rowStateByKey.set(key, {
        kind: "skipped",
        skipReason: sk.reason,
        skipShortLabel: getShortSkipReasonLabel(sk.reason, sk.detail),
        skipDetail: sk.detail,
      });
    }
  }
  for (const entry of input.modelPool.entries) {
    const key = makePoolRowKey(entry.providerId, entry.modelId);
    if (!rowStateByKey.has(key)) {
      rowStateByKey.set(key, { kind: "idle" });
    }
  }

  return { decision, baselinePrimaryPoolKey, rowStateByKey };
}

export function isBindingStaleInPool(
  pool: ModelPoolConfig | null | undefined,
  dispatchSchemaVersion: number | undefined,
  providerId: string | null | undefined,
  modelId: string | null | undefined,
): boolean {
  if (dispatchSchemaVersion !== 3) return false;
  const pid = (providerId ?? "").trim();
  const mid = (modelId ?? "").trim();
  if (!pid || !mid) return false;
  return !isModelSelectedInPool(pool ?? DEFAULT_MODEL_POOL_CONFIG, pid, mid);
}

/** 构造「仅含已选模型」的 StudioSelect 选项（值格式：`${providerId}::${modelId}`，首项 "" 为自动） */
export function buildSelectedModelSelectOptions(input: {
  providers: ReadonlyArray<Pick<DiscoveredProviderInfo, "id" | "displayName" | "models">>;
  pool: ModelPoolConfig | null | undefined;
  dispatchSchemaVersion: number | undefined;
  emptyLabel?: string;
}): StudioSelectOptionOrGroup[] {
  const emptyLabel = input.emptyLabel ?? "跟随全局自动调度";
  const options: StudioSelectOptionOrGroup[] = [{ value: "", label: emptyLabel }];

  if (input.dispatchSchemaVersion === 3) {
    const pool = input.pool ?? DEFAULT_MODEL_POOL_CONFIG;
    for (const entry of pool.entries) {
      const prov = input.providers.find(
        (p) => p.id.toLowerCase() === entry.providerId.toLowerCase(),
      );
      const model = prov?.models?.find(
        (m) => m.id.toLowerCase() === entry.modelId.toLowerCase(),
      );
      const parsed = parseModelDisplayMeta(entry.modelId, model?.name ?? entry.modelId);
      const displayName = model?.displayName?.trim() || parsed.displayName;
      const provShort = formatProviderShortLabel(entry.providerId, input.providers);
      options.push({
        value: `${entry.providerId}::${entry.modelId}`,
        label: displayName,
        hint: provShort,
        keywords: `${entry.providerId} ${provShort} ${entry.modelId} ${displayName}`,
      });
    }
    return options;
  }

  for (const prov of input.providers) {
    const provModels = prov.models ?? [];
    if (provModels.length === 0) continue;
    const provShort = formatProviderShortLabel(prov.id, input.providers);
    options.push({
      label: provShort,
      options: provModels.map((m) => {
        const parsed = parseModelDisplayMeta(m.id, m.name);
        const displayName = m.displayName?.trim() || parsed.displayName;
        return {
          value: `${prov.id}::${m.id}`,
          label: displayName,
          hint: provShort,
          keywords: `${prov.id} ${provShort} ${m.id} ${displayName}`,
        };
      }),
    });
  }
  return options;
}

export function resolveModelRowMeta(
  entry: ModelPoolEntry,
  providers: ReadonlyArray<DiscoveredProviderInfo>,
  providerSummaries?: ReadonlyArray<ProviderCatalogSummary>,
) {
  const prov = providers.find((p) => p.id === entry.providerId);
  const summary = providerSummaries?.find((p) => p.id === entry.providerId);
  const model =
    prov?.models?.find((m) => m.id.toLowerCase() === entry.modelId.toLowerCase()) ??
    null;
  const parsed = parseModelDisplayMeta(entry.modelId, model?.name ?? entry.modelId);
  const displayName = model?.displayName?.trim() || parsed.displayName;
  const cliShort = formatProviderShortLabel(
    entry.providerId,
    providerSummaries && providerSummaries.length > 0 ? providerSummaries : providers,
  );
  const cliCapabilities: ReadonlyArray<ProviderCapabilityId> =
    summary?.capabilities ?? prov?.capabilities ?? [];
  const available = summary?.available ?? prov?.available ?? true;
  const meta = inferEffectiveModelMeta(entry, model);
  const poolId = defaultExtractPoolId(entry.providerId, entry.modelId);
  const poolKey = `${entry.providerId}:${poolId}`;
  return {
    displayName,
    cliShort,
    cliCapabilities,
    available,
    model,
    meta,
    poolId,
    poolKey,
    contextLabel: formatContextWindowBadge(meta.contextWindowK),
  };
}

export function findModelBindingUsages(
  providerId: string,
  modelId: string,
  context: {
    pinnedCoordinator?: { providerId: string; modelId: string } | null;
    extraUsages?: ReadonlyArray<{ providerId: string; modelId: string; label: string }>;
  },
): string[] {
  const target = makePoolRowKey(providerId, modelId);
  const usages: string[] = [];
  if (
    context.pinnedCoordinator &&
    makePoolRowKey(
      context.pinnedCoordinator.providerId,
      context.pinnedCoordinator.modelId,
    ) === target
  ) {
    usages.push("主总控");
  }
  for (const item of context.extraUsages ?? []) {
    if (makePoolRowKey(item.providerId, item.modelId) === target) {
      usages.push(item.label);
    }
  }
  return usages;
}

export function formatMatrixRowSummaryForProviders(
  providers: ReadonlyArray<DiscoveredProviderInfo>,
  pool: ModelPoolConfig,
): DiscoveredProviderInfo[] {
  return filterProvidersToSelectedPool(providers, pool);
}

export function computeScenarioPreviewHighlight(input: {
  modelPool: ModelPoolConfig;
  providers: ReadonlyArray<ModelPoolDispatchProvider>;
  policy: Partial<ModelFallbackPolicy>;
  cooldowns?: ReadonlyArray<QuotaPoolCooldown>;
  poolBufferExhaustedKeys?: ReadonlyArray<string>;
  dailyBudgetExceeded?: boolean;
  scenario: ModelPoolTestScenario;
  extraCooledKeys?: ReadonlyArray<string>;
}): {
  decision: DispatchDecisionRecord;
  baselinePrimaryPoolKey: string | null;
  simulated429RowKey: string | null;
  rowStateByKey: Map<string, MatrixRowPreviewState>;
} {
  const now = Date.now();
  const baseCooled = new Set<string>(input.extraCooledKeys ?? []);
  for (const cd of input.cooldowns ?? []) {
    if (cd.cooldownUntil > now) baseCooled.add(cd.quotaPoolKey);
  }
  for (const key of input.poolBufferExhaustedKeys ?? []) {
    baseCooled.add(key);
  }
  const s = input.scenario;
  const pinned =
    s.respectPinnedCoordinator && input.modelPool.pinnedCoordinator?.providerId && input.modelPool.pinnedCoordinator?.modelId
      ? {
          providerId: input.modelPool.pinnedCoordinator.providerId,
          modelId: input.modelPool.pinnedCoordinator.modelId,
          ...(input.modelPool.pinnedCoordinator.effort ? { effort: input.modelPool.pinnedCoordinator.effort } : {}),
        }
      : null;

  const baseReq = {
    activity: s.activity,
    difficulty: s.difficulty,
    ...(s.requiredTags && s.requiredTags.length > 0 ? { requiredTags: [...s.requiredTags] } : {}),
    phase: "initial" as const,
    contextHints: {
      ...(s.hasImages ? { hasImages: true } : {}),
      ...(pinned ? { explicitOverride: pinned } : {}),
    },
  };

  const baseDecision = resolveModelPoolDispatch(baseReq, {
    providers: input.providers,
    modelPool: input.modelPool,
    policy: input.policy,
    cooledPoolKeys: baseCooled,
    dailyBudgetExceeded: input.dailyBudgetExceeded,
  });
  const baselinePrimaryPoolKey = baseDecision.selected?.poolKey ?? null;
  const simulated429RowKey =
    s.simulatePrimary429 && baseDecision.selected
      ? makePoolRowKey(baseDecision.selected.providerId, baseDecision.selected.modelId)
      : null;

  let decision = baseDecision;
  if (s.simulatePrimary429 && baselinePrimaryPoolKey) {
    const cooledWithPrimary = new Set(baseCooled);
    cooledWithPrimary.add(baselinePrimaryPoolKey);
    decision = resolveModelPoolDispatch(
      {
        ...baseReq,
        phase: "quota_failover",
        currentTarget: baseDecision.selected
          ? {
              providerId: baseDecision.selected.providerId,
              modelId: baseDecision.selected.modelId,
            }
          : undefined,
      },
      {
        providers: input.providers,
        modelPool: input.modelPool,
        policy: input.policy,
        cooledPoolKeys: cooledWithPrimary,
        dailyBudgetExceeded: input.dailyBudgetExceeded,
      },
    );
  }

  const rowStateByKey = new Map<string, MatrixRowPreviewState>();
  if (decision.resolved && decision.selected) {
    const primaryKey = makePoolRowKey(
      decision.selected.providerId,
      decision.selected.modelId,
    );
    rowStateByKey.set(primaryKey, {
      kind: "primary",
      rank: 1,
      effectiveTier: decision.selected.effectiveTier,
    });
  }
  decision.fallbackPreview.forEach((fb, idx) => {
    const key = makePoolRowKey(fb.providerId, fb.modelId);
    if (!rowStateByKey.has(key)) {
      rowStateByKey.set(key, {
        kind: "fallback",
        rank: idx + 2,
        effectiveTier: fb.effectiveTier,
        selectionBand: fb.selectionBand,
      });
    }
  });
  for (const sk of decision.skippedCandidates) {
    const key = makePoolRowKey(sk.providerId, sk.modelId);
    if (!rowStateByKey.has(key)) {
      rowStateByKey.set(key, {
        kind: "skipped",
        skipReason: sk.reason,
        skipShortLabel: getShortSkipReasonLabel(sk.reason, sk.detail),
        skipDetail: sk.detail,
      });
    }
  }
  for (const entry of input.modelPool.entries) {
    const key = makePoolRowKey(entry.providerId, entry.modelId);
    if (!rowStateByKey.has(key)) {
      rowStateByKey.set(key, { kind: "idle" });
    }
  }

  return { decision, baselinePrimaryPoolKey, simulated429RowKey, rowStateByKey };
}

export function resolveRowDisplayState(
  entry: ModelPoolEntry,
  cliCapabilities: ReadonlyArray<ProviderCapabilityId>,
  model?: DiscoveredProviderModel | null,
) {
  const roleTier = resolveEntryRoleTier(entry);
  const supported = resolveEntrySupportedCapabilities(entry, cliCapabilities, model);
  const freeTierLimited = Boolean(entry.freeTierLimited ?? entry.isFreeTierHint);
  return { roleTier, supported, freeTierLimited };
}

export { MATRIX_CORE_CAPABILITIES };
