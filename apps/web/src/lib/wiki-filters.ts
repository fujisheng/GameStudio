import type {
  KnowledgeCategory,
  KnowledgeDocStatus,
  KnowledgeFileKind,
  KnowledgeSortBy,
  KnowledgeSourceGroup,
  ProjectKnowledgeItem,
} from "./api";
import type { StudioIconName } from "../components/icons";

export type PurifiedDocBucket =
  | "ledgers"
  | "standards"
  | "architecture"
  | "art"
  | "design"
  | "historical";

export type DocsBucketFilter =
  | "active"
  | "ledgers"
  | "standards"
  | "architecture"
  | "art"
  | "design"
  | "all";

export type DocsPurifiedSortKey = "recommended" | "updated_desc" | "title_asc";

export interface PurifiedDocBucketMeta {
  key: PurifiedDocBucket;
  label: string;
  shortLabel: string;
  icon: StudioIconName;
}

export const PURIFIED_ACTIVE_BUCKET_ORDER = [
  "standards",
  "architecture",
  "art",
  "design",
] as const;

export const PURIFIED_DOC_BUCKET_META: Readonly<
  Record<PurifiedDocBucket, PurifiedDocBucketMeta>
> = {
  ledgers: {
    key: "ledgers",
    label: "核心三账本",
    shortLabel: "核心三账本",
    icon: "lock",
  },
  standards: {
    key: "standards",
    label: "硬约束与规范",
    shortLabel: "硬约束与规范",
    icon: "shield-check",
  },
  architecture: {
    key: "architecture",
    label: "架构设计",
    shortLabel: "架构设计",
    icon: "layers",
  },
  art: {
    key: "art",
    label: "美术与视觉风格",
    shortLabel: "美术与视觉风格",
    icon: "palette",
  },
  design: {
    key: "design",
    label: "玩法与策划文档",
    shortLabel: "玩法与策划",
    icon: "gamepad",
  },
  historical: {
    key: "historical",
    label: "历史与已替代文档",
    shortLabel: "历史参考",
    icon: "history",
  },
};

export interface DocsBucketFilterOption {
  key: DocsBucketFilter;
  label: string;
  icon: StudioIconName;
  dividerBefore?: boolean;
}

export const DOCS_BUCKET_FILTER_OPTIONS: ReadonlyArray<DocsBucketFilterOption> = [
  { key: "active", label: "全部现行", icon: "book-open" },
  { key: "ledgers", label: "核心三账本", icon: "lock", dividerBefore: true },
  { key: "standards", label: "硬约束与规范", icon: "shield-check" },
  { key: "architecture", label: "架构设计", icon: "layers" },
  { key: "art", label: "美术与视觉风格", icon: "palette" },
  { key: "design", label: "玩法与策划", icon: "gamepad" },
  { key: "all", label: "全部含历史", icon: "history", dividerBefore: true },
];

export const DOCS_SORT_CYCLE_ORDER: ReadonlyArray<DocsPurifiedSortKey> = [
  "recommended",
  "updated_desc",
  "title_asc",
];

export const DOCS_SORT_LABELS: Readonly<Record<DocsPurifiedSortKey, string>> = {
  recommended: "推荐排序",
  updated_desc: "最近更新",
  title_asc: "标题 A-Z",
};

const VALID_DOCS_BUCKET_FILTERS = new Set<DocsBucketFilter>([
  "active",
  "ledgers",
  "standards",
  "architecture",
  "art",
  "design",
  "all",
]);

const WIKI_BUCKET_STORAGE_KEY = "gamestudio_docs_bucket_filter_v8";
const memoryBucketFallback = new Map<string, DocsBucketFilter>();

export type WikiStatusFilter =
  | "all"
  | "active"
  | KnowledgeDocStatus
  | "historical";

export type WikiSourceFilter = "all" | KnowledgeSourceGroup;
export type WikiKindFilter = "all" | KnowledgeFileKind;
export type WikiDocTypeFilter =
  | "all"
  | "gdd"
  | "decision"
  | "architecture"
  | "design_system"
  | "baseline"
  | "reference";

export interface WikiFilterState {
  category: KnowledgeCategory | "all";
  docType?: WikiDocTypeFilter;
  status: WikiStatusFilter;
  kind: WikiKindFilter;
  source: WikiSourceFilter;
  sortBy: KnowledgeSortBy;
  query: string;
}

export const DEFAULT_WIKI_FILTERS: Readonly<WikiFilterState> = {
  category: "all",
  docType: "all",
  status: "all",
  kind: "all",
  source: "all",
  sortBy: "recommended",
  query: "",
};

const WIKI_FILTERS_STORAGE_KEY = "gamestudio_wiki_filters_v1";
const WIKI_ACTIVE_PATH_STORAGE_KEY = "gamestudio_wiki_active_path_v1";

const VALID_CATEGORIES = new Set<KnowledgeCategory | "all">([
  "all",
  "design",
  "tech",
  "art",
  "qa",
  "general",
]);

const VALID_DOC_TYPES = new Set<WikiDocTypeFilter>([
  "all",
  "gdd",
  "decision",
  "architecture",
  "design_system",
  "baseline",
  "reference",
]);

const VALID_STATUSES = new Set<WikiStatusFilter>([
  "all",
  "active",
  "canonical",
  "draft",
  "superseded",
  "archived",
  "historical",
]);

const VALID_KINDS = new Set<WikiKindFilter>([
  "all",
  "markdown",
  "json",
  "text",
  "image",
  "video",
  "audio",
]);

const VALID_SOURCES = new Set<WikiSourceFilter>([
  "all",
  "ledger",
  "docs",
  "superpowers",
  "root",
]);

const VALID_SORTS = new Set<KnowledgeSortBy>([
  "recommended",
  "updated_desc",
  "updated_asc",
  "title_asc",
  "path_asc",
]);

const memoryFiltersFallback = new Map<string, WikiFilterState>();
const memoryActivePathFallback = new Map<string, string>();

export function normalizeWikiFilterState(raw: unknown): WikiFilterState {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_WIKI_FILTERS };
  }
  const obj = raw as Record<string, unknown>;
  const category =
    typeof obj.category === "string" &&
    VALID_CATEGORIES.has(obj.category as KnowledgeCategory | "all")
      ? (obj.category as KnowledgeCategory | "all")
      : DEFAULT_WIKI_FILTERS.category;
  const docType =
    typeof obj.docType === "string" &&
    VALID_DOC_TYPES.has(obj.docType as WikiDocTypeFilter)
      ? (obj.docType as WikiDocTypeFilter)
      : DEFAULT_WIKI_FILTERS.docType;
  const status =
    typeof obj.status === "string" &&
    VALID_STATUSES.has(obj.status as WikiStatusFilter)
      ? (obj.status as WikiStatusFilter)
      : DEFAULT_WIKI_FILTERS.status;
  const kind =
    typeof obj.kind === "string" && VALID_KINDS.has(obj.kind as WikiKindFilter)
      ? (obj.kind as WikiKindFilter)
      : DEFAULT_WIKI_FILTERS.kind;
  const source =
    typeof obj.source === "string" &&
    VALID_SOURCES.has(obj.source as WikiSourceFilter)
      ? (obj.source as WikiSourceFilter)
      : DEFAULT_WIKI_FILTERS.source;
  const sortBy =
    typeof obj.sortBy === "string" &&
    VALID_SORTS.has(obj.sortBy as KnowledgeSortBy)
      ? (obj.sortBy as KnowledgeSortBy)
      : DEFAULT_WIKI_FILTERS.sortBy;
  const query = typeof obj.query === "string" ? obj.query : "";
  return { category, docType, status, kind, source, sortBy, query };
}

export function areWikiFiltersEqual(
  a: WikiFilterState,
  b: WikiFilterState,
): boolean {
  return (
    a.category === b.category &&
    (a.docType ?? "all") === (b.docType ?? "all") &&
    a.status === b.status &&
    a.kind === b.kind &&
    a.source === b.source &&
    a.sortBy === b.sortBy &&
    a.query === b.query
  );
}

function readUrlWikiFilters(projectId: string): WikiFilterState | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const urlProject = params.get("wiki_project");
    if (urlProject && urlProject !== projectId) {
      return null;
    }
    const hasAnyParam =
      params.has("wiki_cat") ||
      params.has("wiki_doctype") ||
      params.has("wiki_status") ||
      params.has("wiki_source") ||
      params.has("wiki_kind") ||
      params.has("wiki_sort") ||
      params.has("wiki_q");
    if (!hasAnyParam) {
      return null;
    }
    return normalizeWikiFilterState({
      category: params.get("wiki_cat") ?? undefined,
      docType: params.get("wiki_doctype") ?? undefined,
      status: params.get("wiki_status") ?? undefined,
      source: params.get("wiki_source") ?? undefined,
      kind: params.get("wiki_kind") ?? undefined,
      sortBy: params.get("wiki_sort") ?? undefined,
      query: params.get("wiki_q") ?? "",
    });
  } catch {
    return null;
  }
}

export function syncWikiFiltersToUrl(
  projectId: string,
  filters: WikiFilterState,
): void {
  if (typeof window === "undefined" || !window.history?.replaceState) {
    return;
  }
  try {
    const url = new URL(window.location.href);
    const params = url.searchParams;
    params.delete("wiki_project");
    params.delete("wiki_cat");
    params.delete("wiki_doctype");
    params.delete("wiki_status");
    params.delete("wiki_source");
    params.delete("wiki_kind");
    params.delete("wiki_sort");
    params.delete("wiki_q");

    const normalized = normalizeWikiFilterState(filters);
    if (hasActiveWikiFilters(normalized)) {
      params.set("wiki_project", projectId);
      if (normalized.category !== "all") params.set("wiki_cat", normalized.category);
      if (normalized.docType && normalized.docType !== "all") params.set("wiki_doctype", normalized.docType);
      if (normalized.status !== "all") params.set("wiki_status", normalized.status);
      if (normalized.source !== "all") params.set("wiki_source", normalized.source);
      if (normalized.kind !== "all") params.set("wiki_kind", normalized.kind);
      if (normalized.sortBy !== "recommended") {
        params.set("wiki_sort", normalized.sortBy);
      }
      if (normalized.query.trim()) params.set("wiki_q", normalized.query);
    }

    const nextSearch = params.toString();
    const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ""}${url.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, "", nextUrl);
    }
  } catch {
    // ignore history API errors in restricted WebViews
  }
}

function readStorageRecord<T>(key: string): Record<string, T> | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, T>;
    }
    return {};
  } catch {
    return null;
  }
}

/** 读取指定项目的持久化 Wiki 筛选状态（URL 显式参数 > localStorage > 默认） */
export function readPersistedWikiFilters(projectId: string): WikiFilterState {
  if (!projectId) {
    return { ...DEFAULT_WIKI_FILTERS };
  }
  const fromUrl = readUrlWikiFilters(projectId);
  if (fromUrl) {
    return fromUrl;
  }
  const storedMap = readStorageRecord<unknown>(WIKI_FILTERS_STORAGE_KEY);
  if (storedMap !== null) {
    return normalizeWikiFilterState(storedMap[projectId]);
  }
  return { ...(memoryFiltersFallback.get(projectId) ?? DEFAULT_WIKI_FILTERS) };
}

/** 持久化指定项目的 Wiki 筛选状态（按 projectId 隔离，刷新与切走再切回均完整保留） */
export function writePersistedWikiFilters(
  projectId: string,
  filters: WikiFilterState,
): void {
  if (!projectId) {
    return;
  }
  const normalized = normalizeWikiFilterState(filters);
  const storedMap = readStorageRecord<WikiFilterState>(WIKI_FILTERS_STORAGE_KEY);
  if (storedMap !== null) {
    if (hasActiveWikiFilters(normalized)) {
      storedMap[projectId] = normalized;
    } else {
      delete storedMap[projectId];
    }
    try {
      window.localStorage.setItem(
        WIKI_FILTERS_STORAGE_KEY,
        JSON.stringify(storedMap),
      );
    } catch {
      memoryFiltersFallback.set(projectId, normalized);
    }
  } else {
    memoryFiltersFallback.set(projectId, normalized);
  }
}

/** 读取指定项目上次阅读的 Wiki 文档路径 */
export function readPersistedWikiActivePath(projectId: string): string | null {
  if (!projectId) {
    return null;
  }
  const storedMap = readStorageRecord<string>(WIKI_ACTIVE_PATH_STORAGE_KEY);
  if (storedMap !== null) {
    const val = storedMap[projectId];
    return typeof val === "string" && val.trim().length > 0 ? val : null;
  }
  return memoryActivePathFallback.get(projectId) ?? null;
}

/** 持久化指定项目当前阅读的 Wiki 文档路径 */
export function writePersistedWikiActivePath(
  projectId: string,
  docPath: string | null,
): void {
  if (!projectId) {
    return;
  }
  const storedMap = readStorageRecord<string>(WIKI_ACTIVE_PATH_STORAGE_KEY);
  if (storedMap !== null) {
    if (docPath && docPath.trim().length > 0) {
      storedMap[projectId] = docPath;
    } else {
      delete storedMap[projectId];
    }
    try {
      window.localStorage.setItem(
        WIKI_ACTIVE_PATH_STORAGE_KEY,
        JSON.stringify(storedMap),
      );
    } catch {
      if (docPath) {
        memoryActivePathFallback.set(projectId, docPath);
      } else {
        memoryActivePathFallback.delete(projectId);
      }
    }
  } else if (docPath) {
    memoryActivePathFallback.set(projectId, docPath);
  } else {
    memoryActivePathFallback.delete(projectId);
  }
}

export interface ActiveWikiFilterChip {
  id: keyof WikiFilterState;
  label: string;
  valueLabel: string;
  resetPatch: Partial<WikiFilterState>;
}

const CHIP_CATEGORY_LABELS: Readonly<Record<KnowledgeCategory, string>> = {
  design: "策划",
  tech: "技术",
  art: "美术",
  qa: "验收",
  general: "规范",
};

const CHIP_DOC_TYPE_LABELS: Readonly<Record<Exclude<WikiDocTypeFilter, "all">, string>> = {
  gdd: "策划案",
  decision: "核心决策",
  architecture: "架构规范",
  design_system: "设计系统",
  baseline: "长期基线",
  reference: "核心参考",
};

const CHIP_STATUS_LABELS: Readonly<Record<Exclude<WikiStatusFilter, "all">, string>> = {
  active: "仅现行",
  canonical: "仅现行基线",
  draft: "草案",
  superseded: "已替代",
  archived: "已归档",
  historical: "全部历史",
};

const CHIP_SOURCE_LABELS: Readonly<Record<KnowledgeSourceGroup, string>> = {
  ledger: "核心账本",
  docs: "项目文档",
  superpowers: "历史规划",
  root: "根目录",
};

const CHIP_KIND_LABELS: Readonly<Record<KnowledgeFileKind, string>> = {
  markdown: "Markdown",
  json: "JSON",
  text: "纯文本",
  image: "图片资产",
  video: "视频资产",
  audio: "音频资产",
};

const CHIP_SORT_LABELS: Readonly<Record<Exclude<KnowledgeSortBy, "recommended">, string>> = {
  updated_desc: "最近更新",
  updated_asc: "最早更新",
  title_asc: "标题 A-Z",
  path_asc: "路径 A-Z",
};

/** 生成当前激活筛选条件的语义 Chip 列表，供 Wiki 顶部筛选摘要栏单独移除 */
export function buildActiveWikiFilterChips(
  filters: WikiFilterState,
): ActiveWikiFilterChip[] {
  const chips: ActiveWikiFilterChip[] = [];
  if (filters.category !== "all") {
    chips.push({
      id: "category",
      label: "分类",
      valueLabel: CHIP_CATEGORY_LABELS[filters.category],
      resetPatch: { category: "all" },
    });
  }
  const docTypeFilter = filters.docType ?? "all";
  if (docTypeFilter !== "all") {
    chips.push({
      id: "docType",
      label: "文档型",
      valueLabel: CHIP_DOC_TYPE_LABELS[docTypeFilter],
      resetPatch: { docType: "all" },
    });
  }
  if (filters.status !== "all") {
    chips.push({
      id: "status",
      label: "状态",
      valueLabel: CHIP_STATUS_LABELS[filters.status],
      resetPatch: { status: "all" },
    });
  }
  if (filters.source !== "all") {
    chips.push({
      id: "source",
      label: "来源",
      valueLabel: CHIP_SOURCE_LABELS[filters.source],
      resetPatch: { source: "all" },
    });
  }
  if (filters.kind !== "all") {
    chips.push({
      id: "kind",
      label: "类型",
      valueLabel: CHIP_KIND_LABELS[filters.kind],
      resetPatch: { kind: "all" },
    });
  }
  if (filters.sortBy !== "recommended") {
    chips.push({
      id: "sortBy",
      label: "排序",
      valueLabel: CHIP_SORT_LABELS[filters.sortBy],
      resetPatch: { sortBy: "recommended" },
    });
  }
  if (filters.query.trim().length > 0) {
    chips.push({
      id: "query",
      label: "搜索",
      valueLabel: filters.query.trim(),
      resetPatch: { query: "" },
    });
  }
  return chips;
}

const LIFECYCLE_RANK: Readonly<Record<KnowledgeDocStatus, number>> = {
  canonical: 0,
  draft: 1,
  superseded: 2,
  archived: 3,
};

const CATEGORY_RANK: Readonly<Record<KnowledgeCategory, number>> = {
  design: 0,
  tech: 1,
  art: 2,
  qa: 3,
  general: 4,
};

function normalizePath(rawPath: string): string {
  return rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
}

/** 推断文档目录来源分组（兼容未携带 sourceGroup 的历史响应） */
export function resolveWikiSourceGroup(
  item: Pick<ProjectKnowledgeItem, "path" | "sourceGroup" | "isLedger">,
): KnowledgeSourceGroup {
  if (item.sourceGroup) {
    return item.sourceGroup;
  }
  const normalized = normalizePath(item.path);
  if (item.isLedger || /^docs\/_ledger\//i.test(normalized)) {
    return "ledger";
  }
  if (/^docs\/superpowers\//i.test(normalized)) {
    return "superpowers";
  }
  if (!normalized.includes("/")) {
    return "root";
  }
  return "docs";
}

/** 解析文档生命周期状态：严禁 docs/superpowers/* 或 docs/archive/* 被误标为现行 canonical */
export function resolveWikiDocStatus(
  item: Pick<ProjectKnowledgeItem, "path" | "docStatus" | "sourceGroup" | "isLedger">,
): KnowledgeDocStatus {
  const normalized = normalizePath(item.path);
  if (/^docs\/archive\//i.test(normalized)) {
    return "archived";
  }
  if (item.isLedger || /^docs\/_ledger\//i.test(normalized)) {
    return "canonical";
  }
  if (resolveWikiSourceGroup(item) === "superpowers") {
    return item.docStatus === "archived" ? "archived" : "superseded";
  }
  return item.docStatus ?? "canonical";
}

/** 判断是否为历史已替代或已归档文档 */
export function isHistoricalWikiDoc(
  item: Pick<ProjectKnowledgeItem, "path" | "docStatus" | "sourceGroup" | "isLedger">,
): boolean {
  const status = resolveWikiDocStatus(item);
  return status === "superseded" || status === "archived";
}

/** 推断文档核心类型（兼容未携带 docType 的历史响应） */
export function resolveWikiDocType(
  item: Pick<ProjectKnowledgeItem, "path" | "docType" | "category" | "isLedger">,
): Exclude<WikiDocTypeFilter, "all"> | "task_report" | "process_artifact" {
  if (item.docType) {
    return item.docType;
  }
  if (item.isLedger || /^docs\/_ledger\//i.test(normalizePath(item.path))) {
    return "baseline";
  }
  if (item.category === "design") return "gdd";
  if (item.category === "tech") return "architecture";
  if (item.category === "art") return "design_system";
  if (item.category === "qa") return "baseline";
  return "reference";
}

/** 按多维组合筛选与排序计算 Wiki 文档列表（默认推荐排序优先突出 canonical 文档） */
export function filterAndSortWikiItems(
  items: readonly ProjectKnowledgeItem[],
  filters: WikiFilterState,
): ProjectKnowledgeItem[] {
  const q = filters.query.trim().toLowerCase();

  const filtered = items.filter((item) => {
    const docStatus = resolveWikiDocStatus(item);
    const sourceGroup = resolveWikiSourceGroup(item);
    const docType = resolveWikiDocType(item);

    if (filters.category !== "all" && item.category !== filters.category) {
      return false;
    }

    if ((filters.docType ?? "all") !== "all" && docType !== filters.docType) {
      return false;
    }

    if (filters.status !== "all") {
      if (filters.status === "active") {
        if (docStatus === "superseded" || docStatus === "archived") {
          return false;
        }
      } else if (filters.status === "historical") {
        if (docStatus !== "superseded" && docStatus !== "archived") {
          return false;
        }
      } else if (docStatus !== filters.status) {
        return false;
      }
    }

    if (filters.kind !== "all" && item.kind !== filters.kind) {
      return false;
    }

    if (filters.source !== "all" && sourceGroup !== filters.source) {
      return false;
    }

    if (q) {
      const hay =
        `${item.title}\n${item.path}\n${item.excerpt}\n${item.producedByRole ?? ""}`.toLowerCase();
      if (!hay.includes(q)) {
        return false;
      }
    }

    return true;
  });

  return filtered.slice().sort((a, b) => {
    switch (filters.sortBy) {
      case "updated_desc":
        return b.updatedAt - a.updatedAt || a.path.localeCompare(b.path);
      case "updated_asc":
        return a.updatedAt - b.updatedAt || a.path.localeCompare(b.path);
      case "title_asc":
        return (
          a.title.localeCompare(b.title, "zh-CN") ||
          a.path.localeCompare(b.path)
        );
      case "path_asc":
        return a.path.localeCompare(b.path);
      case "recommended":
      default: {
        const isMedia = (k: KnowledgeFileKind) =>
          k === "image" || k === "video" || k === "audio";
        const mediaDiff = (isMedia(a.kind) ? 1 : 0) - (isMedia(b.kind) ? 1 : 0);
        if (mediaDiff !== 0) return mediaDiff;
        const statusDiff =
          LIFECYCLE_RANK[resolveWikiDocStatus(a)] -
          LIFECYCLE_RANK[resolveWikiDocStatus(b)];
        if (statusDiff !== 0) return statusDiff;
        const catDiff = CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category];
        if (catDiff !== 0) return catDiff;
        return b.updatedAt - a.updatedAt || a.path.localeCompare(b.path);
      }
    }
  });
}

/** 将文档拆分为「现行与草案」与「历史参考（已替代/归档）」两区，保证视觉强隔离 */
export function partitionWikiItems(
  items: readonly ProjectKnowledgeItem[],
): {
  active: ProjectKnowledgeItem[];
  historical: ProjectKnowledgeItem[];
} {
  const active: ProjectKnowledgeItem[] = [];
  const historical: ProjectKnowledgeItem[] = [];
  for (const item of items) {
    if (isHistoricalWikiDoc(item)) {
      historical.push(item);
    } else {
      active.push(item);
    }
  }
  return { active, historical };
}

/** 默认首选文档：优先选现行 canonical Markdown，绝不越过现行文档去默认选中 superseded */
export function pickPreferredWikiDoc(
  items: readonly ProjectKnowledgeItem[],
): ProjectKnowledgeItem | null {
  if (items.length === 0) return null;
  return (
    items.find(
      (i) => resolveWikiDocStatus(i) === "canonical" && i.kind === "markdown" && !i.isLedger,
    ) ??
    items.find(
      (i) => resolveWikiDocStatus(i) === "canonical" && i.kind === "markdown",
    ) ??
    items.find((i) => !isHistoricalWikiDoc(i) && i.kind === "markdown") ??
    items.find((i) => !isHistoricalWikiDoc(i)) ??
    items.find((i) => i.kind === "markdown") ??
    items[0] ??
    null
  );
}

/** 计算当前生效的非默认筛选条件数量 */
export function countActiveWikiFilters(filters: WikiFilterState): number {
  let count = 0;
  if (filters.category !== "all") count += 1;
  if ((filters.docType ?? "all") !== "all") count += 1;
  if (filters.status !== "all") count += 1;
  if (filters.kind !== "all") count += 1;
  if (filters.source !== "all") count += 1;
  if (filters.sortBy !== "recommended") count += 1;
  if (filters.query.trim().length > 0) count += 1;
  return count;
}

export function hasActiveWikiFilters(filters: WikiFilterState): boolean {
  return countActiveWikiFilters(filters) > 0;
}

/** 计算高阶抽屉内（文档型 / 状态细分 / 来源 / 类型）激活条件数量 */
export function countAdvancedWikiFilters(filters: WikiFilterState): number {
  let count = 0;
  if ((filters.docType ?? "all") !== "all") count += 1;
  if (filters.status !== "all" && filters.status !== "active") count += 1;
  if (filters.source !== "all") count += 1;
  if (filters.kind !== "all") count += 1;
  return count;
}

/** 剥离 Markdown 顶部 YAML Frontmatter 块用于纯净阅读展示，保留正文内的水平分割线 */
export function stripMarkdownFrontmatter(raw: string): string {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  if (!match) {
    return raw;
  }
  return raw.slice(match[0].length).replace(/^\s+/, "");
}

export function resolvePurifiedDocBucket(
  item: Pick<
    ProjectKnowledgeItem,
    "path" | "category" | "docType" | "docStatus" | "sourceGroup" | "isLedger"
  >,
): PurifiedDocBucket {
  const normalized = normalizePath(item.path);
  const baseName = normalized.split("/").pop()?.toLowerCase() ?? "";

  if (
    item.isLedger ||
    /^(?:\.gamestudio\/_?ledger|docs\/_ledger)\//i.test(normalized)
  ) {
    return "ledgers";
  }
  if (isHistoricalWikiDoc(item)) {
    return "historical";
  }
  if (
    baseName === "design.md" ||
    baseName === "ui-design-system.md" ||
    item.docType === "design_system" ||
    item.category === "art" ||
    /^docs\/art\//i.test(normalized)
  ) {
    return "art";
  }
  if (
    item.docType === "decision" ||
    item.docType === "baseline" ||
    item.category === "qa" ||
    /^docs\/qa\//i.test(normalized) ||
    baseName === "agents.md" ||
    baseName === "readme.md"
  ) {
    return "standards";
  }
  if (
    item.docType === "architecture" ||
    item.category === "tech" ||
    baseName === "architecture.md" ||
    /^docs\/tech\//i.test(normalized)
  ) {
    return "architecture";
  }
  if (
    item.docType === "gdd" ||
    item.category === "design" ||
    /^docs\/(?:design|product)\//i.test(normalized) ||
    baseName === "gdd.md" ||
    baseName === "game_design.md"
  ) {
    return "design";
  }
  return "standards";
}

export function isGeneralReferenceFallback(
  item: Pick<
    ProjectKnowledgeItem,
    "path" | "category" | "docType" | "docStatus" | "sourceGroup" | "isLedger"
  >,
): boolean {
  const normalized = normalizePath(item.path);
  const baseName = normalized.split("/").pop()?.toLowerCase() ?? "";
  return (
    resolvePurifiedDocBucket(item) === "standards" &&
    item.category === "general" &&
    (item.docType === "reference" || !item.docType) &&
    baseName !== "agents.md" &&
    baseName !== "readme.md"
  );
}

export function normalizeDocsBucketFilter(raw: unknown): DocsBucketFilter {
  if (typeof raw === "string" && VALID_DOCS_BUCKET_FILTERS.has(raw as DocsBucketFilter)) {
    return raw as DocsBucketFilter;
  }
  return "active";
}

export function readPersistedDocsBucketFilter(projectId: string): DocsBucketFilter {
  if (!projectId) {
    return "active";
  }
  if (typeof window !== "undefined") {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlProject = params.get("wiki_project");
      const rawBucket = params.get("wiki_bucket");
      if (rawBucket && (!urlProject || urlProject === projectId)) {
        return normalizeDocsBucketFilter(rawBucket);
      }
    } catch {
      // ignore invalid URL search params
    }
  }
  const storedMap = readStorageRecord<unknown>(WIKI_BUCKET_STORAGE_KEY);
  if (storedMap !== null) {
    return normalizeDocsBucketFilter(storedMap[projectId]);
  }
  return memoryBucketFallback.get(projectId) ?? "active";
}

export function writePersistedDocsBucketFilter(
  projectId: string,
  bucket: DocsBucketFilter,
): void {
  if (!projectId) {
    return;
  }
  const normalized = normalizeDocsBucketFilter(bucket);
  const storedMap = readStorageRecord<DocsBucketFilter>(WIKI_BUCKET_STORAGE_KEY);
  if (storedMap !== null) {
    if (normalized === "active") {
      delete storedMap[projectId];
    } else {
      storedMap[projectId] = normalized;
    }
    try {
      window.localStorage.setItem(
        WIKI_BUCKET_STORAGE_KEY,
        JSON.stringify(storedMap),
      );
    } catch {
      if (normalized === "active") {
        memoryBucketFallback.delete(projectId);
      } else {
        memoryBucketFallback.set(projectId, normalized);
      }
    }
  } else if (normalized === "active") {
    memoryBucketFallback.delete(projectId);
  } else {
    memoryBucketFallback.set(projectId, normalized);
  }
}

export function doesItemMatchDocsBucketFilter(
  item: Pick<
    ProjectKnowledgeItem,
    "path" | "category" | "docType" | "docStatus" | "sourceGroup" | "isLedger"
  >,
  bucketFilter: DocsBucketFilter,
): boolean {
  if (bucketFilter === "active" || bucketFilter === "all") {
    return true;
  }
  return resolvePurifiedDocBucket(item) === bucketFilter;
}

export function filterAndSortPurifiedDocs(
  items: readonly ProjectKnowledgeItem[],
  options: {
    bucketFilter: DocsBucketFilter;
    sortBy: DocsPurifiedSortKey;
    query: string;
    legacyFilters?: WikiFilterState;
  },
): ProjectKnowledgeItem[] {
  const effectiveFilters: WikiFilterState = {
    ...(options.legacyFilters ?? DEFAULT_WIKI_FILTERS),
    sortBy: options.sortBy,
    query: options.query,
  };
  return filterAndSortWikiItems(items, effectiveFilters).filter((item) =>
    doesItemMatchDocsBucketFilter(item, options.bucketFilter),
  );
}

/** 估算中英文混合文档阅读时长（分钟） */
export function estimateReadingMinutes(raw: string): number {
  const cleaned = stripMarkdownFrontmatter(raw)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return 1;
  const cjkChars = (cleaned.match(/[\u4e00-\u9fa5]/g) ?? []).length;
  const latinWords = cleaned
    .replace(/[\u4e00-\u9fa5]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  const minutes = Math.ceil((cjkChars / 420) + (latinWords / 220));
  return Math.max(1, minutes);
}
