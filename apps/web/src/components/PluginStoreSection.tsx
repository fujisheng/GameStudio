import { Suspense, useEffect, useMemo, useState, type FormEvent, type Ref } from "react";
import type {
  ProjectEngineType,
  StudioPluginKind,
  StudioPluginRecord,
} from "@gamestudio/protocol";
import { PluginErrorBoundary } from "../lib/markdown-plugins";
import {
  defaultStudioToolPluginRegistry,
  useStudioToolPlugins,
} from "../lib/plugins";
import { StudioIcon, type StudioIconName } from "./icons";
import { api } from "../lib/api";
import { SettingsSection, SettingsSwitch } from "./settings/SettingsControls";
import { StudioSelect } from "./ui/StudioSelect";

type StoreTab = "browse" | "installed" | "register";

const KIND_LABELS: Record<StudioPluginKind, string> = {
  game_preview: "游戏预览",
  markdown_renderer: "内容渲染",
  tool: "研发工具",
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
  if (rawIcon === "gamepad") return "gamepad";
  if (rawIcon === "globe") return "globe";
  if (rawIcon === "code") return "code";
  if (rawIcon === "wrench") return "wrench";
  return "blocks";
}

function getStatusBadgeMeta(record: StudioPluginRecord): {
  label: string;
  className: string;
} {
  if (!record.installed) {
    return { label: "未安装", className: "gs-badge gs-badge-neutral" };
  }
  if (record.enabled) {
    return { label: "已启用", className: "gs-badge gs-badge-neutral" };
  }
  return { label: "已禁用", className: "gs-badge gs-badge-warning" };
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
  const [activeTab, setActiveTab] = useState<StoreTab>("browse");
  const [searchQuery, setSearchQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | StudioPluginKind>("all");
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);
  const [expandedConfigId, setExpandedConfigId] = useState<string | null>(null);
  const [configDrafts, setConfigDrafts] = useState<
    Record<string, Record<string, unknown>>
  >({});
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
      for (const rec of plugins) {
        if (!next[rec.manifest.id]) {
          const initial: Record<string, unknown> = { ...rec.config };
          for (const field of rec.manifest.settingsSchema) {
            if (initial[field.key] === undefined && field.defaultValue !== undefined) {
              initial[field.key] = field.defaultValue;
            }
          }
          next[rec.manifest.id] = initial;
        }
      }
      return next;
    });
  }, [plugins]);

  const filteredPlugins = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return plugins.filter((rec) => {
      if (activeTab === "installed" && !rec.installed) {
        return false;
      }
      if (kindFilter !== "all" && rec.manifest.kind !== kindFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [
        rec.manifest.id,
        rec.manifest.name,
        rec.manifest.description,
        ...rec.manifest.tags,
        ...rec.manifest.engineTypes,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [plugins, activeTab, kindFilter, searchQuery]);

  const installedCount = useMemo(
    () => plugins.filter((p) => p.installed).length,
    [plugins],
  );

  const replaceRecord = (updated: StudioPluginRecord) => {
    const exists = plugins.some((p) => p.manifest.id === updated.manifest.id);
    const next = exists
      ? plugins.map((p) =>
          p.manifest.id === updated.manifest.id ? updated : p,
        )
      : [...plugins, updated];
    onPluginsChange(next);
  };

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

  const handleSaveConfig = async (rec: StudioPluginRecord) => {
    if (!canManage) return;
    setBusyPluginId(rec.manifest.id);
    setStoreError(null);
    setStoreNotice(null);
    try {
      const draft = configDrafts[rec.manifest.id] ?? {};
      const res = await api.updateStudioPlugin(rec.manifest.id, {
        config: draft,
      });
      if (res?.plugin) {
        replaceRecord(res.plugin);
        setStoreNotice(`已保存「${res.plugin.manifest.name}」配置`);
      }
    } catch (err) {
      setStoreError(err instanceof Error ? err.message : "保存插件配置失败");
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

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setRegistering(true);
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
        id: regId.trim(),
        name: regName.trim(),
        description: regDesc.trim(),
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
        setActiveTab("browse");
      }
    } catch (err) {
      setStoreError(err instanceof Error ? err.message : "注册插件失败");
    } finally {
      setRegistering(false);
    }
  };

  return (
    <SettingsSection
      id="plugin-store"
      sectionRef={sectionRef}
      testId="settings-plugin-store-card"
      title="插件 Store 与管理"
      highlighted={highlighted}
      right={
        onRefreshPlugins && (
          <button
            type="button"
            data-testid="plugin-store-refresh-btn"
            onClick={() => void onRefreshPlugins()}
            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition"
          >
            <StudioIcon name="refresh" size="xs" />
            <span>刷新</span>
          </button>
        )
      }
    >
      {/* 顶部子导航：Store 浏览 / 已安装管理 / 注册插件 */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4 sm:py-3">
        <div
          role="tablist"
          aria-label="插件商店分类"
          className="gs-wiki-category-tray max-w-full overflow-x-auto gs-mobile-pill-rail inline-flex items-center gap-0.5 rounded-xl text-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "browse"}
            data-testid="plugin-store-tab-browse"
            data-active={activeTab === "browse" ? "true" : "false"}
            onClick={() => setActiveTab("browse")}
            className="gs-wiki-category-tab rounded-lg px-2.5 py-1 font-medium"
          >
            Store 浏览 ({plugins.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "installed"}
            data-testid="plugin-store-tab-installed"
            data-active={activeTab === "installed" ? "true" : "false"}
            onClick={() => setActiveTab("installed")}
            className="gs-wiki-category-tab rounded-lg px-2.5 py-1 font-medium"
          >
            已安装管理 ({installedCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "register"}
            data-testid="plugin-store-tab-register"
            data-active={activeTab === "register" ? "true" : "false"}
            onClick={() => setActiveTab("register")}
            className="gs-wiki-category-tab rounded-lg px-2.5 py-1 font-medium"
          >
            注册插件
          </button>
        </div>

        {activeTab !== "register" && (
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="relative min-w-[160px]">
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
                placeholder="搜索插件名称或引擎…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="gs-input h-9 sm:h-8 w-full rounded-lg border pl-7 pr-2.5 text-base sm:text-xs"
              />
            </div>
            <StudioSelect
              ariaLabel="筛选插件分类"
              testId="plugin-store-kind-filter"
              value={kindFilter}
              onChange={(val) => setKindFilter(val as "all" | StudioPluginKind)}
              options={[
                { value: "all", label: "全部分类" },
                { value: "game_preview", label: "游戏预览" },
                { value: "engine_adapter", label: "引擎适配" },
                { value: "tool", label: "研发工具" },
                { value: "markdown_renderer", label: "内容渲染" },
              ]}
              className="w-[132px]"
            />
          </div>
        )}
      </div>

      {storeNotice && (
        <div className="px-4 py-2 text-xs">
          <div className="gs-callout gs-callout-neutral flex items-center gap-2 rounded-lg px-3 py-1.5">
            <StudioIcon name="check-circle" size="xs" tone="secondary" />
            <span className="gs-text-strong font-medium">
              {storeNotice}
            </span>
          </div>
        </div>
      )}

      {storeError && (
        <div className="px-4 py-2 text-xs">
          <div className="gs-callout gs-callout-danger flex items-center gap-2 rounded-lg px-3 py-1.5">
            <StudioIcon name="alert-circle" size="xs" tone="danger" />
            <span className="text-[var(--gs-text)]">{storeError}</span>
          </div>
        </div>
      )}

      {activeTab === "register" ? (
        <form
          onSubmit={(e) => void handleRegisterSubmit(e)}
          className="px-4 py-4 space-y-3 text-xs"
        >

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

          <div className="pt-1 flex items-center gap-2">
            <button
              type="submit"
              data-testid="plugin-register-submit"
              disabled={!canManage || registering}
              className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
            >
              {registering ? (
                <StudioIcon name="loader" size="xs" spin />
              ) : (
                <StudioIcon name="plus" size="xs" />
              )}
              <span>注册并立即启用</span>
            </button>
          </div>
        </form>
      ) : filteredPlugins.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs gs-text-muted">
          未找到符合筛选条件的插件
        </div>
      ) : (
        filteredPlugins.map((rec) => {
          const id = rec.manifest.id;
          const badge = getStatusBadgeMeta(rec);
          const isBusy = busyPluginId === id;
          const isConfigOpen = expandedConfigId === id;
          const toolPlugin = defaultStudioToolPluginRegistry.getPlugin(id);
          const hasSchemaSettings = rec.manifest.settingsSchema.length > 0;
          const hasCustomPanel = Boolean(toolPlugin?.settingsPanel);
          const hasSettings = hasSchemaSettings || hasCustomPanel;
          const draft = configDrafts[id] ?? rec.config;

          return (
            <div
              key={id}
              data-testid={`plugin-store-item-${id}`}
              className="px-4 py-3.5 space-y-2.5 text-xs"
            >
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-start sm:justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-[var(--gs-text)]">
                    <StudioIcon
                      name={resolvePluginIconName(rec.manifest.icon)}
                      size="sm"
                      weight="duotone"
                    />
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-[var(--gs-text)]">
                        {rec.manifest.name}
                      </span>
                      <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                        {rec.manifest.source === "builtin"
                          ? "内置"
                          : rec.manifest.source === "local"
                            ? "本地"
                            : "扩展"}
                      </span>
                      <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                        {KIND_LABELS[rec.manifest.kind]}
                      </span>
                      <span className={`${badge.className} px-1.5 py-0 text-[10px]`}>
                        {badge.label}
                      </span>
                      <span className="font-mono text-[10px] gs-text-muted">
                        v{rec.manifest.version}
                      </span>
                    </div>
                    <p className="text-[11px] gs-text-muted leading-snug">
                      {rec.manifest.description}
                    </p>
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span className="font-mono text-[10px] gs-text-muted mr-1">
                        {id}
                      </span>
                      {rec.manifest.engineTypes.map((eng) => (
                        <span
                          key={eng}
                          className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] uppercase"
                        >
                          {eng}
                        </span>
                      ))}
                      {rec.manifest.tags.map((tag) => (
                        <span
                          key={tag}
                          className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {hasSettings && (
                    <button
                      type="button"
                      data-testid={`plugin-store-config-toggle-${id}`}
                      onClick={() =>
                        setExpandedConfigId(isConfigOpen ? null : id)
                      }
                      className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                    >
                      <StudioIcon name="sliders" size="xs" />
                      <span>配置</span>
                    </button>
                  )}

                  {!rec.installed ? (
                    <button
                      type="button"
                      data-testid={`plugin-store-install-${id}`}
                      disabled={!canManage || isBusy}
                      onClick={() => void handleInstallOrUninstall(rec, true)}
                      className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                    >
                      <StudioIcon name="plus" size="xs" />
                      <span>安装</span>
                    </button>
                  ) : (
                    <>
                      <SettingsSwitch
                        testId={`plugin-store-toggle-${id}`}
                        ariaLabel={rec.manifest.name}
                        checked={rec.enabled}
                        disabled={!canManage || isBusy}
                        onChange={() => void handleToggleEnabled(rec)}
                      />
                      {rec.manifest.removable && (
                        <button
                          type="button"
                          data-testid={`plugin-store-uninstall-${id}`}
                          disabled={!canManage || isBusy}
                          onClick={() =>
                            void handleInstallOrUninstall(rec, false)
                          }
                          className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] disabled:opacity-50"
                        >
                          <span>卸载</span>
                        </button>
                      )}
                    </>
                  )}

                  {rec.manifest.source === "custom" && (
                    <button
                      type="button"
                      data-testid={`plugin-store-delete-${id}`}
                      disabled={!canManage || isBusy}
                      onClick={() => void handleDeleteCustomPlugin(rec)}
                      className="gs-btn-danger inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] disabled:opacity-50"
                    >
                      <StudioIcon name="trash" size="xs" />
                      <span>删除</span>
                    </button>
                  )}
                </div>
              </div>

              {isConfigOpen && hasSettings && (
                <div className="gs-surface-subtle rounded-xl border border-[var(--gs-border)] p-3 space-y-3">
                  {hasSchemaSettings && (
                    <div className="space-y-2.5">
                      {rec.manifest.settingsSchema.map((field) => {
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
                                <div className="text-[10.5px] gs-text-muted">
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
                                  setConfigDrafts((prev) => ({
                                    ...prev,
                                    [id]: { ...(prev[id] ?? {}), [field.key]: val },
                                  }))
                                }
                                options={field.options}
                                className="w-[170px]"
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
                                  setConfigDrafts((prev) => ({
                                    ...prev,
                                    [id]: {
                                      ...(prev[id] ?? {}),
                                      [field.key]: checked,
                                    },
                                  }))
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
                                  setConfigDrafts((prev) => ({
                                    ...prev,
                                    [id]: {
                                      ...(prev[id] ?? {}),
                                      [field.key]: e.target.value,
                                    },
                                  }))
                                }
                                className="gs-input h-8 w-full sm:w-[240px] rounded-lg border px-2.5 text-xs font-mono"
                              />
                            )}
                          </div>
                        );
                      })}
                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          data-testid={`plugin-store-config-save-${id}`}
                          disabled={!canManage || isBusy}
                          onClick={() => void handleSaveConfig(rec)}
                          className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-semibold disabled:opacity-50"
                        >
                          <span>保存配置</span>
                        </button>
                      </div>
                    </div>
                  )}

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
    </SettingsSection>
  );
}
