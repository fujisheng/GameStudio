import { useMemo, useState } from "react";
import { useOptionalStudio } from "../../../../lib/store";
import { StudioIcon, type StudioIconName } from "../../../icons";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import { StatusDot } from "../../../ui/StatusDot";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { PreviewCol2PanelProps } from "./types";

const PREVIEW_SOURCES: ReadonlyArray<{
  id: string;
  label: string;
  meta: string;
  icon: StudioIconName;
}> = [
  { id: "web", label: "Web 构建预览", meta: "实时沙箱", icon: "globe" },
  { id: "unity", label: "Unity Live 预览", meta: "Editor Bridge", icon: "gamepad" },
  { id: "custom", label: "自定义预览源", meta: "插件宿主", icon: "blocks" },
];

const VIEWPORT_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  meta: string;
  icon: StudioIconName;
}> = [
  { id: "desktop-16-9", label: "桌面 16:9", meta: "1280×720", icon: "maximize" },
  { id: "mobile-9-16", label: "移动 9:16", meta: "390×844", icon: "smartphone" },
  { id: "tablet-landscape", label: "平板横屏", meta: "1024×768", icon: "rotate-cw" },
  { id: "responsive", label: "自适应画布", meta: "铺满舞台", icon: "fit-screen" },
];

/**
 * Wave 2 T4 slot: Game Preview Col 2 panel (engine sources + viewport presets + companion trigger).
 */
export function PreviewCol2Panel({
  projectId,
  project,
  onCollapse,
}: PreviewCol2PanelProps) {
  const studio = useOptionalStudio();
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | "web" | "unity">("all");
  const [selectedSource, setSelectedSource] = useState<string>(
    project?.engineType === "unity" ? "unity" : "web",
  );
  const [selectedViewport, setSelectedViewport] = useState<string>("responsive");

  const q = query.trim().toLowerCase();
  const visibleSources = useMemo(
    () =>
      PREVIEW_SOURCES.filter((src) => {
        if (sourceFilter !== "all" && src.id !== sourceFilter) return false;
        if (!q) return true;
        return `${src.label} ${src.meta}`.toLowerCase().includes(q);
      }),
    [q, sourceFilter],
  );
  const visiblePresets = useMemo(
    () =>
      VIEWPORT_PRESETS.filter(
        (preset) => !q || `${preset.label} ${preset.meta}`.toLowerCase().includes(q),
      ),
    [q],
  );

  return (
    <ContextualMasterListShell
      testId="col2-preview-panel"
      title="游戏预览"
      onCollapse={onCollapse}
      searchPlaceholder="搜索构建、设备或截图..."
      searchValue={query}
      onSearchChange={setQuery}
      headerActions={[
        {
          id: "reload-preview",
          icon: "refresh",
          label: "重载预览",
          testId: "col2-preview-refresh",
          onClick: () => {
            if (projectId) studio?.bumpProjectDispatchVersion(projectId);
          },
        },
        {
          id: "open-companion",
          icon: "panel-right-open",
          label: "在右侧栏伴随预览",
          testId: "col2-preview-dock-right",
          onClick: () => {
            if (!projectId) return;
            studio?.openRightDockPane?.({
              kind: "game_preview",
              title: project ? `预览 · ${project.name}` : "游戏预览",
              payload: { projectId, mode: null },
            });
          },
        },
      ]}
      filterSlot={
        <FilterTrigger
          label={
            sourceFilter === "all"
              ? "全部源"
              : sourceFilter === "unity"
                ? "Unity"
                : "Web"
          }
          testId="col2-preview-filter-toggle"
          onClick={() =>
            setSourceFilter((prev) =>
              prev === "all" ? "unity" : prev === "unity" ? "web" : "all",
            )
          }
        />
      }
      sortSlot={
        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--faint-foreground)]">
          最新构建
          <StudioIcon name="arrow-down" size="xs" />
        </span>
      }
    >
      <MasterListGroup label="实时预览源" testId="col2-preview-group-sources">
        {visibleSources.map((src) => (
          <MasterListRow
            key={src.id}
            testId={`col2-preview-source-${src.id}`}
            active={selectedSource === src.id}
            leading={
              <StudioIcon name={src.icon} size="sm" className="text-[var(--muted-foreground)]" />
            }
            title={src.label}
            meta={src.meta}
            trailing={
              selectedSource === src.id ? (
                <StatusDot tone="success" size={6} />
              ) : null
            }
            onClick={() => {
              setSelectedSource(src.id);
              if (projectId) {
                studio?.openProjectView(projectId, "preview", {
                  navigationMode: "peer",
                });
              }
            }}
          />
        ))}
      </MasterListGroup>

      <MasterListGroup label="视口预设" testId="col2-preview-group-viewports">
        {visiblePresets.map((preset) => (
          <MasterListRow
            key={preset.id}
            testId={`col2-preview-viewport-${preset.id}`}
            active={selectedViewport === preset.id}
            leading={
              <StudioIcon name={preset.icon} size="sm" className="text-[var(--muted-foreground)]" />
            }
            title={preset.label}
            meta={preset.meta}
            onClick={() => setSelectedViewport(preset.id)}
          />
        ))}
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}
