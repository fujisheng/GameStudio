import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type Ref } from "react";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  type ProjectEngineType,
  type StudioPluginKind,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import { isCapacitorRuntime, isElectronRuntime } from "../lib/runtime";
import { PluginErrorBoundary } from "../lib/markdown-plugins";
import {
  defaultStudioToolPluginRegistry,
  useStudioToolPlugins,
} from "../lib/plugins";
import {
  SETTINGS_AUTOSAVE_DEBOUNCE_MS,
  SETTINGS_AUTOSAVE_SAVED_CLEAR_MS,
  type AutoSaveState,
} from "../lib/settings-autosave";
import { StudioIcon, type StudioIconName } from "./icons";
import { api } from "../lib/api";
import { SettingsSection, SettingsSwitch } from "./settings/SettingsControls";
import { StudioSelect } from "./ui/StudioSelect";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { IconActionButton } from "./ui/IconActionButton";
import { StatusDot, type StatusDotTone } from "./ui/StatusDot";
import { InlineMenu } from "./v3/pages/PageHeader";

const KIND_LABELS: Record<StudioPluginKind, string> = {
  tool: "工具",
  game_preview: "游戏预览",
  markdown_renderer: "内容渲染",
  engine_adapter: "引擎适配",
};

const ENGINE_OPTIONS: ReadonlyArray<{
  value: ProjectEngineType;
  label: string;
}> = [
  { value: "unity", label: "Unity" },
  { value: "godot", label: "Godot" },
  { value: "unreal", label: "Unreal" },
  { value: "web", label: "Web / HTML5" },
  { value: "custom", label: "Custom 自定义" },
];

function resolvePluginIconName(rawIcon: string): StudioIconName {
  switch (rawIcon) {
    case "gamepad":
    case "globe":
    case "code":
    case "wrench":
    case "network":
    case "video":
    case "info":
    case "quote":
    case "sparkles":
    case "paperclip":
    case "file-code":
    case "image":
    case "audio":
    case "book-open":
    case "link":
    case "terminal":
      return rawIcon;
    default:
      return "blocks";
  }
}

function getStatusMeta(record: StudioPluginRecord): {
  label: string;
  tone: StatusDotTone;
} {
  if (!record.installed) {
    return { label: "未安装", tone: "neutral" };
  }
  if (record.enabled) {
    return { label: "已启用", tone: "success" };
  }
  return { label: "已禁用", tone: "warning" };
}

export interface PluginStoreSectionProps {
  sectionRef?: Ref<HTMLElement>;
  highlighted?: boolean;
  plugins: ReadonlyArray<StudioPluginRecord>;
  canManage: boolean;
  onPluginsChange: (next: StudioPluginRecord[]) => void;
  onRefreshPlugins?: () => Promise<void>;
}

export function PluginStoreSection({
  sectionRef,
  highlighted = false,
  plugins,
  canManage,
  onPluginsChange,
  onRefreshPlugins,
}: PluginStoreSectionProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | StudioPluginKind>("all");
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);
  const [expandedConfigId, setExpandedConfigId] = useState<string | null>(null);
  const [configDrafts, setConfigDrafts] = useState<
    Record<string, Record<string, unknown>>
  >({});
  const configDraftsRef = useRef<Record<string, Record<string, unknown>>>({});
  const configTimersRef = useRef<Record<string, number>>({});
  const configSavedTimersRef = useRef<Record<string, number>>({});
  const configSeqRef = useRef<Record<string, number>>({});
  const configFailedRef = useRef<Record<string, Record<string, unknown>>>({});
  const configPendingRef = useRef<Record<string, boolean>>({});
  const [configSaveStates, setConfigSaveStates] = useState<
    Record<string, AutoSaveState>
  >({});
  const mountedRef = useRef(true);
  const pluginsRef = useRef(plugins);
  pluginsRef.current = plugins;
  useStudioToolPlugins(defaultStudioToolPluginRegistry);
  const [storeNotice, setStoreNotice] = useState<string | null>(null);
  const [storeError, setStoreError] = useState<string | null>(null);

  // 注册新游戏插件表单状态
  const [regId, setRegId] = useState("");
  const [regName, setRegName] = useState("");
  const [regDesc, setRegDesc] = useState("");
  const [regEngine, setRegEngine] = useState<ProjectEngineType>("godot");
  const [regSubdirs, setRegSubdirs] = useState("dist, build, export/web");
  const [regTags, setRegTags] = useState("HTML5, 预览");
  const [registering, setRegistering] = useState(false);

  useEffect(() => {
    setConfigDrafts((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const rec of plugins) {
        const id = rec.manifest.id;
        if (configPendingRef.current[id] || configFailedRef.current[id]) {
          continue;
        }
        if (!next[id]) {
          const initial: Record<string, unknown> = { ...rec.config };
          for (const field of rec.manifest.settingsSchema) {
            if (initial[field.key] === undefined && field.defaultValue !== undefined) {
              initial[field.key] = field.defaultValue;
            }
          }
          next[id] = initial;
          configDraftsRef.current[id] = initial;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [plugins]);

  const filteredPlugins = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return plugins
      .filter((rec) => {
        if (kindFilter !== "all" && rec.manifest.kind !== kindFilter) {
          return false;
        }
        if (!q) return true;
        const hay = [
          rec.manifest.id,
          rec.manifest.name,
          rec.manifest.description,
          KIND_LABELS[rec.manifest.kind],
          ...rec.manifest.tags,
          ...rec.manifest.engineTypes,
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => b.manifest.priority - a.manifest.priority);
  }, [plugins, kindFilter, searchQuery]);

  const kindOptions = useMemo(() => {
    const base: Array<{ value: "all" | StudioPluginKind; label: string }> = [
      { value: "all", label: "全部" },
      { value: "tool", label: "工具" },
      { value: "game_preview", label: "游戏预览" },
      { value: "markdown_renderer", label: "内容渲染" },
    ];
    if (plugins.some((p) => p.manifest.kind === "engine_adapter")) {
      base.push({ value: "engine_adapter", label: "引擎适配" });
    }
    return base;
  }, [plugins]);

  const replaceRecord = useCallback(
    (updated: StudioPluginRecord) => {
      const cur = pluginsRef.current;
      const exists = cur.some((p) => p.manifest.id === updated.manifest.id);
      const next = exists
        ? cur.map((p) =>
            p.manifest.id === updated.manifest.id ? updated : p,
          )
        : [...cur, updated];
      onPluginsChange(next);
    },
    [onPluginsChange],
  );

  const commitPluginConfig = useCallback(
    async (pluginId: string, configSnapshot: Record<string, unknown>) => {
      if (!canManage) return;
      const seq = (configSeqRef.current[pluginId] ?? 0) + 1;
      configSeqRef.current[pluginId] = seq;
      configPendingRef.current[pluginId] = false;
      if (configSavedTimersRef.current[pluginId] !== undefined) {
        window.clearTimeout(configSavedTimersRef.current[pluginId]);
        delete configSavedTimersRef.current[pluginId];
      }
      if (mountedRef.current) {
        setConfigSaveStates((prev) => ({
          ...prev,
          [pluginId]: { status: "saving", error: null },
        }));
      }
      try {
        const res = await api.updateStudioPlugin(pluginId, {
          config: configSnapshot,
        });
        if (res?.plugin) {
          replaceRecord(res.plugin);
        }
        if (configSeqRef.current[pluginId] === seq) {
          delete configFailedRef.current[pluginId];
          if (mountedRef.current) {
            setConfigSaveStates((prev) => ({
              ...prev,
              [pluginId]: { status: "saved", error: null },
            }));
            configSavedTimersRef.current[pluginId] = window.setTimeout(() => {
              if (mountedRef.current && configSeqRef.current[pluginId] === seq) {
                setConfigSaveStates((prev) => ({
                  ...prev,
                  [pluginId]: { status: "idle", error: null },
                }));
              }
            }, SETTINGS_AUTOSAVE_SAVED_CLEAR_MS);
          }
        }
      } catch (err) {
        if (configSeqRef.current[pluginId] === seq) {
          configFailedRef.current[pluginId] = configSnapshot;
          const msg = err instanceof Error ? err.message : "保存插件配置失败";
          if (mountedRef.current) {
            setConfigSaveStates((prev) => ({
              ...prev,
              [pluginId]: { status: "error", error: msg },
            }));
          }
        }
      }
    },
    [canManage, replaceRecord],
  );

  const updatePluginDraftField = useCallback(
    (
      pluginId: string,
      key: string,
      val: unknown,
      mode: "immediate" | "debounced",
    ) => {
      if (!canManage) return;
      const base = configDraftsRef.current[pluginId] ?? configDrafts[pluginId] ?? {};
      const nextDraft = { ...base, [key]: val };
      configDraftsRef.current[pluginId] = nextDraft;
      setConfigDrafts((prev) => ({ ...prev, [pluginId]: nextDraft }));

      if (configTimersRef.current[pluginId] !== undefined) {
        window.clearTimeout(configTimersRef.current[pluginId]);
        delete configTimersRef.current[pluginId];
      }

      if (mode === "immediate") {
        void commitPluginConfig(pluginId, nextDraft);
      } else {
        configPendingRef.current[pluginId] = true;
        configTimersRef.current[pluginId] = window.setTimeout(() => {
          delete configTimersRef.current[pluginId];
          void commitPluginConfig(pluginId, configDraftsRef.current[pluginId] ?? nextDraft);
        }, SETTINGS_AUTOSAVE_DEBOUNCE_MS);
      }
    },
    [canManage, commitPluginConfig, configDrafts],
  );

  const flushPluginConfig = useCallback(
    (pluginId: string) => {
      if (configTimersRef.current[pluginId] !== undefined) {
        window.clearTimeout(configTimersRef.current[pluginId]);
        delete configTimersRef.current[pluginId];
      }
      if (configPendingRef.current[pluginId]) {
        const snapshot = configDraftsRef.current[pluginId] ?? {};
        void commitPluginConfig(pluginId, snapshot);
      }
    },
    [commitPluginConfig],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      for (const [pluginId, timerId] of Object.entries(configTimersRef.current)) {
        window.clearTimeout(timerId);
        if (configPendingRef.current[pluginId] && canManage) {
          const snapshot = configDraftsRef.current[pluginId] ?? {};
          void api.updateStudioPlugin(pluginId, { config: snapshot }).catch(() => undefined);
        }
      }
      for (const timerId of Object.values(configSavedTimersRef.current)) {
        window.clearTimeout(timerId);
      }
      mountedRef.current = false;
    };
  }, [canManage]);

  const handleToggleEnabled = async (rec: StudioPluginRecord) => {
    if (!canManage) return;
    setBusyPluginId(rec.manifest.id);
    setStoreError(null);
    setStoreNotice(null);
    try {
      const res = await api.updateStudioPlugin(rec.manifest.id, {
        enabled: !rec.enabled,
      });
      if (res?.plugin) {
        replaceRecord(res.plugin);
        setStoreNotice(
          `插件「${res.plugin.manifest.name}」已${res.plugin.enabled ? "启用" : "禁用"}`,
        );
      }
    } catch (err) {
      setStoreError(
        err instanceof Error ? err.message : "切换插件启用状态失败",
      );
    } finally {
      setBusyPluginId(null);
    }
  };

  const handleInstallOrUninstall = async (
    rec: StudioPluginRecord,
    install: boolean,
  ) => {
    if (!canManage) return;
    setBusyPluginId(rec.manifest.id);
    setStoreError(null);
    setStoreNotice(null);
    try {
      const res = await api.updateStudioPlugin(
        rec.manifest.id,
        install ? { installed: true, enabled: true } : { installed: false },
      );
      if (res?.plugin) {
        replaceRecord(res.plugin);
        setStoreNotice(
          `插件「${res.plugin.manifest.name}」已${install ? "安装并启用" : "卸载"}`,
        );
      }
    } catch (err) {
      setStoreError(
        err instanceof Error ? err.message : install ? "安装插件失败" : "卸载插件失败",
      );
    } finally {
      setBusyPluginId(null);
    }
  };

  const handleDeleteCustomPlugin = async (rec: StudioPluginRecord) => {
    if (!canManage || rec.manifest.source === "builtin") return;
    setBusyPluginId(rec.manifest.id);
    setStoreError(null);
    setStoreNotice(null);
    try {
      await api.deleteStudioPlugin(rec.manifest.id);
      onPluginsChange(
        plugins.filter((p) => p.manifest.id !== rec.manifest.id),
      );
      setStoreNotice(`已移除自定义插件「${rec.manifest.name}」`);
    } catch (err) {
      setStoreError(err instanceof Error ? err.message : "移除插件失败");
    } finally {
      setBusyPluginId(null);
    }
  };

  const submitRegister = async () => {
    if (!canManage || registering) return;
    const cleanId = regId.trim();
    const cleanName = regName.trim();
    const cleanDesc = regDesc.trim();
    if (!cleanId || !cleanName || !cleanDesc) {
      setRegisterError("请填写插件 ID、显示名称与能力描述");
      return;
    }
    setRegistering(true);
    setRegisterError(null);
    setStoreError(null);
    setStoreNotice(null);
    try {
      const previewSubdirs = regSubdirs
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const tags = regTags
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await api.registerStudioPlugin({
        id: cleanId,
        name: cleanName,
        description: cleanDesc,
        kind: "game_preview",
        engineTypes: [regEngine],
        previewSubdirs:
          previewSubdirs.length > 0 ? previewSubdirs : ["dist", "build"],
        tags,
        autoInstall: true,
        autoEnable: true,
      });
      if (res?.plugin) {
        replaceRecord(res.plugin);
        setStoreNotice(`已注册并启用插件「${res.plugin.manifest.name}」`);
        setRegId("");
        setRegName("");
        setRegDesc("");
        setRegisterModalOpen(false);
      }
    } catch (err) {
      setRegisterError(err instanceof Error ? err.message : "注册插件失败");
    } finally {
      setRegistering(false);
    }
  };

  const handleRegisterSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitRegister();
  };

  return (
    <SettingsSection
      id="plugin-store"
      sectionRef={sectionRef}
      testId="settings-plugin-store-card"
      title="插件与扩展"
      highlighted={highlighted}
      right={
        <div className="flex items-center gap-1.5">
          {onRefreshPlugins && (
            <IconActionButton
              icon="refresh"
              label="刷新插件列表"
              size="sm"
              testId="plugin-store-refresh-btn"
              onClick={() => void onRefreshPlugins()}
            />
          )}
          <Button
            variant="secondary"
            size="sm"
            leadingIcon="plus"
            disabled={!canManage}
            testId="plugin-store-open-register-btn"
            onClick={() => {
              setRegisterError(null);
              setRegisterModalOpen(true);
            }}
          >
            注册插件
          </Button>
        </div>
      }
    >
      {/* 单一统一工具栏：搜索 + 计数 + 分类筛选 */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4">
        <div className="relative min-w-[180px] flex-1">
          <StudioIcon
            name="search"
            size="xs"
            tone="muted"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
          />
          <input
            type="text"
            data-testid="plugin-store-search-input"
            aria-label="搜索插件"
            placeholder="搜索插件名称、ID 或标签…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="gs-input h-8 w-full rounded-[7px] pl-7 pr-7 text-base sm:text-xs"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="清除搜索"
              onClick={() => setSearchQuery("")}
              className="gs-icon-btn absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            data-testid="plugin-store-result-count"
            className="text-[11px] tabular-nums gs-text-muted"
          >
            共 {filteredPlugins.length} 项
          </span>
          <StudioSelect
            ariaLabel="筛选插件分类"
            testId="plugin-store-kind-filter"
            value={kindFilter}
            onChange={(val) => setKindFilter(val as "all" | StudioPluginKind)}
            options={kindOptions}
            className="w-[120px]"
          />
        </div>
      </div>

      {storeNotice && (
        <div className="px-4 py-2 text-[12px]">
          <div className="gs-callout gs-callout-neutral flex items-center gap-2 rounded-lg px-3 py-1.5">
            <StudioIcon name="check-circle" size="xs" tone="secondary" />
            <span className="gs-text-strong font-medium">
              {storeNotice}
            </span>
          </div>
        </div>
      )}

      {storeError && (
        <div className="px-4 py-2 text-[12px]">
          <div className="gs-callout gs-callout-danger flex items-center gap-2 rounded-lg px-3 py-1.5">
            <StudioIcon name="alert-circle" size="xs" tone="danger" />
            <span className="text-[var(--gs-text)]">{storeError}</span>
          </div>
        </div>
      )}

      {filteredPlugins.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          <StudioIcon name="search" size="md" className="opacity-50" />
          <span>未找到符合筛选条件的插件</span>
          {(searchQuery.trim() || kindFilter !== "all") && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearchQuery("");
                setKindFilter("all");
              }}
            >
              清除筛选
            </Button>
          )}
        </div>
      ) : (
        filteredPlugins.map((rec) => {
          const id = rec.manifest.id;
          const statusMeta = getStatusMeta(rec);
          const isBusy = busyPluginId === id;
          const isConfigOpen = expandedConfigId === id;
          const toolPlugin = defaultStudioToolPluginRegistry.getPlugin(id);
          const isDesktopOnlyOnMobile =
            Boolean(toolPlugin?.desktopOnly) && isCapacitorRuntime();
          const visibleSchema =
            id === BUILTIN_BROWSER_PLUGIN_ID && isElectronRuntime()
              ? rec.manifest.settingsSchema.filter(
                  (f) =>
                    f.key !== "runtimeMirror" &&
                    f.key !== "customMirrorUrl" &&
                    f.key !== "autoProvisionOnLaunch",
                )
              : rec.manifest.settingsSchema;
          const hasSchemaSettings = visibleSchema.length > 0;
          const hasCustomPanel = Boolean(toolPlugin?.settingsPanel);
          const hasSettings = hasSchemaSettings || hasCustomPanel;
          const draft = configDrafts[id] ?? rec.config;

          return (
            <div
              key={id}
              data-testid={`plugin-store-item-${id}`}
              className="px-4 py-3.5 space-y-2.5 text-[12px]"
            >
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-start sm:justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] gs-ring-hairline bg-[var(--page-canvas,var(--gs-bg))] text-[var(--foreground,var(--gs-text))]">
                    <StudioIcon
                      name={resolvePluginIconName(rec.manifest.icon)}
                      size="sm"
                      weight="duotone"
                    />
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className="text-[13px] font-medium text-[var(--foreground,var(--gs-text))]">
                        {rec.manifest.name}
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-[11px] gs-text-muted">
                        <StatusDot tone={statusMeta.tone} size={6} />
                        <span>{statusMeta.label}</span>
                      </span>
                      <span aria-hidden="true" className="text-[11px] gs-text-subtle">
                        ·
                      </span>
                      <span className="font-mono text-[11px] tabular-nums gs-text-muted">
                        v{rec.manifest.version}
                      </span>
                      {isDesktopOnlyOnMobile && (
                        <>
                          <span aria-hidden="true" className="text-[11px] gs-text-subtle">
                            ·
                          </span>
                          <span
                            data-testid={`plugin-store-desktop-only-${id}`}
                            className="inline-flex items-center gap-1 text-[11px] text-[var(--warning,var(--gs-warning))]"
                          >
                            <StatusDot tone="warning" size={6} />
                            <span>仅桌面端可用</span>
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-[11px] gs-text-muted leading-snug">
                      {rec.manifest.description}
                    </p>
                    {isDesktopOnlyOnMobile && (
                      <p
                        data-testid={`plugin-store-desktop-only-note-${id}`}
                        className="text-[11px] text-[var(--gs-warning)] leading-snug"
                      >
                        仅桌面端可用：手机端仍可查看或启停服务端插件状态，外部链接将直接由手机系统浏览器打开。
                      </p>
                    )}
                    <div
                      data-testid={`plugin-store-meta-${id}`}
                      className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-0.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]"
                    >
                      {(() => {
                        const sourceLabel =
                          rec.manifest.source === "builtin"
                            ? "内置"
                            : rec.manifest.source === "local"
                              ? "本地"
                              : "扩展";
                        const kindLabel = KIND_LABELS[rec.manifest.kind];
                        const reservedLower = new Set([
                          sourceLabel.toLowerCase(),
                          kindLabel.toLowerCase(),
                        ]);
                        const displayTags: string[] = [];
                        for (const rawTag of rec.manifest.tags) {
                          const trimmed = rawTag.trim();
                          if (!trimmed) continue;
                          const lower = trimmed.toLowerCase();
                          if (reservedLower.has(lower)) continue;
                          reservedLower.add(lower);
                          displayTags.push(trimmed);
                          if (displayTags.length >= 3) break;
                        }
                        return [sourceLabel, kindLabel, ...displayTags].map(
                          (part, idx) => (
                            <span
                              key={`${part}-${idx}`}
                              className="inline-flex items-center gap-1.5"
                            >
                              {idx > 0 ? (
                                <span aria-hidden="true" className="opacity-45">
                                  ·
                                </span>
                              ) : null}
                              <span>{part}</span>
                            </span>
                          ),
                        );
                      })()}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {hasSettings && (
                    <Button
                      variant="ghost"
                      size="sm"
                      leadingIcon="sliders"
                      testId={`plugin-store-config-toggle-${id}`}
                      onClick={() =>
                        setExpandedConfigId(isConfigOpen ? null : id)
                      }
                    >
                      配置
                    </Button>
                  )}

                  {!rec.installed ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      leadingIcon="plus"
                      disabled={!canManage || isBusy}
                      testId={`plugin-store-install-${id}`}
                      onClick={() => void handleInstallOrUninstall(rec, true)}
                    >
                      安装
                    </Button>
                  ) : (
                    <SettingsSwitch
                      testId={`plugin-store-toggle-${id}`}
                      ariaLabel={rec.manifest.name}
                      checked={rec.enabled}
                      disabled={!canManage || isBusy}
                      onChange={() => void handleToggleEnabled(rec)}
                    />
                  )}

                  {(() => {
                    const canUninstall = rec.installed && rec.manifest.removable;
                    const canDelete = rec.manifest.source === "custom";
                    const overflowItems = [
                      ...(canUninstall
                        ? [
                            {
                              id: "uninstall",
                              label: "卸载插件",
                              icon: "trash" as const,
                              tone: "danger" as const,
                              disabled: !canManage || isBusy,
                              testId: `plugin-store-uninstall-${id}`,
                              onSelect: () =>
                                void handleInstallOrUninstall(rec, false),
                            },
                          ]
                        : []),
                      ...(canDelete
                        ? [
                            {
                              id: "delete",
                              label: "删除插件",
                              icon: "trash" as const,
                              tone: "danger" as const,
                              dividerBefore: canUninstall,
                              disabled: !canManage || isBusy,
                              testId: `plugin-store-delete-${id}`,
                              onSelect: () =>
                                void handleDeleteCustomPlugin(rec),
                            },
                          ]
                        : []),
                    ];
                    if (overflowItems.length === 0) return null;
                    return (
                      <InlineMenu
                        align="end"
                        ariaLabel={`管理插件 ${rec.manifest.name}`}
                        testId={`plugin-store-menu-${id}`}
                        trigger={(tp) => (
                          <IconActionButton
                            {...tp}
                            icon="more-horizontal"
                            size="sm"
                            label={`管理插件 ${rec.manifest.name}`}
                            testId={`plugin-store-more-${id}`}
                            disabled={!canManage || isBusy}
                          />
                        )}
                        items={overflowItems}
                      />
                    );
                  })()}
                </div>
              </div>

              {isConfigOpen && hasSettings && (
                <div className="rounded-[10px] gs-ring-hairline bg-[var(--page-canvas,var(--gs-bg))] p-3.5 space-y-3">
                  {hasSchemaSettings && (() => {
                    const saveState = configSaveStates[id] ?? { status: "idle", error: null };
                    return (
                    <div className="space-y-2.5">
                      {visibleSchema.map((field) => {
                        const currentVal = draft[field.key];
                        return (
                          <div
                            key={field.key}
                            className="flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-medium text-[var(--gs-text)]">
                                {field.label}
                              </div>
                              {field.description && (
                                <div className="text-[11px] gs-text-muted">
                                  {field.description}
                                </div>
                              )}
                            </div>
                            {field.type === "select" && field.options ? (
                              <StudioSelect
                                ariaLabel={field.label}
                                testId={`plugin-store-config-field-${id}-${field.key}`}
                                value={String(
                                  currentVal ?? field.defaultValue ?? "",
                                )}
                                disabled={!canManage}
                                onChange={(val) =>
                                  updatePluginDraftField(id, field.key, val, "immediate")
                                }
                                options={field.options}
                                className="w-full sm:w-[170px]"
                              />
                            ) : field.type === "boolean" ? (
                              <SettingsSwitch
                                testId={`plugin-store-config-field-${id}-${field.key}`}
                                ariaLabel={field.label}
                                checked={Boolean(
                                  currentVal ?? field.defaultValue ?? false,
                                )}
                                disabled={!canManage}
                                onChange={(checked) =>
                                  updatePluginDraftField(id, field.key, checked, "immediate")
                                }
                              />
                            ) : (
                              <input
                                type="text"
                                data-testid={`plugin-store-config-field-${id}-${field.key}`}
                                aria-label={field.label}
                                disabled={!canManage}
                                placeholder={field.placeholder}
                                value={String(currentVal ?? "")}
                                onChange={(e) =>
                                  updatePluginDraftField(
                                    id,
                                    field.key,
                                    e.target.value,
                                    "debounced",
                                  )
                                }
                                onBlur={() => flushPluginConfig(id)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    flushPluginConfig(id);
                                  }
                                }}
                                className="gs-input h-8 w-full sm:w-[220px] rounded-[7px] px-2.5 text-base sm:text-xs font-mono"
                              />
                            )}
                          </div>
                        );
                      })}
                      {saveState.status !== "idle" && (
                      <div
                        data-testid={`plugin-store-config-status-${id}`}
                        aria-live="polite"
                        className="flex items-center justify-end gap-2 pt-0.5 text-[11px]"
                      >
                        {saveState.status === "saving" && (
                          <span className="inline-flex items-center gap-1 gs-text-muted">
                            <StudioIcon name="loader" size="xs" spin />
                            <span>保存中…</span>
                          </span>
                        )}
                        {saveState.status === "saved" && (
                          <span className="inline-flex items-center gap-1 gs-text-muted">
                            <StudioIcon name="check" size="xs" />
                            <span>已自动保存</span>
                          </span>
                        )}
                        {saveState.status === "error" && (
                          <span className="inline-flex items-center gap-2 text-[var(--gs-danger)]">
                            <span>保存失败：{saveState.error}</span>
                            <Button
                              variant="ghost"
                              size="sm"
                              testId={`plugin-store-config-retry-${id}`}
                              onClick={() => {
                                const failed =
                                  configFailedRef.current[id] ??
                                  configDraftsRef.current[id] ??
                                  {};
                                void commitPluginConfig(id, failed);
                              }}
                            >
                              重试
                            </Button>
                          </span>
                        )}
                      </div>
                      )}
                    </div>
                    );
                  })()}

                  {hasCustomPanel && toolPlugin?.settingsPanel && (
                    <div
                      className={
                        hasSchemaSettings
                          ? "border-t border-[var(--gs-hairline)] pt-3"
                          : ""
                      }
                    >
                      <PluginErrorBoundary
                        pluginId={`${id}:settings`}
                        pluginName={rec.manifest.name}
                      >
                        <Suspense
                          fallback={
                            <div className="py-2 text-[11px] gs-text-muted">
                              正在加载插件扩展设置…
                            </div>
                          }
                        >
                          {toolPlugin.settingsPanel.render({
                            record: rec,
                            canManage,
                            onRefreshPlugins,
                          })}
                        </Suspense>
                      </PluginErrorBoundary>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })
      )}

      <Dialog
        open={registerModalOpen}
        onClose={() => {
          if (!registering) setRegisterModalOpen(false);
        }}
        title="注册自定义插件"
        description="扩展游戏引擎预览或能力插件，注册后自动安装并启用。"
        size="md"
        className="gs-modal-fixed-height gs-modal-fixed-height-compact"
        testId="plugin-register-dialog"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="md"
              disabled={registering}
              onClick={() => setRegisterModalOpen(false)}
            >
              取消
            </Button>
            <Button
              type="submit"
              form="plugin-register-form"
              variant="primary"
              size="md"
              leadingIcon="plus"
              loading={registering}
              disabled={!canManage || registering}
              testId="plugin-register-submit"
              title="注册并立即启用"
            >
              注册启用
            </Button>
          </div>
        }
      >
        <form
          id="plugin-register-form"
          onSubmit={handleRegisterSubmit}
          className="space-y-3 text-[12px]"
        >
          {registerError && (
            <div className="gs-callout gs-callout-danger flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12px]">
              <StudioIcon name="alert-circle" size="xs" tone="danger" />
              <span className="text-[var(--gs-text)]">{registerError}</span>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[var(--gs-text)]">
                插件 ID
              </label>
              <input
                type="text"
                required
                data-testid="plugin-register-id"
                placeholder="例如 custom.godot-preview"
                value={regId}
                onChange={(e) => setRegId(e.target.value)}
                className="gs-input h-9 sm:h-8 w-full rounded-lg border px-2.5 text-base sm:text-xs font-mono"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[var(--gs-text)]">
                显示名称
              </label>
              <input
                type="text"
                required
                data-testid="plugin-register-name"
                placeholder="例如 Godot HTML5 预览"
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                className="gs-input h-9 sm:h-8 w-full rounded-lg border px-2.5 text-base sm:text-xs"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--gs-text)]">
              能力描述
            </label>
            <input
              type="text"
              required
              data-testid="plugin-register-description"
              placeholder="描述该插件负责的引擎产物与预览方式"
              value={regDesc}
              onChange={(e) => setRegDesc(e.target.value)}
              className="gs-input h-9 sm:h-8 w-full rounded-lg border px-2.5 text-base sm:text-xs"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[var(--gs-text)]">
                适配游戏引擎
              </label>
              <StudioSelect
                ariaLabel="适配游戏引擎"
                testId="plugin-register-engine"
                value={regEngine}
                onChange={(val) => setRegEngine(val as ProjectEngineType)}
                options={[...ENGINE_OPTIONS]}
                className="w-full"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[var(--gs-text)]">
                默认构建扫描子目录（逗号分隔）
              </label>
              <input
                type="text"
                data-testid="plugin-register-subdirs"
                placeholder="export/web, dist, build"
                value={regSubdirs}
                onChange={(e) => setRegSubdirs(e.target.value)}
                className="gs-input h-9 sm:h-8 w-full rounded-lg border px-2.5 text-base sm:text-xs font-mono"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--gs-text)]">
              标签（逗号分隔）
            </label>
            <input
              type="text"
              data-testid="plugin-register-tags"
              placeholder="Godot, HTML5, WASM"
              value={regTags}
              onChange={(e) => setRegTags(e.target.value)}
              className="gs-input h-9 sm:h-8 w-full rounded-lg border px-2.5 text-base sm:text-xs"
            />
          </div>
        </form>
      </Dialog>
    </SettingsSection>
  );
}
