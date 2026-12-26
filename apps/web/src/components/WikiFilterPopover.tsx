import {
  useCallback,
  useEffect,
  useLayoutEffect,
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
import { StudioIcon } from "./icons";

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

export function WikiFilterPopover({
  open,
  anchorRef,
  onClose,
  filters,
  onUpdateFilter,
  onToggleCanonicalOnly,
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
    const w = popEl ? Math.ceil(popEl.getBoundingClientRect().width) || 276 : 276;
    const h = popEl ? Math.ceil(popEl.getBoundingClientRect().height) || 480 : 480;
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
      const target = ev.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      close();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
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

  if (!open || typeof document === "undefined") {
    return null;
  }

  const canonicalOnly =
    filters.status === "active" || filters.status === "canonical";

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
      className="gs-v3-filter-popover gs-v3-wiki-filter-popover gs-ring-hairline-menu gs-squircle p-2 flex flex-col gap-1.5 gs-scroll-pane"
    >
      {/* 1. 领域分类（6 类） */}
      <div className="flex flex-col gap-0.5">
        <div className="text-[12px] font-medium leading-4 text-[var(--faint-foreground,var(--gs-text-subtle))]">
          领域分类（6 类）
        </div>
        <div className="grid grid-cols-3 gap-0.5">
          {CATEGORY_OPTIONS.map((opt) => {
            const active = filters.category === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                data-testid={`kb-filter-${opt.key}`}
                data-active={active ? "true" : "false"}
                onClick={() => onUpdateFilter("category", opt.key)}
                className="gs-v3-popover-option px-1.5 text-[12px]"
              >
                <span className="truncate">{opt.label}</span>
                <span className="text-[12px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                  {categoryCounts[opt.key] ?? 0}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="gs-hairline-t" />

      {/* 2. 文档类型（6 文档型 + 全部） */}
      <div className="flex flex-col gap-0.5">
        <div className="text-[12px] font-medium leading-4 text-[var(--faint-foreground,var(--gs-text-subtle))]">
          文档类型（6 文档型）
        </div>
        <div className="grid grid-cols-3 gap-0.5">
          {DOC_TYPE_FILTER_OPTIONS.map((opt) => {
            const active = (filters.docType ?? "all") === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                data-testid={`wiki-doctype-${opt.key}`}
                data-active={active ? "true" : "false"}
                onClick={() => onUpdateFilter("docType", opt.key)}
                className="gs-v3-popover-option px-1.5 text-[12px]"
              >
                <span className="truncate">{opt.label}</span>
                <span className="text-[12px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                  {docTypeCounts[opt.key] ?? 0}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="gs-hairline-t" />

      {/* 3. 生命周期 + 仅看现行开关 */}
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-medium leading-4 text-[var(--faint-foreground,var(--gs-text-subtle))]">
            生命周期
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={canonicalOnly}
            data-testid="kb-canonical-only-toggle"
            data-active={canonicalOnly ? "true" : "false"}
            onClick={onToggleCanonicalOnly}
            className="gs-v3-popover-option min-h-0 h-5 px-1.5 text-[12px] gap-1"
          >
            {canonicalOnly ? (
              <StudioIcon name="check-circle" size="xs" className="shrink-0" />
            ) : (
              <span
                aria-hidden="true"
                className="inline-block h-3 w-3 rounded-full border border-current opacity-65 shrink-0"
              />
            )}
            <span>仅看现行</span>
          </button>
        </div>
        <div className="grid grid-cols-3 gap-0.5">
          {STATUS_OPTIONS.map((opt) => {
            const active =
              filters.status === opt.key ||
              (opt.key === "canonical" && filters.status === "active");
            const count =
              opt.key === "all" ? undefined : statusOptionCounts?.[opt.key as KnowledgeDocStatus | "historical"];
            return (
              <button
                key={opt.key}
                type="button"
                data-testid={`wiki-status-${opt.key}`}
                data-active={active ? "true" : "false"}
                onClick={() => onUpdateFilter("status", opt.key)}
                className="gs-v3-popover-option px-1.5 text-[12px]"
              >
                <span className="truncate">{opt.label}</span>
                {typeof count === "number" && (
                  <span className="text-[12px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="gs-hairline-t" />

      {/* 4. 目录来源 */}
      <div className="flex flex-col gap-0.5">
        <div className="text-[12px] font-medium leading-4 text-[var(--faint-foreground,var(--gs-text-subtle))]">
          目录来源
        </div>
        <div className="grid grid-cols-3 gap-0.5">
          {SOURCE_OPTIONS.map((opt) => {
            const active = filters.source === opt.key;
            const count = opt.key === "all" ? undefined : sourceCounts?.[opt.key];
            return (
              <button
                key={opt.key}
                type="button"
                data-testid={`wiki-source-${opt.key}`}
                data-active={active ? "true" : "false"}
                onClick={() => onUpdateFilter("source", opt.key)}
                className="gs-v3-popover-option px-1.5 text-[12px]"
              >
                <span className="truncate">{opt.label}</span>
                {typeof count === "number" && (
                  <span className="text-[12px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="gs-hairline-t" />

      {/* 5. 文件格式 */}
      <div className="flex flex-col gap-0.5">
        <div className="text-[12px] font-medium leading-4 text-[var(--faint-foreground,var(--gs-text-subtle))]">
          文件格式
        </div>
        <div className="grid grid-cols-3 gap-0.5">
          {KIND_OPTIONS.map((opt) => {
            const active = filters.kind === opt.key;
            const count = opt.key === "all" ? undefined : kindCounts?.[opt.key];
            return (
              <button
                key={opt.key}
                type="button"
                data-testid={`wiki-kind-${opt.key}`}
                data-active={active ? "true" : "false"}
                onClick={() => onUpdateFilter("kind", opt.key)}
                className="gs-v3-popover-option px-1.5 text-[12px]"
              >
                <span className="truncate">{opt.label}</span>
                {typeof count === "number" && (
                  <span className="text-[12px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="gs-hairline-t" />

      {/* 6. 排序方式（5 种） */}
      <div className="flex flex-col gap-0.5">
        <div className="text-[12px] font-medium leading-4 text-[var(--faint-foreground,var(--gs-text-subtle))]">
          排序方式
        </div>
        <div className="grid grid-cols-2 gap-0.5">
          {SORT_OPTIONS.map((opt) => {
            const active = filters.sortBy === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                role="option"
                aria-selected={active}
                data-testid={`wiki-sort-${opt.key}`}
                data-active={active ? "true" : "false"}
                onClick={() => onUpdateFilter("sortBy", opt.key)}
                className={`gs-v3-popover-option w-full px-1.5 text-[12px] ${
                  opt.key === "recommended" ? "col-span-2" : ""
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {active && <StudioIcon name="check" size="xs" className="shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* 汇总与清空 */}
      <div className="gs-hairline-t pt-1.5 flex items-center justify-between gap-2 text-[12px]">
        <span className="tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
          命中 {filteredCount} / {totalCount} 篇
        </span>
        <button
          type="button"
          data-testid="wiki-popover-clear-filters"
          disabled={!filtersActive}
          onClick={onReset}
          className="border-0 bg-transparent px-1.5 py-0.5 rounded-md text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] disabled:opacity-40 disabled:cursor-not-allowed transition"
        >
          清空筛选
        </button>
      </div>
    </div>,
    document.body,
  );
}
