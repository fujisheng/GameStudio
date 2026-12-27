import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type {
  KnowledgeCategory,
  KnowledgeDocStatus,
  KnowledgeFileKind,
  KnowledgeSortBy,
  KnowledgeSourceGroup,
} from "../lib/api";
import { useBackOverlay } from "../lib/back-overlay-registry";
import type {
  WikiDocTypeFilter,
  WikiFilterState,
  WikiKindFilter,
  WikiSourceFilter,
  WikiStatusFilter,
} from "../lib/wiki-filters";
import { StudioSelect } from "./ui/StudioSelect";

export interface WikiFilterPopoverProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  filters: WikiFilterState;
  onUpdateFilter: <K extends keyof WikiFilterState>(
    key: K,
    value: WikiFilterState[K],
  ) => void;
  onToggleCanonicalOnly: () => void;
  onReset: () => void;
  categoryCounts: Record<KnowledgeCategory | "all", number>;
  docTypeCounts: Record<WikiDocTypeFilter, number>;
  statusOptionCounts: Record<WikiStatusFilter, number> | null;
  sourceCounts?: Record<KnowledgeSourceGroup, number>;
  kindCounts?: Partial<Record<KnowledgeFileKind, number>>;
  filteredCount: number;
  totalCount: number;
  filtersActive: boolean;
}

const CATEGORY_OPTIONS: ReadonlyArray<{
  key: KnowledgeCategory | "all";
  label: string;
}> = [
  { key: "all", label: "全部" },
  { key: "design", label: "策划" },
  { key: "tech", label: "技术" },
  { key: "art", label: "美术" },
  { key: "qa", label: "验收" },
  { key: "general", label: "规范" },
];

const DOC_TYPE_FILTER_OPTIONS: ReadonlyArray<{
  key: WikiDocTypeFilter;
  label: string;
}> = [
  { key: "all", label: "全部" },
  { key: "gdd", label: "策划案" },
  { key: "decision", label: "核心决策" },
  { key: "architecture", label: "架构规范" },
  { key: "design_system", label: "设计系统" },
  { key: "baseline", label: "长期基线" },
  { key: "reference", label: "核心参考" },
];

const STATUS_OPTIONS: ReadonlyArray<{
  key: WikiStatusFilter;
  label: string;
}> = [
  { key: "all", label: "全部" },
  { key: "canonical", label: "仅现行" },
  { key: "draft", label: "草案" },
  { key: "superseded", label: "已替代" },
  { key: "archived", label: "已归档" },
  { key: "historical", label: "全部历史" },
];

const SOURCE_OPTIONS: ReadonlyArray<{
  key: WikiSourceFilter;
  label: string;
}> = [
  { key: "all", label: "全部来源" },
  { key: "ledger", label: "核心账本" },
  { key: "docs", label: "项目文档" },
  { key: "superpowers", label: "历史规划" },
  { key: "root", label: "根目录" },
];

const KIND_OPTIONS: ReadonlyArray<{
  key: WikiKindFilter;
  label: string;
}> = [
  { key: "all", label: "全部格式" },
  { key: "markdown", label: "Markdown" },
  { key: "json", label: "JSON" },
  { key: "text", label: "纯文本" },
  { key: "image", label: "图片资产" },
  { key: "video", label: "视频资产" },
  { key: "audio", label: "音频资产" },
];

const SORT_OPTIONS: ReadonlyArray<{
  key: KnowledgeSortBy;
  label: string;
}> = [
  { key: "recommended", label: "推荐（现行优先）" },
  { key: "updated_desc", label: "最近更新" },
  { key: "updated_asc", label: "最早更新" },
  { key: "title_asc", label: "标题 A-Z" },
  { key: "path_asc", label: "路径 A-Z" },
];

const VIEWPORT_MARGIN = 8;

function formatOptionLabel(label: string, count: number | undefined): string {
  return typeof count === "number" ? `${label} (${count})` : label;
}

/**
 * @deprecated v8 Track W3: primary Docs Col 2 and mobile Wiki now use the single
 * purified semantic bucket dropdown (`DOCS_BUCKET_FILTER_OPTIONS`). Kept for
 * compatibility callers with compact labeled `StudioSelect` rows (no duplicate
 * `仅看现行` switch or 37-button wall).
 */
export function WikiFilterPopover({
  open,
  anchorRef,
  onClose,
  filters,
  onUpdateFilter,
  onToggleCanonicalOnly: _onToggleCanonicalOnly,
  onReset,
  categoryCounts,
  docTypeCounts,
  statusOptionCounts,
  sourceCounts,
  kindCounts,
  filteredCount,
  totalCount,
  filtersActive,
}: WikiFilterPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const close = useCallback(() => onCloseRef.current(), []);

  useBackOverlay(open, close, "wiki-filter-popover");

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const popEl = popoverRef.current;
    const w = popEl ? Math.ceil(popEl.getBoundingClientRect().width) || 296 : 296;
    const h = popEl ? Math.ceil(popEl.getBoundingClientRect().height) || 320 : 320;
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    let left = rect.left;
    let top = rect.bottom + 6;
    if (left + w > vw - VIEWPORT_MARGIN) {
      left = vw - w - VIEWPORT_MARGIN;
    }
    if (left < VIEWPORT_MARGIN) left = VIEWPORT_MARGIN;
    if (top + h > vh - VIEWPORT_MARGIN && rect.top - 6 - h >= VIEWPORT_MARGIN) {
      top = rect.top - 6 - h;
    }
    top = Math.max(
      VIEWPORT_MARGIN,
      Math.min(top, vh - Math.min(h, vh - VIEWPORT_MARGIN * 2) - VIEWPORT_MARGIN),
    );
    setCoords((prev) => (prev.top === top && prev.left === left ? prev : { top, left }));
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Element | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      // Ignore clicks inside portaled StudioSelect dropdown listboxes
      if (target.closest?.('[role="listbox"]')) return;
      close();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && !ev.defaultPrevented) {
        ev.preventDefault();
        ev.stopPropagation();
        close();
      }
    };
    const onResize = () => updatePosition();
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
    };
  }, [anchorRef, close, open, updatePosition]);

  const categorySelectOptions = useMemo(
    () =>
      CATEGORY_OPTIONS.map((opt) => ({
        value: opt.key,
        label: formatOptionLabel(opt.label, categoryCounts[opt.key]),
      })),
    [categoryCounts],
  );

  const docTypeSelectOptions = useMemo(
    () =>
      DOC_TYPE_FILTER_OPTIONS.map((opt) => ({
        value: opt.key,
        label: formatOptionLabel(opt.label, docTypeCounts[opt.key]),
      })),
    [docTypeCounts],
  );

  const statusSelectOptions = useMemo(
    () =>
      STATUS_OPTIONS.map((opt) => ({
        value: opt.key,
        label: formatOptionLabel(
          opt.label,
          opt.key === "all"
            ? undefined
            : statusOptionCounts?.[opt.key as KnowledgeDocStatus | "historical"],
        ),
      })),
    [statusOptionCounts],
  );

  const sourceSelectOptions = useMemo(
    () =>
      SOURCE_OPTIONS.map((opt) => ({
        value: opt.key,
        label: formatOptionLabel(
          opt.label,
          opt.key === "all" ? undefined : sourceCounts?.[opt.key],
        ),
      })),
    [sourceCounts],
  );

  const kindSelectOptions = useMemo(
    () =>
      KIND_OPTIONS.map((opt) => ({
        value: opt.key,
        label: formatOptionLabel(
          opt.label,
          opt.key === "all" ? undefined : kindCounts?.[opt.key],
        ),
      })),
    [kindCounts],
  );

  const sortSelectOptions = useMemo(
    () =>
      SORT_OPTIONS.map((opt) => ({
        value: opt.key,
        label: opt.label,
      })),
    [],
  );

  if (!open || typeof document === "undefined") {
    return null;
  }

  const statusValue: WikiStatusFilter =
    filters.status === "active" ? "canonical" : filters.status;

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="筛选与排序 Wiki 文档"
      data-testid="wiki-filter-popover"
      style={{
        position: "fixed",
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        zIndex: 85,
      }}
      className="gs-v3-filter-popover gs-v3-wiki-filter-popover gs-ring-hairline-menu gs-squircle p-3 flex flex-col gap-2.5 gs-scroll-pane"
    >
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-2">
          <span className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            领域分类
          </span>
          <div className="min-w-0">
            <StudioSelect
              testId="wiki-filter-category-select"
              ariaLabel="领域分类"
              value={filters.category}
              onChange={(next) =>
                onUpdateFilter("category", next as KnowledgeCategory | "all")
              }
              options={categorySelectOptions}
              size="sm"
              className="w-full"
            />
          </div>
        </div>

        <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-2">
          <span className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            文档类型
          </span>
          <div className="min-w-0">
            <StudioSelect
              testId="wiki-filter-doctype-select"
              ariaLabel="文档类型"
              value={filters.docType ?? "all"}
              onChange={(next) =>
                onUpdateFilter("docType", next as WikiDocTypeFilter)
              }
              options={docTypeSelectOptions}
              size="sm"
              className="w-full"
            />
          </div>
        </div>

        <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-2">
          <span className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            生命周期
          </span>
          <div className="min-w-0">
            <StudioSelect
              testId="wiki-filter-status-select"
              ariaLabel="生命周期"
              value={statusValue}
              onChange={(next) =>
                onUpdateFilter("status", next as WikiStatusFilter)
              }
              options={statusSelectOptions}
              size="sm"
              className="w-full"
            />
          </div>
        </div>

        <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-2">
          <span className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            目录来源
          </span>
          <div className="min-w-0">
            <StudioSelect
              testId="wiki-filter-source-select"
              ariaLabel="目录来源"
              value={filters.source}
              onChange={(next) =>
                onUpdateFilter("source", next as WikiSourceFilter)
              }
              options={sourceSelectOptions}
              size="sm"
              className="w-full"
            />
          </div>
        </div>

        <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-2">
          <span className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            文件格式
          </span>
          <div className="min-w-0">
            <StudioSelect
              testId="wiki-filter-kind-select"
              ariaLabel="文件格式"
              value={filters.kind}
              onChange={(next) =>
                onUpdateFilter("kind", next as WikiKindFilter)
              }
              options={kindSelectOptions}
              size="sm"
              className="w-full"
            />
          </div>
        </div>

        <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-2">
          <span className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            排序方式
          </span>
          <div className="min-w-0">
            <StudioSelect
              testId="wiki-filter-sort-select"
              ariaLabel="排序方式"
              value={filters.sortBy}
              onChange={(next) =>
                onUpdateFilter("sortBy", next as KnowledgeSortBy)
              }
              options={sortSelectOptions}
              size="sm"
              className="w-full"
            />
          </div>
        </div>
      </div>

      {/* 汇总与清空 */}
      <div className="gs-hairline-t pt-2 flex items-center justify-between gap-2 text-[11px]">
        <span className="tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
          命中 {filteredCount} / {totalCount} 篇
        </span>
        <button
          type="button"
          data-testid="wiki-popover-clear-filters"
          disabled={!filtersActive}
          onClick={onReset}
          className="border-0 bg-transparent px-1.5 py-0.5 rounded-md text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] disabled:opacity-40 disabled:cursor-not-allowed transition"
        >
          清空筛选
        </button>
      </div>
    </div>,
    document.body,
  );
}
