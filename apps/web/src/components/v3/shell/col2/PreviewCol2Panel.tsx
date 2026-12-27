import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../../lib/api";
import {
  getWorkerStatusLabel,
  getWorkerStatusTone,
  sortJobsNewestFirst,
} from "../../../../lib/inspector-ordering";
import {
  createViewportForProfile,
} from "../../../../lib/plugins/builtin/unity-live-viewport";
import { resolveApiUrl, resolveMediaUrl } from "../../../../lib/runtime";
import { useOptionalStudio } from "../../../../lib/store";
import {
  publishPreviewCol2StageSnapshot,
  setPreviewCol2Source,
  setPreviewCol2Viewport,
  triggerPreviewCol2Reload,
  triggerPreviewCol2Screenshot,
  usePreviewCol2ProjectState,
  type PreviewArtifactShot,
  type PreviewBuildReportItem,
  type PreviewSourceId,
} from "../../../../lib/v3/preview-col2-store";
import { StudioIcon, type StudioIconName } from "../../../icons";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import { Menu } from "../../../ui/Menu";
import { StatusDot } from "../../../ui/StatusDot";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { PreviewCol2PanelProps } from "./types";

const PREVIEW_SOURCE_FILTER_OPTIONS: ReadonlyArray<{
  value: "all" | "web" | "unity" | "custom";
  label: string;
}> = [
  { value: "all", label: "全部源" },
  { value: "web", label: "Web" },
  { value: "unity", label: "Unity" },
  { value: "custom", label: "Custom" },
];

const PREVIEW_SOURCES: ReadonlyArray<{
  id: PreviewSourceId;
  label: string;
  meta: string;
  icon: StudioIconName;
}> = [
  { id: "web", label: "Web 构建预览", meta: "HTML5 沙箱", icon: "globe" },
  {
    id: "unity",
    label: "Unity Live 预览",
    meta: "Editor Bridge / WebGL",
    icon: "gamepad",
  },
  { id: "custom", label: "自定义预览源", meta: "引擎插件宿主", icon: "blocks" },
];

type ViewportPresetId =
  | "desktop-16-9"
  | "mobile-9-16"
  | "ipad"
  | "responsive";

const VIEWPORT_PRESETS: ReadonlyArray<{
  id: ViewportPresetId;
  profileId: string;
  orientation?: "portrait" | "landscape";
  label: string;
  meta: string;
  icon: StudioIconName;
}> = [
  {
    id: "desktop-16-9",
    profileId: "desktop-16-9-fhd",
    orientation: "landscape",
    label: "桌面 16:9",
    meta: "1920×1080",
    icon: "maximize",
  },
  {
    id: "mobile-9-16",
    profileId: "phone-16-9-legacy",
    orientation: "portrait",
    label: "移动 9:16",
    meta: "1080×1920",
    icon: "smartphone",
  },
  {
    id: "ipad",
    profileId: "tablet-ipad-pro-13",
    orientation: "landscape",
    label: "iPad 横屏",
    meta: "2752×2064 · 4:3",
    icon: "layers",
  },
  {
    id: "responsive",
    profileId: "responsive",
    orientation: "landscape",
    label: "自适应画布",
    meta: "铺满舞台",
    icon: "fit-screen",
  },
];

function defaultSourceForEngine(engineType?: string): PreviewSourceId {
  if (engineType === "unity") return "unity";
  if (engineType === "web") return "web";
  return "custom";
}

function mapStatusTone(
  tone: string,
): "success" | "warning" | "danger" | "accent" | "neutral" {
  if (
    tone === "success" ||
    tone === "warning" ||
    tone === "danger" ||
    tone === "accent"
  ) {
    return tone;
  }
  return "neutral";
}

/**
 * Wave 2 T4: Game Preview Col 2 panel.
 * - Header: `游戏预览`, `[RotateCw][Camera][◧]`, `/` search.
 * - 3 clean groups: 实时预览源 (Web / Unity / Custom), 视口预设 (16:9 / 9:16 / iPad / 自适应), 验收截图与构建报告.
 * - Strict C1: clicking preview sources/presets updates Col 3 center stage ONLY, never opens RightDock preview.
 */
export function PreviewCol2Panel({
  projectId,
  project,
  onCollapse,
}: PreviewCol2PanelProps) {
  const studio = useOptionalStudio();
  const previewState = usePreviewCol2ProjectState(projectId);
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<
    "all" | "web" | "unity" | "custom"
  >("all");
  const [sourceFilterMenuOpen, setSourceFilterMenuOpen] = useState(false);
  const sourceFilterTriggerRef = useRef<HTMLButtonElement | null>(null);

  // Hydrate QA screenshots and build reports even if Col 3 hasn't published yet.
  useEffect(() => {
    if (!projectId || typeof api.getProjectDispatch !== "function") return;
    if (
      previewState.screenshots.length > 0 ||
      previewState.buildReports.length > 0
    ) {
      return;
    }
    let cancelled = false;
    void api
      .getProjectDispatch(projectId)
      .then((dispatchState) => {
        if (cancelled || !dispatchState) return;
        const sortedJobs = sortJobsNewestFirst(dispatchState.jobs ?? []);
        const shots: PreviewArtifactShot[] = [];
        const seen = new Set<string>();
        for (const shot of [...(dispatchState.screenshots ?? [])].reverse()) {
          const src = resolveApiUrl(shot.url);
          if (seen.has(src)) continue;
          seen.add(src);
          shots.push({
            id: `shot:${shot.name}`,
            src,
            title: shot.name,
            alt: shot.name,
            sourcePath: shot.name,
            sourceLabel: "QA 验收截图",
          });
        }
        for (const job of sortedJobs) {
          for (const deliv of job.deliverables ?? []) {
            if (deliv.kind !== "image" || !deliv.rawUrl) continue;
            const src = resolveMediaUrl(deliv.rawUrl);
            if (seen.has(src)) continue;
            seen.add(src);
            shots.push({
              id: `deliv:${job.id}:${deliv.path}`,
              src,
              title: deliv.name,
              alt: deliv.name,
              sourcePath: deliv.path,
              sourceLabel: `${job.roleLabel} 产出`,
            });
          }
        }
        const reports: PreviewBuildReportItem[] = sortedJobs
          .slice(0, 8)
          .map((job) => ({
            id: job.id,
            title: job.taskTitle,
            status: job.status,
            statusLabel: getWorkerStatusLabel(job.status),
            statusTone: mapStatusTone(getWorkerStatusTone(job.status)),
            updatedAt: job.finishedAt ?? job.updatedAt ?? job.startedAt ?? job.createdAt,
          }));
        if (shots.length > 0 || reports.length > 0) {
          publishPreviewCol2StageSnapshot(projectId, {
            screenshots: shots,
            buildReports: reports,
          });
        }
      })
      .catch(() => {
        // ignore optional hydration errors
      });
    return () => {
      cancelled = true;
    };
  }, [
    previewState.buildReports.length,
    previewState.screenshots.length,
    projectId,
  ]);

  const activeSource: PreviewSourceId =
    previewState.selectedSource ?? defaultSourceForEngine(project?.engineType);

  const q = query.trim().toLowerCase();
  const visibleSources = useMemo(
    () =>
      PREVIEW_SOURCES.filter((src) => {
        if (sourceFilter !== "all" && src.id !== sourceFilter) return false;
        if (!q) return true;
        return `${src.id} ${src.label} ${src.meta}`.toLowerCase().includes(q);
      }),
    [q, sourceFilter],
  );
  const visiblePresets = useMemo(
    () =>
      VIEWPORT_PRESETS.filter(
        (preset) =>
          !q || `${preset.label} ${preset.meta}`.toLowerCase().includes(q),
      ),
    [q],
  );
  const visibleShots = useMemo(
    () =>
      previewState.screenshots.filter(
        (shot) =>
          !q ||
          `${shot.title} ${shot.sourceLabel ?? ""}`.toLowerCase().includes(q),
      ),
    [previewState.screenshots, q],
  );
  const visibleReports = useMemo(
    () =>
      previewState.buildReports.filter(
        (rep) =>
          !q || `${rep.title} ${rep.statusLabel}`.toLowerCase().includes(q),
      ),
    [previewState.buildReports, q],
  );

  const isPresetActive = (preset: (typeof VIEWPORT_PRESETS)[number]) => {
    if (previewState.viewport.profileId !== preset.profileId) return false;
    if (preset.id === "ipad") {
      return previewState.viewport.orientation === "landscape";
    }
    return true;
  };

  return (
    <ContextualMasterListShell
      testId="col2-preview-panel"
      title="游戏预览"
      onCollapse={onCollapse}
      searchPlaceholder="搜索预览源、视口或截图报告..."
      searchValue={query}
      onSearchChange={setQuery}
      headerActions={[
        {
          id: "reload-preview",
          icon: "rotate-cw",
          label: "重载预览",
          testId: "col2-preview-refresh",
          onClick: () => {
            if (!projectId) return;
            triggerPreviewCol2Reload(projectId);
            studio?.bumpProjectDispatchVersion?.(projectId);
          },
        },
        {
          id: "capture-screenshot",
          icon: "camera",
          label: "截取当前画面",
          testId: "col2-preview-screenshot",
          onClick: () => {
            if (!projectId) return;
            triggerPreviewCol2Screenshot(projectId);
          },
        },
      ]}
      filterSlot={
        <>
          <FilterTrigger
            ref={sourceFilterTriggerRef}
            label={
              PREVIEW_SOURCE_FILTER_OPTIONS.find((opt) => opt.value === sourceFilter)
                ?.label ?? "全部源"
            }
            active={sourceFilter !== "all"}
            open={sourceFilterMenuOpen}
            testId="col2-preview-filter-toggle"
            onClear={
              sourceFilter !== "all" ? () => setSourceFilter("all") : undefined
            }
            onClick={() => setSourceFilterMenuOpen((v) => !v)}
          />
          <Menu
            open={sourceFilterMenuOpen}
            anchorRef={sourceFilterTriggerRef}
            ignoreOutsideRefs={[sourceFilterTriggerRef]}
            align="start"
            ariaLabel="筛选预览源"
            testId="col2-preview-filter-menu"
            onClose={() => setSourceFilterMenuOpen(false)}
            items={PREVIEW_SOURCE_FILTER_OPTIONS.map((opt) => ({
              id: opt.value,
              label: opt.label,
              checked: sourceFilter === opt.value,
              testId: `col2-preview-filter-option-${opt.value}`,
              onSelect: () => {
                setSourceFilter(opt.value);
                setSourceFilterMenuOpen(false);
              },
            }))}
          />
        </>
      }
      sortSlot={
        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--faint-foreground)]">
          最新构建
          <StudioIcon name="arrow-down" size="xs" />
        </span>
      }
    >
      <MasterListGroup label="实时预览源" testId="col2-preview-group-sources">
        {visibleSources.map((src) => {
          const active = activeSource === src.id;
          return (
            <MasterListRow
              key={src.id}
              testId={`col2-preview-source-${src.id}`}
              active={active}
              leading={
                <StudioIcon
                  name={src.icon}
                  size="sm"
                  className="text-[var(--muted-foreground)]"
                />
              }
              title={src.label}
              meta={src.meta}
              trailing={
                active ? (
                  <StatusDot
                    tone={
                      previewState.liveActive
                        ? "success"
                        : previewState.canPreview === false
                          ? "warning"
                          : "neutral"
                    }
                    size={6}
                  />
                ) : null
              }
              onClick={() => {
                if (!projectId) return;
                setPreviewCol2Source(projectId, src.id);
                // Strict C1: switch center preview stage only, never open RightDock preview
                studio?.openProjectView?.(projectId, "preview", {
                  navigationMode: "peer",
                });
              }}
            />
          );
        })}
      </MasterListGroup>

      <MasterListGroup label="视口预设" testId="col2-preview-group-viewports">
        {visiblePresets.map((preset) => {
          const presetSelected = isPresetActive(preset);
          return (
            <MasterListRow
              key={preset.id}
              testId={`col2-preview-viewport-${preset.id}`}
              active={false}
              className={
                presetSelected
                  ? "text-[var(--foreground)] font-medium"
                  : ""
              }
              leading={
                <StudioIcon
                  name={preset.icon}
                  size="sm"
                  className={
                    presetSelected
                      ? "text-[var(--foreground)]"
                      : "text-[var(--muted-foreground)]"
                  }
                />
              }
              title={preset.label}
              meta={preset.meta}
              trailing={
                presetSelected ? (
                  <StudioIcon
                    name="check"
                    size="xs"
                    className="text-[var(--foreground)]"
                  />
                ) : null
              }
              onClick={() => {
                if (!projectId) return;
                const base = createViewportForProfile(
                  preset.profileId,
                  Boolean(previewState.viewport.showSafeArea),
                );
                const nextViewport = preset.orientation
                  ? { ...base, orientation: preset.orientation }
                  : base;
                setPreviewCol2Viewport(projectId, nextViewport, "col2");
              }}
            />
          );
        })}
      </MasterListGroup>

      <MasterListGroup
        label="验收截图与构建报告"
        count={visibleShots.length + visibleReports.length}
        testId="col2-preview-group-artifacts"
      >
        {visibleShots.length === 0 && visibleReports.length === 0 ? (
          <div className="px-2.5 py-1.5 text-[12px] text-[var(--faint-foreground)]">
            暂无验收截图或构建报告
          </div>
        ) : (
          <>
            {visibleShots.map((shot, idx) => (
              <MasterListRow
                key={shot.id}
                testId={`col2-preview-shot-${idx}`}
                leading={
                  shot.src ? (
                    <img
                      src={shot.src}
                      alt={shot.alt}
                      className="h-[24px] w-[40px] rounded-[4px] object-cover bg-[var(--muted-fill)]"
                    />
                  ) : (
                    <StudioIcon
                      name="image"
                      size="sm"
                      className="text-[var(--muted-foreground)]"
                    />
                  )
                }
                title={shot.title}
                meta={shot.sourceLabel ?? "QA 验收截图"}
                onClick={() => {
                  studio?.openRightDockPane?.({
                    kind: "image_viewer",
                    title: shot.title,
                    payload: {
                      src: shot.src,
                      alt: shot.alt,
                      title: shot.title,
                      sourcePath: shot.sourcePath,
                      sourceLabel: shot.sourceLabel,
                      gallery: previewState.screenshots,
                    },
                  });
                }}
              />
            ))}
            {visibleReports.map((rep) => (
              <MasterListRow
                key={rep.id}
                testId={`col2-preview-report-${rep.id}`}
                leading={
                  <StudioIcon
                    name="clipboard-check"
                    size="sm"
                    className="text-[var(--muted-foreground)]"
                  />
                }
                title={rep.title}
                meta={rep.statusLabel}
                trailing={<StatusDot tone={rep.statusTone} size={6} />}
                onClick={() => {
                  if (!projectId) return;
                  studio?.openRightDockPane?.({
                    kind: "task_report",
                    title: rep.title,
                    payload: { projectId, taskId: rep.id },
                  });
                }}
              />
            ))}
          </>
        )}
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}
