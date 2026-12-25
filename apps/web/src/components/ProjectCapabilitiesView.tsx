import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { StudioIcon } from "./icons";
import "../styles/v3/pages.css";
import "../styles/v3/preview-team-v2.css";
import {
  CAPABILITY_ENGINE_ROLE_META,
  CAPABILITY_OWNER_ROLE_META,
  SCHEDULING_TASK_TYPE_META,
  type CapabilityCategory,
  type CapabilityDoctorReport,
  type CapabilityEngineRole,
  type CapabilityOwnerRole,
  type CapabilityRunResult,
  type ProjectEngineType,
  type SchedulingTaskType,
  type Skill,
  type SkillReadinessReport,
  type SkillReferenceDoc,
  type SkillScope,
  type SkillStatus,
} from "@gamestudio/protocol";
import { ApiError, api } from "../lib/api";
import {
  buildCapabilityToolInventory,
  computeSkillContentStats,
  type CapabilityToolStatusTone,
} from "../lib/capability-tools";
import { CAPABILITY_CATEGORY_LABELS, ENGINE_TYPE_LABELS } from "../lib/format";
import { useStudio } from "../lib/store";
import { useBackOverlay } from "../lib/back-overlay-registry";
import { CapabilityResultViewer } from "./CapabilityResultViewer";
import { MarkdownContent } from "./MarkdownContent";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { StudioSelect } from "./ui/StudioSelect";
import {
  MobileActionOverflowMenu,
  type MobileOverflowActionItem,
} from "./ui/MobileActionOverflowMenu";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { useScrollFeather } from "../lib/use-scroll-feather";

const CATEGORY_DISPLAY_ORDER: ReadonlyArray<CapabilityCategory> = [
  "design",
  "art",
  "config",
  "engineering",
  "qa",
  "workflow",
  "general",
];

const CATEGORY_SORT_RANK: Readonly<Record<CapabilityCategory, number>> =
  Object.fromEntries(
    CATEGORY_DISPLAY_ORDER.map((cat, idx) => [cat, idx]),
  ) as Record<CapabilityCategory, number>;

const CATEGORIES = CATEGORY_DISPLAY_ORDER;

const ENGINE_FILTER_OPTIONS: ReadonlyArray<{
  key: "all" | ProjectEngineType;
  label: string;
}> = [
  { key: "all", label: "全部引擎" },
  { key: "unity", label: "Unity" },
  { key: "web", label: "Web" },
  { key: "godot", label: "Godot" },
];

const TOOL_FILTER_OPTIONS: ReadonlyArray<{
  key: "all" | "with_tools" | "guidance_only";
  label: string;
}> = [
  { key: "all", label: "全部形态" },
  { key: "with_tools", label: "含工具" },
  { key: "guidance_only", label: "纯规范" },
];

const OWNER_ROLE_LABEL_MAP: Record<CapabilityOwnerRole, string> = Object.fromEntries(
  CAPABILITY_OWNER_ROLE_META.map((r) => [r.id, r.shortLabel]),
) as Record<CapabilityOwnerRole, string>;

const ENGINE_ROLE_LABEL_MAP: Record<CapabilityEngineRole, string> = Object.fromEntries(
  CAPABILITY_ENGINE_ROLE_META.map((r) => [r.id, r.shortLabel]),
) as Record<CapabilityEngineRole, string>;

const TASK_TYPE_LABEL_MAP: Record<SchedulingTaskType, string> = Object.fromEntries(
  SCHEDULING_TASK_TYPE_META.map((m) => [m.id, m.label]),
) as Record<SchedulingTaskType, string>;

const SKILL_STATUS_LABEL: Record<SkillStatus, string> = {
  active: "已启用",
  deprecated: "已停用",
  archived: "已归档",
};

function badgeClassForTone(tone: CapabilityToolStatusTone): string {
  return tone === "warning"
    ? "gs-badge gs-badge-warning"
    : "gs-badge gs-badge-neutral";
}

/** 当能力包名称为原始英文目录 slug 时，优先从正文 H1 提取可读中文标题 */
function resolveDisplaySkillTitle(sk: Pick<Skill, "name" | "slug" | "contentMd">): string {
  const rawName = (sk.name ?? "").trim();
  const isSlugLike =
    !rawName ||
    rawName === sk.slug ||
    /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/i.test(rawName);
  if (!isSlugLike) {
    return rawName;
  }
  const md = sk.contentMd ?? "";
  for (const line of md.split(/\r?\n/)) {
    const m = line.trim().match(/^#\s+(.+)$/);
    if (!m?.[1]) continue;
    const heading = m[1]
      .replace(/^Skill\s*[:：]\s*/i, "")
      .replace(/\s*\([^)]*\)\s*$/, "")
      .trim();
    if (heading && heading.toLowerCase() !== sk.slug.toLowerCase()) {
      return heading;
    }
  }
  return rawName || sk.slug;
}

export type CapabilitiesViewMode = "studio" | "project" | "combined";

export interface ProjectCapabilitiesViewProps {
  projectId?: string | null;
  projectName?: string | null;
  viewMode?: CapabilitiesViewMode;
}

type ScopeFilter = "all" | "project" | "studio";
type ToolFilter = "all" | "with_tools" | "guidance_only";

export function ProjectCapabilitiesView({
  projectId: propProjectId,
  projectName: propProjectName,
  viewMode = "combined",
}: ProjectCapabilitiesViewProps = {}) {
  const {
    skills,
    projects,
    selectedProjectId,
    can,
    refreshCatalog,
    setActiveTab,
    setActiveCapabilityRun,
    openRightDockPane,
    openExecutionDrawer,
    selectedCapabilityId,
    setSelectedCapabilityId,
    capabilitiesMobilePane,
    setCapabilitiesMobilePane,
    enterMobileSubPane,
    exitMobileSubPane,
  } = useStudio();

  const isStudioMode = viewMode === "studio";
  const isProjectMode = viewMode === "project";

  const effectiveProjectId = isStudioMode
    ? null
    : propProjectId !== undefined
      ? propProjectId
      : selectedProjectId !== "all"
        ? selectedProjectId
        : null;
  const activeProject = effectiveProjectId
    ? (projects.find((p) => p.id === effectiveProjectId) ?? null)
    : null;
  const effectiveProjectName = isStudioMode
    ? null
    : (propProjectName ?? activeProject?.name ?? null);

  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>(() =>
    isStudioMode ? "studio" : isProjectMode ? "project" : "all",
  );
  const [engineFilter, setEngineFilter] = useState<"all" | ProjectEngineType>("all");
  const [roleFilter, setRoleFilter] = useState<"all" | CapabilityOwnerRole>("all");
  const [toolFilter, setToolFilter] = useState<ToolFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<
    "all" | CapabilityCategory
  >("all");
  const [searchText, setSearchText] = useState("");
  const [filtersPopoverOpen, setFiltersPopoverOpen] = useState(false);
  const [doctorPanelOpen, setDoctorPanelOpen] = useState(false);
  const [doctorExpanded, setDoctorExpanded] = useState(false);

  const [readinessBySkillId, setReadinessBySkillId] = useState<
    Record<string, SkillReadinessReport>
  >({});
  const [doctorReport, setDoctorReport] = useState<CapabilityDoctorReport | null>(null);
  const [detailReferencesBySkillId, setDetailReferencesBySkillId] = useState<
    Record<string, SkillReferenceDoc[]>
  >({});
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [expandedRefs, setExpandedRefs] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [selectedActionId, setSelectedActionId] = useState<string>("");
  const [actionParams, setActionParams] = useState<Record<string, string | number | boolean>>({});
  const [runningAction, setRunningAction] = useState(false);
  const [runResult, setRunResult] = useState<CapabilityRunResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [togglingStatusId, setTogglingStatusId] = useState<string | null>(null);
  const [syncProjectId, setSyncProjectId] = useState<string>(
    effectiveProjectId ?? projects[0]?.id ?? "",
  );
  const [syncing, setSyncing] = useState(false);

  const [localSelectedSkillId, setLocalSelectedSkillId] = useState<
    string | null
  >(null);
  const [localCapabilitiesPane, setLocalCapabilitiesPane] = useState<
    "list" | "reader"
  >("list");
  const selectedSkillId =
    typeof setSelectedCapabilityId === "function"
      ? selectedCapabilityId
      : localSelectedSkillId;
  const setSelectedSkillId = useCallback(
    (id: string | null) => {
      if (typeof setSelectedCapabilityId === "function") {
        setSelectedCapabilityId(id);
      } else {
        setLocalSelectedSkillId(id);
      }
    },
    [setSelectedCapabilityId],
  );
  const effectiveCapabilitiesPane =
    typeof setCapabilitiesMobilePane === "function"
      ? (capabilitiesMobilePane ?? "list")
      : localCapabilitiesPane;
  const applyCapabilitiesPane = useCallback(
    (pane: "list" | "reader") => {
      if (typeof setCapabilitiesMobilePane === "function") {
        setCapabilitiesMobilePane(pane);
      } else {
        setLocalCapabilitiesPane(pane);
      }
    },
    [setCapabilitiesMobilePane],
  );
  const handleSelectCapability = useCallback(
    (id: string) => {
      if (typeof enterMobileSubPane === "function") {
        enterMobileSubPane("capabilities", id);
      } else {
        setSelectedSkillId(id);
        applyCapabilitiesPane("reader");
      }
    },
    [enterMobileSubPane, setSelectedSkillId, applyCapabilitiesPane],
  );
  const handleBackToCapabilitiesList = useCallback(() => {
    if (typeof exitMobileSubPane === "function") {
      exitMobileSubPane("capabilities");
    } else {
      applyCapabilitiesPane("list");
    }
  }, [exitMobileSubPane, applyCapabilitiesPane]);

  const [editorOpen, setEditorOpen] = useState(false);
  useBackOverlay(editorOpen, () => setEditorOpen(false), "capability-editor");
  useBackOverlay(
    filtersPopoverOpen,
    () => setFiltersPopoverOpen(false),
    "capability-filters",
  );
  useEffect(() => {
    return () => {
      // 离开能力视图时还原列表态，防止下次进入直接跳过列表
      applyCapabilitiesPane("list");
    };
  }, [applyCapabilitiesPane]);
  const [editingSkill, setEditingSkill] = useState<Skill | null>(null);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState<CapabilityCategory>("general");
  const [scope, setScope] = useState<SkillScope>("studio");
  const [formProjectId, setFormProjectId] = useState("");
  const [description, setDescription] = useState("");
  const [preferredAgentId, setPreferredAgentId] = useState("");
  const [enginesRaw, setEnginesRaw] = useState("");
  const [taskTypesRaw, setTaskTypesRaw] = useState("");
  const [licenseInput, setLicenseInput] = useState("");
  const [upstreamInput, setUpstreamInput] = useState("");
  const [locksRaw, setLocksRaw] = useState("");
  const [toolsRaw, setToolsRaw] = useState("");
  const [checklistRaw, setChecklistRaw] = useState("");
  const [outputsRaw, setOutputsRaw] = useState("");
  const [contentMd, setContentMd] = useState("");
  const [saving, setSaving] = useState(false);

  const [banner, setBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const { scrollRef: listScrollRef } = useScrollFeather<HTMLDivElement>();
  const { scrollRef: detailScrollRef } = useScrollFeather<HTMLDivElement>();

  useEffect(() => {
    setScopeFilter(isStudioMode ? "studio" : isProjectMode ? "project" : "all");
  }, [isStudioMode, isProjectMode, effectiveProjectId]);

  useEffect(() => {
    if (effectiveProjectId) {
      setSyncProjectId(effectiveProjectId);
    }
  }, [effectiveProjectId]);

  useEffect(() => {
    let cancelled = false;
    api
      .listSkillsReadiness(effectiveProjectId ?? undefined)
      .then((res) => {
        if (cancelled) return;
        const map: Record<string, SkillReadinessReport> = {};
        for (const item of res.items) {
          map[item.skillId] = item;
        }
        setReadinessBySkillId(map);
      })
      .catch(() => {
        // 兼容旧服务端或离线场景：不阻断能力包浏览
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveProjectId, skills.length]);

  useEffect(() => {
    let cancelled = false;
    api
      .getCapabilityDoctor()
      .then((res) => {
        if (!cancelled) setDoctorReport(res);
      })
      .catch(() => {
        // 兼容旧服务端：静默跳过
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const canManageCap = can(
    "capability_manage",
    effectiveProjectId ?? undefined,
  );

  // Scoped base list based on viewMode
  const scopedSkills = useMemo(() => {
    if (isStudioMode) {
      return skills.filter((sk) => sk.scope === "studio");
    }
    return skills.filter((sk) => {
      if (effectiveProjectId && sk.scope === "project") {
        return sk.projectId === effectiveProjectId;
      }
      return true;
    });
  }, [skills, effectiveProjectId, isStudioMode]);

  const projectOnlyCount = useMemo(
    () => scopedSkills.filter((s) => s.scope === "project").length,
    [scopedSkills],
  );
  const studioSharedCount = useMemo(
    () => skills.filter((s) => s.scope === "studio").length,
    [skills],
  );

  const inventoryBySkillId = useMemo(() => {
    const map: Record<string, ReturnType<typeof buildCapabilityToolInventory>> = {};
    for (const sk of scopedSkills) {
      map[sk.id] = buildCapabilityToolInventory(
        sk,
        readinessBySkillId[sk.id] ?? null,
        doctorReport,
      );
    }
    return map;
  }, [scopedSkills, readinessBySkillId, doctorReport]);

  const withToolsCount = useMemo(
    () =>
      scopedSkills.filter((sk) => {
        const inv = inventoryBySkillId[sk.id];
        return inv && inv.totalCount > 0;
      }).length,
    [scopedSkills, inventoryBySkillId],
  );

  const scopeAndEngineSkills = useMemo(() => {
    return scopedSkills.filter((sk) => {
      if (scopeFilter !== "all" && sk.scope !== scopeFilter) {
        return false;
      }
      if (engineFilter !== "all") {
        const engines = sk.engines ?? [];
        if (engines.length > 0 && !engines.includes(engineFilter)) {
          return false;
        }
      }
      if (roleFilter !== "all") {
        if (sk.ownerRole !== roleFilter) {
          return false;
        }
      }
      if (toolFilter !== "all") {
        const inv = inventoryBySkillId[sk.id];
        const hasTools = Boolean(inv && inv.totalCount > 0);
        if (toolFilter === "with_tools" && !hasTools) return false;
        if (toolFilter === "guidance_only" && hasTools) return false;
      }
      return true;
    });
  }, [
    scopedSkills,
    scopeFilter,
    engineFilter,
    roleFilter,
    toolFilter,
    inventoryBySkillId,
  ]);

  const categoryCounts = useMemo(() => {
    const counts: Record<CapabilityCategory, number> = {
      design: 0,
      art: 0,
      config: 0,
      engineering: 0,
      qa: 0,
      workflow: 0,
      general: 0,
    };
    for (const sk of scopeAndEngineSkills) {
      const cat = sk.category ?? "general";
      counts[cat] = (counts[cat] ?? 0) + 1;
    }
    return counts;
  }, [scopeAndEngineSkills]);

  const studioSlugSet = useMemo(() => {
    const set = new Set<string>();
    for (const sk of skills) {
      if (sk.scope === "studio") {
        set.add(sk.slug);
      }
    }
    return set;
  }, [skills]);

  const filteredSkills = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const matched = scopeAndEngineSkills.filter((sk) => {
      const cat = sk.category ?? "general";
      if (categoryFilter !== "all" && cat !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const catLabel = (CAPABILITY_CATEGORY_LABELS[cat] ?? "").toLowerCase();
      const inv = inventoryBySkillId[sk.id];
      const toolMatch = inv?.items.some(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.purpose.toLowerCase().includes(q),
      );
      return (
        sk.name.toLowerCase().includes(q) ||
        sk.slug.toLowerCase().includes(q) ||
        sk.description.toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q) ||
        catLabel.includes(q) ||
        Boolean(toolMatch) ||
        (sk.tags ?? []).some((tag) => tag.toLowerCase().includes(q)) ||
        (sk.preferredAgentId ?? "").toLowerCase().includes(q) ||
        (sk.license ?? "").toLowerCase().includes(q) ||
        (sk.upstream ?? "").toLowerCase().includes(q) ||
        (sk.engines ?? []).some(
          (e) =>
            e.toLowerCase().includes(q) ||
            (ENGINE_TYPE_LABELS[e] ?? "").toLowerCase().includes(q),
        ) ||
        (sk.taskTypes ?? []).some(
          (t) =>
            t.toLowerCase().includes(q) ||
            (TASK_TYPE_LABEL_MAP[t] ?? "").toLowerCase().includes(q),
        )
      );
    });

    return [...matched].sort((a, b) => {
      const aActive = (a.status ?? "active") === "active" ? 0 : 1;
      const bActive = (b.status ?? "active") === "active" ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;

      const aTier =
        (a.tags ?? []).includes("p0")
          ? 0
          : a.sourceKind === "builtin"
            ? 1
            : 2;
      const bTier =
        (b.tags ?? []).includes("p0")
          ? 0
          : b.sourceKind === "builtin"
            ? 1
            : 2;
      if (aTier !== bTier) return aTier - bTier;

      const catRankDiff =
        (CATEGORY_SORT_RANK[a.category ?? "general"] ?? 99) -
        (CATEGORY_SORT_RANK[b.category ?? "general"] ?? 99);
      if (catRankDiff !== 0) return catRankDiff;

      return a.slug.localeCompare(b.slug);
    });
  }, [scopeAndEngineSkills, categoryFilter, searchText, inventoryBySkillId]);

  const activeSkill = useMemo(() => {
    if (filteredSkills.length === 0) return null;
    if (selectedSkillId) {
      const found = filteredSkills.find((s) => s.id === selectedSkillId);
      if (found) return found;
    }
    return filteredSkills[0] ?? null;
  }, [filteredSkills, selectedSkillId]);

  // Hydrate full detail & L2 reference docs on demand for the selected capability
  useEffect(() => {
    if (!activeSkill) return;
    if (detailReferencesBySkillId[activeSkill.id] !== undefined) return;
    let cancelled = false;
    setLoadingDetailId(activeSkill.id);
    api
      .getSkillDetail(activeSkill.id)
      .then((res) => {
        if (cancelled) return;
        setDetailReferencesBySkillId((prev) => ({
          ...prev,
          [activeSkill.id]: res.references ?? [],
        }));
        if (res.readiness) {
          setReadinessBySkillId((prev) => ({
            ...prev,
            [activeSkill.id]: res.readiness,
          }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDetailReferencesBySkillId((prev) => ({
            ...prev,
            [activeSkill.id]: [],
          }));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDetailId((cur) => (cur === activeSkill.id ? null : cur));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeSkill?.id, detailReferencesBySkillId]);

  useEffect(() => {
    const firstAction = activeSkill?.cliSpec?.actions?.[0];
    setSelectedActionId(firstAction?.id ?? "");
    const defaults: Record<string, string | number | boolean> = {};
    for (const p of firstAction?.params ?? []) {
      if (p.defaultValue !== undefined && p.defaultValue !== null) {
        defaults[p.name] = p.defaultValue;
      }
    }
    setActionParams(defaults);
    setRunResult(null);
    setRunError(null);
    setExpandedRefs({});
  }, [activeSkill?.id]);

  const activeCliAction = useMemo(() => {
    const actions = activeSkill?.cliSpec?.actions ?? [];
    if (actions.length === 0) return null;
    return actions.find((a) => a.id === selectedActionId) ?? actions[0] ?? null;
  }, [activeSkill, selectedActionId]);

  const activeInventory = useMemo(() => {
    if (!activeSkill) return null;
    return (
      inventoryBySkillId[activeSkill.id] ??
      buildCapabilityToolInventory(
        activeSkill,
        readinessBySkillId[activeSkill.id] ?? null,
        doctorReport,
      )
    );
  }, [activeSkill, inventoryBySkillId, readinessBySkillId, doctorReport]);

  const activeReferences = activeSkill
    ? (detailReferencesBySkillId[activeSkill.id] ?? [])
    : [];

  const activeContentStats = useMemo(() => {
    if (!activeSkill) return null;
    return computeSkillContentStats(activeSkill.contentMd, activeReferences);
  }, [activeSkill, activeReferences]);

  const hasActiveFilters =
    engineFilter !== "all" ||
    roleFilter !== "all" ||
    toolFilter !== "all" ||
    categoryFilter !== "all" ||
    searchText.trim().length > 0 ||
    (!isStudioMode &&
      ((isProjectMode && scopeFilter !== "project") ||
        (!isProjectMode && scopeFilter !== "all")));

  const handleResetFilters = () => {
    setScopeFilter(isStudioMode ? "studio" : isProjectMode ? "project" : "all");
    setEngineFilter("all");
    setRoleFilter("all");
    setToolFilter("all");
    setCategoryFilter("all");
    setSearchText("");
  };

  const handleCopyText = (key: string, text: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopiedKey(key);
        window.setTimeout(() => {
          setCopiedKey((cur) => (cur === key ? null : cur));
        }, 1600);
      });
    }
  };

  const handleSelectAction = (actionId: string) => {
    setSelectedActionId(actionId);
    const nextAction = activeSkill?.cliSpec?.actions?.find((a) => a.id === actionId);
    const defaults: Record<string, string | number | boolean> = {};
    for (const p of nextAction?.params ?? []) {
      if (p.defaultValue !== undefined && p.defaultValue !== null) {
        defaults[p.name] = p.defaultValue;
      }
    }
    setActionParams(defaults);
    setRunResult(null);
    setRunError(null);
  };

  const handleRunCapabilityAction = async (approvedCost = false) => {
    if (!activeSkill || !activeCliAction) return;
    setRunningAction(true);
    setRunError(null);
    try {
      const res = await api.runCapabilityAction(activeSkill.slug, {
        actionId: activeCliAction.id,
        params: actionParams,
        projectId: effectiveProjectId ?? undefined,
        approvedCost,
      });
      setRunResult(res.result);
    } catch (err) {
      setRunError(err instanceof ApiError ? err.message : "运行能力工具失败");
    } finally {
      setRunningAction(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && editorOpen) {
        setEditorOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editorOpen]);

  const openCreateEditor = () => {
    setEditingSkill(null);
    setSlug("");
    setName("");
    setCategory("engineering");
    setScope(isStudioMode ? "studio" : effectiveProjectId ? "project" : "studio");
    setFormProjectId(effectiveProjectId ?? projects[0]?.id ?? "");
    setDescription("");
    setPreferredAgentId("");
    setEnginesRaw(activeProject?.engineType ?? "web");
    setTaskTypesRaw("");
    setLicenseInput("");
    setUpstreamInput("");
    setLocksRaw("");
    setToolsRaw("");
    setChecklistRaw("");
    setOutputsRaw("");
    setContentMd(
      "# 能力包规范\n\n## 工作要求\n- 给出清晰可核查的修改或产物。\n",
    );
    setErrorMsg(null);
    setEditorOpen(true);
  };

  const openEditEditor = (sk: Skill) => {
    setEditingSkill(sk);
    setSlug(sk.slug);
    setName(sk.name);
    setCategory(sk.category ?? "general");
    setScope(sk.scope);
    setFormProjectId(sk.projectId ?? "");
    setDescription(sk.description);
    setPreferredAgentId(sk.preferredAgentId ?? "");
    setEnginesRaw((sk.engines ?? []).join(", "));
    setTaskTypesRaw((sk.taskTypes ?? []).join(", "));
    setLicenseInput(sk.license ?? "");
    setUpstreamInput(sk.upstream ?? "");
    setLocksRaw(sk.requiredLocks.join(", "));
    setToolsRaw(sk.requiredTools.join(", "));
    setChecklistRaw((sk.checklist ?? []).join("\n"));
    setOutputsRaw((sk.expectedOutputs ?? []).join(", "));
    setContentMd(sk.contentMd);
    setErrorMsg(null);
    setEditorOpen(true);
  };

  const handleSaveSkill = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setBanner(null);

    const parsedEngines = enginesRaw
      .split(/[,，]/)
      .map((s) => s.trim().toLowerCase())
      .filter((s): s is ProjectEngineType =>
        ["web", "unity", "godot", "unreal", "custom"].includes(s),
      );
    const parsedTaskTypes = taskTypesRaw
      .split(/[,，]/)
      .map((s) => s.trim().toLowerCase())
      .filter((s): s is SchedulingTaskType => s in TASK_TYPE_LABEL_MAP);

    const payload = {
      slug: slug.trim(),
      name: name.trim(),
      description: description.trim(),
      category,
      preferredAgentId: preferredAgentId.trim() || null,
      engines: parsedEngines,
      taskTypes: parsedTaskTypes,
      license: licenseInput.trim() || null,
      upstream: upstreamInput.trim() || null,
      requiredLocks: locksRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      requiredTools: toolsRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      checklist: checklistRaw
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
      expectedOutputs: outputsRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      contentMd,
    };

    try {
      if (editingSkill) {
        await api.updateSkill(editingSkill.id, payload);
        setBanner(`能力包「${payload.name}」已更新`);
      } else {
        await api.createSkill({
          ...payload,
          scope,
          projectId: scope === "project" ? formProjectId : null,
        });
        setBanner(`能力包「${payload.name}」已创建`);
      }
      await refreshCatalog();
      setEditorOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "保存能力包失败");
    } finally {
      setSaving(false);
    }
  };

  const handleSyncLocal = async () => {
    const pid = effectiveProjectId ?? syncProjectId;
    if (!pid) {
      setErrorMsg("请先选择要同步本地技能的项目");
      return;
    }
    setSyncing(true);
    setErrorMsg(null);
    setBanner(null);
    try {
      const res = await api.syncLocalSkills(pid);
      await refreshCatalog();
      setBanner(
        `同步完成：扫描到 ${res.inspection.discoveredSkills.length} 个本地技能（新增 ${res.createdCount} 个，更新 ${res.updatedCount} 个）`,
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "同步本地技能失败");
    } finally {
      setSyncing(false);
    }
  };

  const handlePromote = async (sk: Skill) => {
    setErrorMsg(null);
    setBanner(null);
    try {
      await api.promoteSkill(sk.id);
      await refreshCatalog();
      setBanner(`已将「${sk.name}」升格至工作室通用能力库`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "升格共享失败");
    }
  };

  const handleToggleStatus = async (sk: Skill) => {
    const currentStatus: SkillStatus = sk.status ?? "active";
    const nextStatus: SkillStatus =
      currentStatus === "active" ? "deprecated" : "active";
    setTogglingStatusId(sk.id);
    setErrorMsg(null);
    setBanner(null);
    try {
      await api.setSkillStatus(sk.id, nextStatus);
      await refreshCatalog();
      setBanner(
        nextStatus === "active"
          ? `能力包「${sk.name}」已启用`
          : `能力包「${sk.name}」已停用（派单路由不再自动装载）`,
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "更新能力包状态失败");
    } finally {
      setTogglingStatusId(null);
    }
  };

  const handleDelete = async (sk: Skill) => {
    setErrorMsg(null);
    setBanner(null);
    try {
      await api.deleteSkill(sk.id);
      await refreshCatalog();
      if (selectedSkillId === sk.id) {
        setSelectedSkillId(null);
      }
      setBanner(`已删除能力包「${sk.name}」`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "删除失败");
    }
  };

  const renderStatusBadge = (status?: SkillStatus) => {
    const s: SkillStatus = status ?? "active";
    const cls =
      s === "deprecated"
        ? "gs-badge gs-badge-warning"
        : "gs-badge gs-badge-neutral";
    return (
      <span className={`${cls} px-1.5 py-0.5 text-[10.5px]`}>
        {SKILL_STATUS_LABEL[s]}
      </span>
    );
  };

  const renderSourceBadge = (sk: Skill) => {
    if (sk.sourceKind === "builtin") {
      return (
        <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]">
          <StudioIcon name="sparkles" size="xs" />
          <span>内置</span>
        </span>
      );
    }
    if (sk.sourceKind === "local_sync") {
      return (
        <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]">
          <StudioIcon name="folder-sync" size="xs" />
          <span>本地同步</span>
        </span>
      );
    }
    return (
      <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]">
        自定义
      </span>
    );
  };

  const headerTitle = isStudioMode
    ? "通用能力库"
    : effectiveProjectName
      ? `${effectiveProjectName} · 项目能力`
      : "能力库";

  const headerSubtitle = isStudioMode
    ? "跨项目复用的工作室级能力资产、可执行工具清单与完整规范；各项目派单时按引擎与任务活动自动装载。"
    : isProjectMode
      ? "仅归属当前项目的专属约定与本地同步能力；工作室共享能力已收口至左侧「工作室通用 · 通用能力库」。"
      : "浏览能力包完整规范、可执行工具清单与运行就绪状态，支持一键运行校验与产物预览。";

  const hostTools = doctorReport?.hostTools ?? [];
  const readyHostCount = hostTools.filter((t) => t.available).length;
  const visibleHostTools = doctorExpanded ? hostTools : hostTools.slice(0, 6);
  const secondaryFilterCount =
    (engineFilter !== "all" ? 1 : 0) +
    (roleFilter !== "all" ? 1 : 0) +
    (toolFilter !== "all" ? 1 : 0);
  const visibleCategories = CATEGORIES.filter(
    (cat) => (categoryCounts[cat] ?? 0) > 0 || categoryFilter === cat,
  );

  const isEmptyProjectOnly =
    isProjectMode && scopeFilter === "project" && projectOnlyCount === 0;

  return (
    <div
      data-testid="project-capabilities-view"
      data-view-mode={viewMode}
      className="gs-v2-cap-shell flex flex-1 min-h-0 flex-col w-full h-full overflow-hidden"
    >
      {/* 顶部页头：移动端阅读态自动隐藏以释放首屏，列表态保留单行搜索与横滑分类 */}
      <div
        className={`gs-wiki-header shrink-0 border-b px-3.5 py-2.5 lg:px-5 lg:py-3 space-y-2 lg:space-y-2.5 ${
          effectiveCapabilitiesPane === "reader" ? "hidden lg:block" : ""
        }`}
      >
        <div className="hidden lg:flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[16px] font-semibold tracking-[-0.02em] text-[var(--gs-text-strong)]">
                {headerTitle}
              </h1>
              <StudioHelpTip
                testId="capabilities-header-help"
                title={headerTitle}
                content={headerSubtitle}
              />
              <span className="gs-inspector-metric-pill">
                <span>
                  {isProjectMode && scopeFilter === "project"
                    ? `${projectOnlyCount} 项专属`
                    : `${scopedSkills.length} 项能力`}
                </span>
                {!isProjectMode && withToolsCount > 0 && (
                  <>
                    <span className="opacity-40">·</span>
                    <span>{withToolsCount} 项配备工具</span>
                  </>
                )}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {!isEmptyProjectOnly && hostTools.length > 0 && (
              <button
                type="button"
                data-testid="capabilities-doctor-pill"
                aria-expanded={doctorPanelOpen}
                title="查看本机 CLI 工具环境诊断详情"
                onClick={() => setDoctorPanelOpen((v) => !v)}
                className={`gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium tabular-nums transition ${
                  doctorPanelOpen
                    ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-hover)] text-[var(--gs-text)]"
                    : ""
                }`}
              >
                <StudioIcon name="cpu" size="xs" tone="muted" />
                <span>环境 {readyHostCount}/{hostTools.length}</span>
              </button>
            )}
            {isProjectMode && (
              <button
                type="button"
                data-testid="jump-to-global-capabilities-btn"
                onClick={() =>
                  setActiveTab("capabilities", { navigationMode: "drill" })
                }
                className="gs-btn-ghost inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium"
              >
                <StudioIcon name="blocks" size="xs" tone="muted" />
                <span>通用能力库 ({studioSharedCount})</span>
                <StudioIcon name="arrow-up-right" size="xs" tone="muted" />
              </button>
            )}
            {canManageCap && (
              <>
                {!effectiveProjectId && !isStudioMode && projects.length > 0 && (
                  <StudioSelect
                    ariaLabel="选择本地同步项目"
                    size="sm"
                    value={syncProjectId}
                    onChange={(next) => setSyncProjectId(next)}
                    options={projects.map((p) => ({
                      value: p.id,
                      label: p.name,
                    }))}
                  />
                )}
                {!isStudioMode && (
                  <button
                    type="button"
                    data-testid="sync-local-skills-button"
                    disabled={syncing || projects.length === 0}
                    onClick={() => void handleSyncLocal()}
                    className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium disabled:opacity-45"
                  >
                    <StudioIcon
                      name={syncing ? "loader" : "folder-sync"}
                      size="xs"
                      spin={syncing}
                    />
                    <span>{syncing ? "扫描导入中…" : "同步本地"}</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="new-capability-button"
                  onClick={openCreateEditor}
                  className="gs-btn-primary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
                >
                  <StudioIcon name="plus" size="xs" />
                  <span>{isProjectMode ? "新建项目能力" : "新建能力包"}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* 主工具栏：移动端搜索置顶 + 分类单行横滑；桌面维持原双簇分布 */}
        {!isEmptyProjectOnly && (
          <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-2">
            <div className="flex flex-nowrap lg:flex-wrap items-center gap-2 min-w-0 order-2 lg:order-1">
              <div className="gs-wiki-category-tray flex flex-nowrap overflow-x-auto gs-mobile-pill-rail w-full lg:w-auto lg:inline-flex lg:flex-wrap items-center gap-0.5 rounded-xl text-[11.5px]">
                <button
                  type="button"
                  data-testid="cap-category-filter-all"
                  data-active={categoryFilter === "all" ? "true" : "false"}
                  onClick={() => setCategoryFilter("all")}
                  className="gs-wiki-category-tab inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 lg:py-1 font-medium"
                >
                  <span>全部</span>
                  <span className="gs-wiki-count-badge">
                    {scopeAndEngineSkills.length}
                  </span>
                </button>
                {visibleCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    data-testid={`cap-category-filter-${cat}`}
                    data-active={categoryFilter === cat ? "true" : "false"}
                    onClick={() => setCategoryFilter(cat)}
                    className="gs-wiki-category-tab inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 lg:py-1 font-medium"
                  >
                    <span>{CAPABILITY_CATEGORY_LABELS[cat]}</span>
                    <span className="gs-wiki-count-badge">
                      {categoryCounts[cat] ?? 0}
                    </span>
                  </button>
                ))}
              </div>

              {!isStudioMode && (
                <button
                  type="button"
                  data-testid={
                    scopeFilter === "all"
                      ? "cap-scope-filter-project"
                      : "cap-scope-filter-all"
                  }
                  data-active={scopeFilter === "all" ? "true" : "false"}
                  onClick={() =>
                    setScopeFilter((prev) => (prev === "all" ? "project" : "all"))
                  }
                  className="hidden lg:inline-flex gs-wiki-pill items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium shrink-0"
                >
                  <span>
                    {scopeFilter === "all" ? "已含通用能力" : "包含通用能力"}
                  </span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0 w-full lg:w-auto order-1 lg:order-2">
              <div className="gs-wiki-search-shell relative flex flex-1 lg:w-56 items-center rounded-xl px-2.5">
                <StudioIcon name="search" size="xs" tone="muted" />
                <input
                  type="text"
                  data-testid="capabilities-search-input"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="搜索能力名称、工具或标签…"
                  className="w-full bg-transparent px-2 py-1.5 sm:py-1 text-base sm:text-xs text-[var(--gs-text)] placeholder:gs-text-muted focus:outline-none"
                />
                {searchText && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setSearchText("")}
                    className="gs-text-muted hover:text-[var(--gs-text)] transition"
                  >
                    <StudioIcon name="close" size="xs" />
                  </button>
                )}
              </div>

              <button
                type="button"
                data-testid="capabilities-filter-trigger"
                aria-expanded={filtersPopoverOpen}
                onClick={() => setFiltersPopoverOpen((v) => !v)}
                className={`gs-btn-ghost inline-flex h-8 lg:h-7 items-center gap-1 rounded-xl border px-2.5 text-[11px] font-medium shrink-0 transition ${
                  filtersPopoverOpen || secondaryFilterCount > 0
                    ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-hover)] text-[var(--gs-text)]"
                    : ""
                }`}
              >
                <StudioIcon name="sliders" size="xs" />
                <span>筛选</span>
                {secondaryFilterCount > 0 && (
                  <span className="gs-badge gs-badge-neutral px-1 py-0 text-[9.5px] tabular-nums">
                    {secondaryFilterCount}
                  </span>
                )}
              </button>

              {hasActiveFilters && (
                <button
                  type="button"
                  data-testid="cap-reset-filters-btn"
                  onClick={handleResetFilters}
                  className="gs-text-muted hover:text-[var(--gs-text)] inline-flex items-center gap-1 text-[11px] shrink-0 transition"
                >
                  <span>重置</span>
                </button>
              )}

              <div className="lg:hidden shrink-0">
                <MobileActionOverflowMenu
                  testId="capabilities-mobile-list-more-actions"
                  ariaLabel="能力库操作"
                  items={((): MobileOverflowActionItem[] => {
                    const list: MobileOverflowActionItem[] = [];
                    if (hostTools.length > 0) {
                      list.push({
                        id: "doctor",
                        label: `环境诊断 (${readyHostCount}/${hostTools.length})`,
                        icon: "cpu",
                        onClick: () => setDoctorPanelOpen((v) => !v),
                      });
                    }
                    if (!isStudioMode) {
                      list.push({
                        id: "scope-toggle",
                        label:
                          scopeFilter === "all"
                            ? "仅看项目专属能力"
                            : "包含工作室通用能力",
                        icon: "layers",
                        onClick: () =>
                          setScopeFilter((prev) =>
                            prev === "all" ? "project" : "all",
                          ),
                      });
                    }
                    if (isProjectMode) {
                      list.push({
                        id: "global-caps",
                        label: `通用能力库 (${studioSharedCount})`,
                        icon: "blocks",
                        onClick: () =>
                          setActiveTab("capabilities", { navigationMode: "drill" }),
                      });
                    }
                    if (canManageCap) {
                      if (!isStudioMode) {
                        list.push({
                          id: "sync-local",
                          label: syncing ? "扫描导入中…" : "同步本地能力",
                          icon: "folder-sync",
                          dividerBefore: list.length > 0,
                          disabled: syncing || projects.length === 0,
                          onClick: () => void handleSyncLocal(),
                        });
                      }
                      list.push({
                        id: "new-cap",
                        label: isProjectMode ? "新建项目能力" : "新建能力包",
                        icon: "plus",
                        dividerBefore: isStudioMode && list.length > 0,
                        onClick: openCreateEditor,
                      });
                    }
                    return list;
                  })()}
                />
              </div>
            </div>
          </div>
        )}

        {/* 按需展开的次级多维筛选抽屉（引擎 / 角色 / 工具形态） */}
        {!isEmptyProjectOnly && filtersPopoverOpen && (
          <div
            data-testid="capabilities-secondary-filters"
            className="gs-ring-hairline gs-squircle flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-[var(--surface,var(--gs-surface-subtle))] px-3 py-2.5 text-[11px]"
          >
            <div className="inline-flex items-center gap-1.5">
              <span className="gs-text-muted font-medium">引擎</span>
              <div className="inline-flex flex-wrap items-center gap-1">
                {ENGINE_FILTER_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    data-testid={`cap-engine-filter-${opt.key}`}
                    data-active={engineFilter === opt.key ? "true" : "false"}
                    onClick={() => setEngineFilter(opt.key)}
                    className="gs-wiki-pill rounded-full px-2 py-0.5 font-medium"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5">
              <span className="gs-text-muted font-medium">角色</span>
              <div className="inline-flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  data-testid="cap-role-filter-all"
                  data-active={roleFilter === "all" ? "true" : "false"}
                  onClick={() => setRoleFilter("all")}
                  className="gs-wiki-pill rounded-full px-2 py-0.5 font-medium"
                >
                  全部角色
                </button>
                {CAPABILITY_OWNER_ROLE_META.map((role) => (
                  <button
                    key={role.id}
                    type="button"
                    data-testid={`cap-role-filter-${role.id}`}
                    data-active={roleFilter === role.id ? "true" : "false"}
                    onClick={() => setRoleFilter(role.id)}
                    className="gs-wiki-pill rounded-full px-2 py-0.5 font-medium"
                  >
                    {role.shortLabel}
                  </button>
                ))}
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5">
              <span className="gs-text-muted font-medium">工具</span>
              <div className="inline-flex items-center gap-1">
                {TOOL_FILTER_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    data-testid={`cap-tool-filter-${opt.key}`}
                    data-active={toolFilter === opt.key ? "true" : "false"}
                    onClick={() => setToolFilter(opt.key)}
                    className="gs-wiki-pill rounded-full px-2 py-0.5 font-medium"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 按需展开的本机工具环境诊断面板（默认折叠进右上角环境胶囊） */}
        {!isEmptyProjectOnly && doctorPanelOpen && hostTools.length > 0 && (
          <div
            data-testid="capability-doctor-strip"
            className="gs-ring-hairline gs-squircle flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl bg-[var(--surface,var(--gs-surface-subtle))] px-3 py-2 text-[11px]"
          >
            <span className="inline-flex items-center gap-1.5 gs-text-muted font-medium shrink-0">
              <StudioIcon name="cpu" size="xs" tone="muted" />
              <span>本机工具环境</span>
              <StudioHelpTip
                testId="capabilities-doctor-help"
                title={UI_HELP_COPY.capabilityEnvironment.title}
                content={UI_HELP_COPY.capabilityEnvironment.body}
              />
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {visibleHostTools.map((t) => (
                <span
                  key={t.id}
                  title={
                    t.available
                      ? `${t.name} ${t.version ?? ""} (${t.resolvedPath ?? ""})`
                      : t.installHint
                  }
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gs-hairline)] bg-[var(--gs-surface)] px-2 py-0.5 text-[10.5px] text-[var(--gs-text-secondary)]"
                >
                  {t.available && (
                    <StudioIcon name="check" size="xs" tone="muted" />
                  )}
                  <span>{t.name}</span>
                  <span className="gs-text-muted">
                    {t.available
                      ? t.version
                        ? t.version.split(" ")[0]
                        : "就绪"
                      : "自动降级"}
                  </span>
                </span>
              ))}
              {hostTools.length > 6 && (
                <button
                  type="button"
                  onClick={() => setDoctorExpanded((v) => !v)}
                  className="gs-text-muted hover:text-[var(--gs-text)] px-1.5 py-0.5 text-[10.5px] transition"
                >
                  {doctorExpanded ? "收起" : `展开全部 (${hostTools.length})`}
                </button>
              )}
            </div>
          </div>
        )}

        {banner && (
          <div className="gs-callout gs-callout-success rounded-xl px-3.5 py-2 text-xs">
            {banner}
          </div>
        )}
        {errorMsg && !editorOpen && (
          <div className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2 text-xs">
            {errorMsg}
          </div>
        )}
      </div>

      {/* 主体：左精炼概览目录 + 右完整详情与工具透明阅读区 */}
      {filteredSkills.length === 0 ? (
        <div className="flex-1 min-h-0 overflow-y-auto gs-scroll-pane p-6 flex items-center justify-center">
          <div className="gs-empty-state max-w-lg w-full space-y-3.5">
            <span className="gs-empty-medallion mx-auto">
              <StudioIcon name={isEmptyProjectOnly ? "sliders" : "blocks"} size="md" />
            </span>
            <div className="space-y-1.5">
              <div className="text-sm font-semibold text-[var(--gs-text)]">
                {isEmptyProjectOnly
                  ? "当前项目暂无专属能力包"
                  : scopedSkills.length === 0
                    ? "当前还没有可用能力包"
                    : "没有匹配当前筛选条件的能力包"}
              </div>
              <p className="text-xs gs-text-muted leading-relaxed">
                {isEmptyProjectOnly
                  ? `工作室已配备 ${studioSharedCount} 个通用能力包，归属在左侧「工作室通用 · 通用能力库」并会对本项目自动生效。你可以在此同步本项目的 .agents/skills，或新建仅适用于本项目的专属规范。`
                  : scopedSkills.length === 0
                    ? "可以同步仓库内的 .agents/skills 自动导入，或新建自定义能力包沉淀团队规范。"
                    : "尝试清除搜索词或重置引擎、角色与分类筛选。"}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {isEmptyProjectOnly && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setActiveTab("capabilities", { navigationMode: "drill" })
                    }
                    className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
                  >
                    <StudioIcon name="blocks" size="xs" />
                    <span>前往通用能力库 ({studioSharedCount})</span>
                  </button>
                  <button
                    type="button"
                    data-testid="project-show-inherited-capabilities-btn"
                    onClick={() => setScopeFilter("all")}
                    className="gs-btn-ghost rounded-xl border px-3 py-1.5 text-xs font-medium"
                  >
                    在此查看本项目生效的全部能力
                  </button>
                </>
              )}
              {!isEmptyProjectOnly && scopedSkills.length > 0 && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="gs-btn-ghost rounded-xl border px-3 py-1.5 text-xs font-medium"
                >
                  重置筛选
                </button>
              )}
              {canManageCap && !isStudioMode && (
                <button
                  type="button"
                  disabled={syncing || projects.length === 0}
                  onClick={() => void handleSyncLocal()}
                  className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium"
                >
                  <StudioIcon name="folder-sync" size="xs" />
                  <span>同步本地技能</span>
                </button>
              )}
              {canManageCap && !isEmptyProjectOnly && (
                <button
                  type="button"
                  onClick={openCreateEditor}
                  className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
                >
                  <StudioIcon name="plus" size="xs" />
                  <span>新建能力包</span>
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div
          data-testid="capabilities-split-wrap"
          data-mobile-pane={effectiveCapabilitiesPane}
          className="gs-split-grid-wrap flex-1 min-h-0 flex flex-col overflow-hidden"
        >
        <div className="gs-split-grid gs-split-grid-pane flex-1 min-h-0 overflow-hidden">
          {/* 左侧精炼概览目录：低噪克制，每项仅保留标题 + 简述 + 3 项关键信号 */}
          <div
            ref={listScrollRef}
            className={`gs-wiki-sidebar min-w-0 border-b lg:border-b-0 lg:border-r overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-2.5 space-y-1 ${
              effectiveCapabilitiesPane === "reader"
                ? "hidden lg:block"
                : "block"
            }`}
          >
            {(() => {
              const seenSlugs = new Set<string>();
              return filteredSkills.map((sk) => {
                const cat = sk.category ?? "general";
                const isSelected = activeSkill?.id === sk.id;
                const isDuplicateSlug = seenSlugs.has(sk.slug);
                seenSlugs.add(sk.slug);
                const isProjectOverride =
                  sk.scope === "project" && studioSlugSet.has(sk.slug);
                const inv = inventoryBySkillId[sk.id];
                const primaryEngineLabel =
                  sk.engines && sk.engines.length > 0
                    ? sk.engines
                        .slice(0, 2)
                        .map((eng) => ENGINE_TYPE_LABELS[eng] ?? eng)
                        .join(" / ")
                    : "通用引擎";
                const skillStatus: SkillStatus = sk.status ?? "active";

                return (
                  <button
                    key={sk.id}
                    type="button"
                    data-testid={
                      isDuplicateSlug
                        ? `capability-card-${sk.slug}-${sk.scope}`
                        : `capability-card-${sk.slug}`
                    }
                    data-selected={isSelected ? "true" : "false"}
                    onClick={() => handleSelectCapability(sk.id)}
                    title={resolveDisplaySkillTitle(sk)}
                    className="gs-cap-list-item flex w-full min-w-0 max-w-full flex-col items-stretch overflow-hidden rounded-xl px-3.5 py-3 text-left space-y-1.5"
                  >
                    <div className="flex w-full items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <div
                          title={resolveDisplaySkillTitle(sk)}
                          className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--gs-text)] truncate"
                        >
                          {resolveDisplaySkillTitle(sk)}
                        </div>
                        <div className="mt-0.5 flex w-full min-w-0 overflow-hidden items-center gap-1.5 text-[10.5px] gs-text-muted">
                          <span className="shrink-0">{CAPABILITY_CATEGORY_LABELS[cat]}</span>
                          {sk.ownerRole && (
                            <>
                              <span className="opacity-45 shrink-0">·</span>
                              <span className="min-w-0 truncate">
                                {OWNER_ROLE_LABEL_MAP[sk.ownerRole] ?? sk.ownerRole}
                              </span>
                            </>
                          )}
                          {sk.cuiSpec?.slashCommand && (
                            <>
                              <span className="opacity-45 shrink-0">·</span>
                              <span
                                title={sk.cuiSpec.slashCommand}
                                className="min-w-0 truncate font-mono text-[var(--gs-text-secondary)]"
                              >
                                {sk.cuiSpec.slashCommand}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      {!isStudioMode && (
                        <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px] shrink-0">
                          {sk.scope === "studio"
                            ? "通用"
                            : isProjectOverride
                              ? "项目覆盖"
                              : "专属"}
                        </span>
                      )}
                    </div>

                    {sk.description && (
                      <p className="w-full min-w-0 text-[11.5px] text-[var(--gs-text-secondary)] line-clamp-2 break-words [overflow-wrap:anywhere] leading-relaxed">
                        {sk.description}
                      </p>
                    )}

                    {/* 底部低噪元信息行：工具真实性 + 引擎 + 状态 */}
                    <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-1.5 pt-0.5 text-[10.5px]">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                        {inv && (
                          <span
                            className={`${badgeClassForTone(inv.badgeTone)} gs-badge-clamp px-1.5 py-0 text-[10px]`}
                          >
                            <StudioIcon
                              name={
                                inv.mode === "executable"
                                  ? "terminal"
                                  : inv.mode === "external_assisted"
                                    ? "wrench"
                                    : "file-text"
                              }
                              size="xs"
                            />
                            <span>{inv.badgeLabel}</span>
                          </span>
                        )}
                        <span className="gs-text-muted truncate">
                          {primaryEngineLabel}
                        </span>
                      </div>

                      <span className="inline-flex items-center gap-1 gs-text-muted shrink-0">
                        {skillStatus === "deprecated" && (
                          <span className="gs-dot gs-dot-warning h-1.5 w-1.5" />
                        )}
                        <span>{SKILL_STATUS_LABEL[skillStatus]}</span>
                      </span>
                    </div>
                  </button>
                );
              });
            })()}
          </div>

          {/* 右侧沉浸式完整详情阅读器：完整规范 + 统一工具清单 + 可交互运行台 + L2 深度参考全文 */}
          <div
            ref={detailScrollRef}
            className={`min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-3.5 sm:p-6 ${
              effectiveCapabilitiesPane === "list"
                ? "hidden lg:block"
                : "block"
            }`}
          >
            <div className="gs-mobile-reader-bar mb-3 flex items-center justify-between gap-2 pb-2.5 border-b lg:hidden">
              <button
                type="button"
                data-testid="capabilities-mobile-back-to-list"
                onClick={handleBackToCapabilitiesList}
                className="gs-btn-ghost inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium shrink-0"
              >
                <StudioIcon name="arrow-left" size="sm" />
                <span>能力列表</span>
              </button>
              {canManageCap && activeSkill && (
                <MobileActionOverflowMenu
                  testId="capabilities-mobile-more-actions"
                  ariaLabel="能力更多操作"
                  items={[
                    {
                      id: "toggle-status",
                      label:
                        (activeSkill.status ?? "active") === "active"
                          ? "停用能力"
                          : "启用能力",
                      icon: "check-circle",
                      disabled: togglingStatusId === activeSkill.id,
                      onClick: () => void handleToggleStatus(activeSkill),
                    },
                    ...(activeSkill.scope === "project"
                      ? [
                          {
                            id: "promote",
                            label: "升格为通用能力",
                            icon: "arrow-up-right" as const,
                            onClick: () => void handlePromote(activeSkill),
                          },
                        ]
                      : []),
                    {
                      id: "edit",
                      label: "编辑能力包",
                      icon: "edit",
                      onClick: () => openEditEditor(activeSkill),
                    },
                    {
                      id: "delete",
                      label: "删除能力包",
                      icon: "trash",
                      tone: "danger",
                      dividerBefore: true,
                      onClick: () => void handleDelete(activeSkill),
                    },
                  ]}
                />
              )}
            </div>
            {activeSkill && activeInventory && (
              <div
                data-testid="capability-detail-pane"
                className="mx-auto max-w-4xl min-w-0 space-y-4 lg:space-y-5"
              >
                <div className="gs-doc-surface py-1 space-y-5 lg:space-y-6 min-w-0">
                  {/* 1. 顶部能力身份与核心操作（移动端标题置顶，桌面保持原序） */}
                  <div className="space-y-3 pb-4 lg:pb-5 border-b border-[var(--gs-hairline)] min-w-0">
                    <div className="flex flex-wrap items-start justify-between gap-3 min-w-0">
                      <div className="flex flex-col gap-2 min-w-0 max-w-full flex-1">
                        <div className="order-2 lg:order-1 flex flex-wrap items-center gap-1.5">
                          <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]">
                            {
                              CAPABILITY_CATEGORY_LABELS[
                                activeSkill.category ?? "general"
                              ]
                            }
                          </span>
                          {activeSkill.ownerRole && (
                            <span className="hidden sm:inline-flex gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]">
                              {OWNER_ROLE_LABEL_MAP[activeSkill.ownerRole] ??
                                activeSkill.ownerRole}
                            </span>
                          )}
                          {activeSkill.engineRole && (
                            <span className="hidden sm:inline-flex gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]">
                              {ENGINE_ROLE_LABEL_MAP[activeSkill.engineRole] ??
                                activeSkill.engineRole}
                            </span>
                          )}
                          <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]">
                            {activeSkill.scope === "studio"
                              ? "工作室通用"
                              : "项目专属"}
                          </span>
                          <span className="hidden sm:inline-flex">
                            {renderSourceBadge(activeSkill)}
                          </span>
                          {renderStatusBadge(activeSkill.status)}
                        </div>

                        <h2 className="order-1 lg:order-2 min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-[18px] lg:text-[20px] font-semibold tracking-[-0.02em] text-[var(--gs-text)] leading-snug">
                          {resolveDisplaySkillTitle(activeSkill)}
                        </h2>

                        <div className="order-3 flex flex-wrap items-center gap-2 font-mono text-[11px] gs-text-muted min-w-0">
                          <span className="min-w-0 break-all">
                            {activeSkill.slug} · v{activeSkill.version}
                          </span>
                          {activeSkill.cuiSpec?.slashCommand && (
                            <span className="inline-flex items-center gap-1 max-w-full">
                              <span className="max-w-full break-all rounded-md bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[var(--gs-text-strong)]">
                                对话指令 {activeSkill.cuiSpec.slashCommand}
                              </span>
                              <StudioHelpTip
                                testId="capabilities-cui-help"
                                title={UI_HELP_COPY.cuiCommand.title}
                                content={UI_HELP_COPY.cuiCommand.body}
                              />
                            </span>
                          )}
                          {activeSkill.sourcePath && (
                            <span className="hidden sm:inline break-all">
                              · {activeSkill.sourcePath}
                            </span>
                          )}
                        </div>
                      </div>

                      {canManageCap && (
                        <div className="hidden lg:flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            data-testid="toggle-skill-status-button"
                            disabled={togglingStatusId === activeSkill.id}
                            onClick={() => void handleToggleStatus(activeSkill)}
                            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50"
                          >
                            <span>
                              {(activeSkill.status ?? "active") === "active"
                                ? "停用"
                                : "启用"}
                            </span>
                          </button>
                          {activeSkill.scope === "project" && (
                            <button
                              type="button"
                              onClick={() => void handlePromote(activeSkill)}
                              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
                            >
                              <StudioIcon name="arrow-up-right" size="xs" />
                              <span>升格通用</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditEditor(activeSkill)}
                            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
                          >
                            <StudioIcon name="edit" size="xs" />
                            <span>编辑</span>
                          </button>
                          <button
                            type="button"
                            aria-label={`删除能力包 ${activeSkill.name}`}
                            onClick={() => void handleDelete(activeSkill)}
                            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs gs-status-text-danger"
                          >
                            <StudioIcon name="trash" size="xs" />
                          </button>
                        </div>
                      )}
                    </div>

                    {activeSkill.description && (
                      <p className="text-[13px] text-[var(--gs-text-secondary)] leading-relaxed">
                        {activeSkill.description}
                      </p>
                    )}

                    {/* 紧凑结构化属性条（替代 6 个冗杂灰色方块） */}
                    <div className="gs-cap-meta-strip gs-ring-hairline gs-squircle rounded-xl px-3.5 py-2.5 grid gap-x-5 gap-y-2 sm:grid-cols-2 lg:grid-cols-3 text-[12px]">
                      <div className="min-w-0">
                        <span className="gs-text-muted">适用引擎：</span>
                        <span className="inline-flex flex-wrap items-center gap-x-1 font-medium text-[var(--gs-text)]">
                          {activeSkill.engines && activeSkill.engines.length > 0
                            ? activeSkill.engines.map((e, i) => (
                                <span key={e} className="whitespace-nowrap">
                                  {i > 0 && <span className="mr-1 gs-text-muted">/</span>}
                                  {ENGINE_TYPE_LABELS[e] ?? e}
                                </span>
                              ))
                            : "全引擎通用"}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <span className="gs-text-muted">任务类型：</span>
                        <span className="font-medium text-[var(--gs-text)]">
                          {activeSkill.taskTypes && activeSkill.taskTypes.length > 0
                            ? activeSkill.taskTypes
                                .map((t) => TASK_TYPE_LABEL_MAP[t] ?? t)
                                .join("、")
                            : "自动匹配"}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <span className="gs-text-muted">执行器与并发：</span>
                        <span className="inline-flex flex-wrap items-center gap-1 font-medium text-[var(--gs-text)]">
                          <span>
                            {activeSkill.preferredAgentId || "自动路由"}
                            {activeSkill.requiredLocks.length > 0
                              ? ` · 锁(${activeSkill.requiredLocks.join(", ")})`
                              : " · 可并发"}
                          </span>
                          {activeSkill.requiredLocks.length > 0 && (
                            <StudioHelpTip
                              testId="capabilities-lock-help"
                              title={UI_HELP_COPY.capabilityLock.title}
                              content={UI_HELP_COPY.capabilityLock.body}
                            />
                          )}
                        </span>
                      </div>
                      <div className="min-w-0 sm:col-span-2 lg:col-span-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 pt-1 border-t border-[var(--gs-hairline)]">
                        <div>
                          <span className="gs-text-muted">协议：</span>
                          <span className="font-mono text-[11px] font-medium text-[var(--gs-text)]">
                            {activeSkill.license || "项目自有 / 未声明"}
                          </span>
                        </div>
                        {activeSkill.upstream && (
                          <div className="min-w-0">
                            <span className="gs-text-muted">来源与参考：</span>
                            <span className="text-[var(--gs-text-secondary)] break-words">
                              {activeSkill.upstream}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 2. 工具清单与真实可用性（核心信任模块） */}
                  <section
                    data-testid="capability-tools-inventory"
                    className="space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-[14px] font-semibold text-[var(--gs-text)] inline-flex items-center gap-1.5">
                            <StudioIcon
                              name={
                                activeInventory.mode === "executable"
                                  ? "terminal"
                                  : activeInventory.mode === "external_assisted"
                                    ? "wrench"
                                    : "shield-check"
                              }
                              size="sm"
                              tone="muted"
                            />
                            <span>工具清单与真实可用性</span>
                          </h3>
                          <span
                            className={`${badgeClassForTone(activeInventory.badgeTone)} px-2 py-0.5 text-[10.5px]`}
                          >
                            {activeInventory.modeLabel}
                          </span>
                          {(() => {
                            const report = readinessBySkillId[activeSkill.id];
                            if (!report) return null;
                            const badgeCls =
                              report.overallStatus === "missing_required"
                                ? "gs-badge gs-badge-warning"
                                : "gs-badge gs-badge-neutral";
                            const badgeText =
                              report.overallStatus === "missing_required"
                                ? "缺少必需工具"
                                : report.overallStatus === "fallback"
                                  ? "平滑降级可用"
                                  : "开箱已就绪";
                            return (
                              <span
                                data-testid="capability-readiness-panel"
                                className={`${badgeCls} px-2 py-0.5 text-[10.5px]`}
                              >
                                {badgeText}
                              </span>
                            );
                          })()}
                        </div>
                        <p className="text-[12px] text-[var(--gs-text-secondary)] leading-relaxed">
                          {activeInventory.summary}
                        </p>
                      </div>
                    </div>

                    {activeInventory.items.length === 0 ? (
                      <div className="gs-doc-entry py-1 text-xs flex items-center gap-1.5">
                        <span className="font-medium text-[var(--gs-text)]">
                          当前能力无绑定外部或脚本工具
                        </span>
                        <StudioHelpTip
                          testId="capabilities-pure-spec-help"
                          title={UI_HELP_COPY.capabilityPureSpec.title}
                          content={UI_HELP_COPY.capabilityPureSpec.body}
                        />
                      </div>
                    ) : (
                      <div className="gs-doc-entry-list space-y-3">
                        {activeInventory.items.map((tool) => {
                          const isSelectedRunnerAction =
                            tool.runnable &&
                            activeCliAction?.id === tool.actionId;
                          return (
                            <div
                              key={tool.id}
                              data-testid={`capability-tool-item-${tool.id}`}
                              data-active={isSelectedRunnerAction ? "true" : "false"}
                              className="gs-doc-entry py-1 space-y-2 text-xs"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                  <span className="font-semibold text-[12.5px] text-[var(--gs-text)]">
                                    {tool.name}
                                  </span>
                                  <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                                    {tool.categoryLabel}
                                  </span>
                                  <span
                                    className={`${badgeClassForTone(tool.statusTone)} px-1.5 py-0 text-[10px]`}
                                  >
                                    {tool.statusLabel}
                                  </span>
                                </div>

                                {tool.runnable && tool.actionId && (
                                  <button
                                    type="button"
                                    onClick={() => handleSelectAction(tool.actionId!)}
                                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                                      isSelectedRunnerAction
                                        ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text)]"
                                        : "gs-btn-ghost"
                                    }`}
                                  >
                                    <StudioIcon name="play" size="xs" />
                                    <span>
                                      {isSelectedRunnerAction
                                        ? "已在下方运行台选中"
                                        : "在运行台打开"}
                                    </span>
                                  </button>
                                )}
                              </div>

                              <p className="text-[12px] text-[var(--gs-text-secondary)] leading-relaxed">
                                <span className="gs-text-muted font-medium">用途：</span>
                                {tool.purpose}
                              </p>

                              {(tool.paramsSummary || tool.outputsSummary) && (
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] gs-text-muted">
                                  {tool.paramsSummary && (
                                    <span>
                                      <strong className="font-medium text-[var(--gs-text-secondary)]">
                                        主要参数：
                                      </strong>
                                      {tool.paramsSummary}
                                    </span>
                                  )}
                                  {tool.outputsSummary && (
                                    <span>
                                      <strong className="font-medium text-[var(--gs-text-secondary)]">
                                        产出物：
                                      </strong>
                                      <span className="font-mono">
                                        {tool.outputsSummary}
                                      </span>
                                    </span>
                                  )}
                                </div>
                              )}

                              {tool.command && (
                                <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--gs-surface-subtle)] px-2.5 py-1.5">
                                  <code className="font-mono text-[10.5px] text-[var(--gs-text-secondary)] break-all">
                                    {tool.command}
                                  </code>
                                  <button
                                    type="button"
                                    aria-label={`复制 ${tool.name} 命令`}
                                    onClick={() =>
                                      handleCopyText(tool.id, tool.command!)
                                    }
                                    className="gs-icon-btn shrink-0 rounded-md p-1 gs-text-muted"
                                  >
                                    <StudioIcon
                                      name={copiedKey === tool.id ? "check" : "copy"}
                                      size="xs"
                                    />
                                  </button>
                                </div>
                              )}

                              {tool.fallbackHint && (
                                <div className="text-[11.5px] text-[var(--gs-text-secondary)] leading-relaxed flex flex-wrap items-center gap-1">
                                  <span className="gs-text-muted font-medium">
                                    平滑降级：
                                  </span>
                                  <span>{tool.fallbackHint}</span>
                                  <StudioHelpTip
                                    testId={`capability-degrade-help-${tool.id}`}
                                    title={UI_HELP_COPY.capabilityDegrade.title}
                                    content={UI_HELP_COPY.capabilityDegrade.body}
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* 交互式 CLI 快速运行台（仅对具备可直跑动作的能力展示） */}
                    {activeSkill.cliSpec &&
                      activeSkill.cliSpec.actions.length > 0 &&
                      activeCliAction && (
                        <div
                          data-testid="capability-quick-runner"
                          className="gs-doc-section space-y-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 font-semibold text-[var(--gs-text)]">
                              <StudioIcon name="play" size="sm" tone="muted" />
                              <span>交互运行台 · 实时试跑与产物预览</span>
                            </div>
                            {activeSkill.cuiSpec?.slashCommand && (
                              <span className="gs-badge gs-badge-neutral font-mono px-2 py-0.5 text-[10.5px]">
                                CUI {activeSkill.cuiSpec.slashCommand}
                              </span>
                            )}
                          </div>

                          {activeSkill.cliSpec.actions.length > 1 && (
                            <div className="flex flex-wrap gap-1.5">
                              {activeSkill.cliSpec.actions.map((act) => (
                                <button
                                  key={act.id}
                                  type="button"
                                  onClick={() => handleSelectAction(act.id)}
                                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                                    activeCliAction.id === act.id
                                      ? "border-[var(--gs-accent)] bg-[var(--gs-surface)] text-[var(--gs-text)]"
                                      : "border-[var(--gs-hairline)] gs-text-muted hover:text-[var(--gs-text)]"
                                  }`}
                                >
                                  {act.label}
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="rounded-xl bg-[var(--gs-surface)] border border-[var(--gs-hairline)] p-3 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="font-medium text-[var(--gs-text)]">
                                {activeCliAction.label}
                              </div>
                              {activeCliAction.requiresApproval ===
                                "cost_estimate" && (
                                <span className="inline-flex items-center gap-1">
                                  <span className="gs-badge gs-badge-warning px-1.5 py-0.5 text-[10px]">
                                    Tier 3 · 需消费估价审批
                                  </span>
                                  <StudioHelpTip
                                    testId="capabilities-tier3-help"
                                    title={UI_HELP_COPY.capabilityTier3.title}
                                    content={UI_HELP_COPY.capabilityTier3.body}
                                  />
                                </span>
                              )}
                            </div>

                            {activeCliAction.params.length > 0 && (
                              <div className="grid gap-2.5 sm:grid-cols-2">
                                {activeCliAction.params.map((p) => (
                                  <div
                                    key={p.name}
                                    className="space-y-1 text-[11px]"
                                  >
                                    <span className="block gs-text-muted">
                                      {p.label}
                                    </span>
                                    {p.type === "enum" && p.options ? (
                                      <StudioSelect
                                        ariaLabel={p.label}
                                        size="sm"
                                        value={String(
                                          actionParams[p.name] ??
                                            p.defaultValue ??
                                            p.options[0] ??
                                            "",
                                        )}
                                        onChange={(next) =>
                                          setActionParams((prev) => ({
                                            ...prev,
                                            [p.name]: next,
                                          }))
                                        }
                                        className="w-full"
                                        options={p.options.map((opt) => ({
                                          value: opt,
                                          label: opt,
                                        }))}
                                      />
                                    ) : p.type === "boolean" ? (
                                      <input
                                        type="checkbox"
                                        aria-label={p.label}
                                        checked={Boolean(
                                          actionParams[p.name] ??
                                            p.defaultValue ??
                                            false,
                                        )}
                                        onChange={(e) =>
                                          setActionParams((prev) => ({
                                            ...prev,
                                            [p.name]: e.target.checked,
                                          }))
                                        }
                                        className="gs-checkbox"
                                      />
                                    ) : (
                                      <input
                                        aria-label={p.label}
                                        type={
                                          p.type === "number" ? "number" : "text"
                                        }
                                        value={String(actionParams[p.name] ?? "")}
                                        placeholder={p.placeholder ?? ""}
                                        onChange={(e) =>
                                          setActionParams((prev) => ({
                                            ...prev,
                                            [p.name]:
                                              p.type === "number"
                                                ? Number(e.target.value)
                                                : e.target.value,
                                          }))
                                        }
                                        className="gs-input w-full rounded-lg border px-2 py-1.5 text-xs"
                                      />
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}

                            <div className="flex items-center justify-end pt-1">
                              <button
                                type="button"
                                data-testid="capability-run-action-btn"
                                disabled={runningAction}
                                onClick={() => void handleRunCapabilityAction(false)}
                                className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
                              >
                                <StudioIcon
                                  name={runningAction ? "loader" : "play"}
                                  size="xs"
                                  spin={runningAction}
                                />
                                <span>
                                  {runningAction ? "运行工具中…" : "运行工具并预览"}
                                </span>
                              </button>
                            </div>
                          </div>

                          {runError && (
                            <div className="gs-callout gs-callout-danger rounded-lg px-2.5 py-1.5 text-[11px]">
                              {runError}
                            </div>
                          )}

                          {runResult && (
                            <CapabilityResultViewer
                              result={runResult}
                              onApproveCostAndRetry={() =>
                                void handleRunCapabilityAction(true)
                              }
                              onPinToInspector={() => {
                                setActiveCapabilityRun(runResult);
                                if (typeof openRightDockPane === "function") {
                                  openRightDockPane({
                                    kind: "capability_run",
                                    payload: { result: runResult },
                                  });
                                } else {
                                  openExecutionDrawer("report", null, null);
                                }
                              }}
                            />
                          )}
                        </div>
                      )}
                  </section>

                  {/* 3. 执行契约（验收检查清单 + 预期交付物） */}
                  {((activeSkill.checklist && activeSkill.checklist.length > 0) ||
                    (activeSkill.expectedOutputs &&
                      activeSkill.expectedOutputs.length > 0)) && (
                    <section className="gs-doc-section grid gap-4 sm:grid-cols-2">
                      {activeSkill.checklist &&
                        activeSkill.checklist.length > 0 && (
                          <div className="gs-doc-entry py-1 space-y-2.5 text-xs">
                            <div className="font-semibold text-[var(--gs-text-strong)] flex items-center gap-1.5">
                              <StudioIcon
                                name="check-circle"
                                size="sm"
                                tone="muted"
                              />
                              <span>强制验收检查清单</span>
                            </div>
                            <ul className="space-y-1.5 text-[var(--gs-text-secondary)]">
                              {activeSkill.checklist.map((item, i) => (
                                <li key={i} className="flex items-start gap-2">
                                  <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[var(--gs-text-muted)] shrink-0" />
                                  <span className="leading-relaxed">{item}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      {activeSkill.expectedOutputs &&
                        activeSkill.expectedOutputs.length > 0 && (
                          <div className="gs-doc-entry py-1 space-y-2.5 text-xs">
                            <div className="font-semibold text-[var(--gs-text-strong)] flex items-center gap-1.5">
                              <StudioIcon
                                name="file-text"
                                size="sm"
                                tone="muted"
                              />
                              <span>预期交付物</span>
                            </div>
                            <div className="flex flex-wrap gap-1.5 min-w-0">
                              {activeSkill.expectedOutputs.map((out, i) => (
                                <span
                                  key={i}
                                  className="max-w-full break-all rounded-md bg-[var(--gs-surface-subtle)] px-2 py-0.5 font-mono text-[11px] text-[var(--gs-text-secondary)]"
                                >
                                  {out}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                    </section>
                  )}

                  {/* 4. 完整能力规范正文（完整展示，永不截断） */}
                  <section
                    data-testid="capability-full-spec"
                    className="pt-4 border-t border-[var(--gs-hairline)] space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-[14px] font-semibold text-[var(--gs-text)] inline-flex items-center gap-1.5">
                          <StudioIcon name="book-open" size="sm" tone="muted" />
                          <span>完整能力规范正文</span>
                        </h3>
                        {activeContentStats && (
                          <span className="gs-inspector-metric-pill">
                            <span>{activeContentStats.charCount} 字</span>
                            {activeContentStats.sectionCount > 0 && (
                              <>
                                <span className="opacity-40">·</span>
                                <span>{activeContentStats.sectionCount} 节</span>
                              </>
                            )}
                          </span>
                        )}
                      </div>
                      {activeSkill.promptLayers && (
                        <span className="inline-flex items-center gap-1 text-[11px] gs-text-muted">
                          <span>L0 / L1</span>
                          {activeReferences.length > 0 && (
                            <span>/ L2 ({activeReferences.length})</span>
                          )}
                          <StudioHelpTip
                            testId="capabilities-layers-help"
                            title="分层装载 (L0 / L1 / L2)"
                            content="L0 摘要用于派单检索匹配，L1 规范正文按任务活动自动注入，L2 深度参考手册按需展开。"
                          />
                        </span>
                      )}
                    </div>

                    <div className="gs-doc-surface py-1 gs-selectable">
                      <MarkdownContent
                        content={activeSkill.contentMd}
                        className="gs-wiki-prose text-[13px]"
                        context={{
                          surface: "capability",
                          projectId: effectiveProjectId,
                        }}
                      />
                    </div>
                  </section>

                  {/* 5. L2 深度参考手册完整展开阅读区 */}
                  {(activeReferences.length > 0 ||
                    loadingDetailId === activeSkill.id) && (
                    <section
                      data-testid="capability-l2-references"
                      className="pt-4 border-t border-[var(--gs-hairline)] space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[14px] font-semibold text-[var(--gs-text-strong)] inline-flex items-center gap-1.5">
                          <StudioIcon name="layers" size="sm" tone="muted" />
                          <span>
                            L2 深度参考手册（{activeReferences.length} 份完整文档）
                          </span>
                        </h3>
                        {loadingDetailId === activeSkill.id && (
                          <span className="text-[11px] gs-text-muted inline-flex items-center gap-1">
                            <StudioIcon name="loader" size="xs" spin />
                            <span>加载参考文档…</span>
                          </span>
                        )}
                      </div>

                      <div className="divide-y divide-[var(--gs-hairline)]">
                        {activeReferences.map((refDoc, idx) => {
                          const isOpen = Boolean(expandedRefs[refDoc.path]);
                          return (
                            <div
                              key={refDoc.path}
                              className="overflow-hidden"
                            >
                              <button
                                type="button"
                                data-testid={`l2-ref-toggle-${idx}`}
                                aria-expanded={isOpen}
                                onClick={() =>
                                  setExpandedRefs((prev) => ({
                                    ...prev,
                                    [refDoc.path]: !prev[refDoc.path],
                                  }))
                                }
                                className="flex w-full items-center justify-between gap-3 px-1.5 py-2.5 text-left transition hover:bg-[var(--gs-surface-hover)]/45 rounded-lg"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="text-[12.5px] font-semibold text-[var(--gs-text-strong)] truncate">
                                    {refDoc.title}
                                  </div>
                                  <div className="min-w-0 truncate font-mono text-[10.5px] gs-text-muted mt-0.5">
                                    {refDoc.path} · {refDoc.charCount} 字
                                  </div>
                                </div>
                                <span className="inline-flex items-center gap-1 text-[11px] gs-text-muted shrink-0">
                                  <span>{isOpen ? "收起全文" : "展开阅读"}</span>
                                  <StudioIcon
                                    name="chevron-down"
                                    size="xs"
                                    className="gs-chevron-flip"
                                    data-open={isOpen ? "true" : "false"}
                                  />
                                </span>
                              </button>
                              {isOpen && (
                                <div className="border-t border-[var(--gs-hairline)] px-2 py-3 gs-selectable">
                                  <MarkdownContent
                                    content={refDoc.contentMd}
                                    className="gs-wiki-prose text-[12.5px]"
                                    context={{
                                      surface: "capability",
                                      projectId: effectiveProjectId,
                                      docPath: refDoc.path,
                                    }}
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        </div>
      )}

      {/* 新建 / 编辑能力包弹窗 */}
      {editorOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setEditorOpen(false);
            }
          }}
        >
          <div className="gs-surface-elevated w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border">
            <div className="flex items-center justify-between border-b border-[var(--gs-hairline)] px-5 py-3.5 shrink-0">
              <h2 className="text-sm font-semibold text-[var(--gs-text)]">
                {editingSkill ? `编辑能力包 · ${editingSkill.name}` : "新建能力包"}
              </h2>
              <button
                type="button"
                aria-label="关闭能力包编辑器"
                onClick={() => setEditorOpen(false)}
                className="gs-icon-btn rounded-lg p-1.5 gs-text-muted"
              >
                <StudioIcon name="close" size="md" />
              </button>
            </div>

            <form
              onSubmit={handleSaveSkill}
              className="flex-1 overflow-y-auto gs-scroll-pane p-5 space-y-3.5 text-xs"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium gs-text-secondary">
                    能力包名称 *
                  </span>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：Unity 编译与验证"
                    className="gs-input w-full rounded-xl border px-3 py-2"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium gs-text-secondary">
                    唯一 slug *
                  </span>
                  <input
                    type="text"
                    required
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    placeholder="unity-compile-verify"
                    className="gs-input w-full rounded-xl border px-3 py-2 font-mono"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <span className="text-[11px] font-medium gs-text-secondary">
                    能力分类
                  </span>
                  <StudioSelect
                    ariaLabel="能力分类"
                    value={category}
                    onChange={(next) =>
                      setCategory(next as CapabilityCategory)
                    }
                    className="w-full"
                    options={CATEGORIES.map((c) => ({
                      value: c,
                      label: CAPABILITY_CATEGORY_LABELS[c],
                    }))}
                  />
                </div>

                {!editingSkill && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-medium gs-text-secondary">
                      归属范围
                    </span>
                    <StudioSelect
                      ariaLabel="归属范围"
                      value={scope}
                      onChange={(next) => setScope(next as SkillScope)}
                      className="w-full"
                      options={[
                        { value: "studio", label: "工作室通用 (所有项目可用)" },
                        { value: "project", label: "项目专属" },
                      ]}
                    />
                  </div>
                )}

                {!editingSkill && scope === "project" && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-medium gs-text-secondary">
                      所属项目
                    </span>
                    <StudioSelect
                      ariaLabel="所属项目"
                      value={formProjectId}
                      onChange={(next) => setFormProjectId(next)}
                      className="w-full"
                      options={projects.map((p) => ({
                        value: p.id,
                        label: p.name,
                      }))}
                    />
                  </div>
                )}

                <label className="space-y-1">
                  <span className="text-[11px] font-medium gs-text-secondary">
                    推荐 CLI（留空自动路由）
                  </span>
                  <input
                    type="text"
                    value={preferredAgentId}
                    onChange={(e) => setPreferredAgentId(e.target.value)}
                    placeholder="claude / codex / opencode"
                    className="gs-input w-full rounded-xl border px-3 py-2"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] font-medium gs-text-secondary">
                  一句话简介
                </span>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="gs-input w-full rounded-xl border px-3 py-2"
                />
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium gs-text-secondary">
                    适用引擎（逗号分隔，留空通用）
                  </span>
                  <input
                    type="text"
                    value={enginesRaw}
                    onChange={(e) => setEnginesRaw(e.target.value)}
                    placeholder="web, unity, godot"
                    className="gs-input w-full rounded-xl border px-3 py-2 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium gs-text-secondary">
                    适用任务类型（逗号分隔）
                  </span>
                  <input
                    type="text"
                    value={taskTypesRaw}
                    onChange={(e) => setTaskTypesRaw(e.target.value)}
                    placeholder="design, frontend_ui, art_audio, qa_verify"
                    className="gs-input w-full rounded-xl border px-3 py-2 font-mono"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium gs-text-secondary">
                    开源协议（可选）
                  </span>
                  <input
                    type="text"
                    value={licenseInput}
                    onChange={(e) => setLicenseInput(e.target.value)}
                    placeholder="Apache-2.0 / MIT"
                    className="gs-input w-full rounded-xl border px-3 py-2"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium gs-text-secondary">
                    来源与借鉴参考（可选）
                  </span>
                  <input
                    type="text"
                    value={upstreamInput}
                    onChange={(e) => setUpstreamInput(e.target.value)}
                    placeholder="nexu-io/opengame, awesome-gamedev-agent-skills"
                    className="gs-input w-full rounded-xl border px-3 py-2"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium gs-text-secondary">
                    自动申请的独占锁（逗号分隔）
                  </span>
                  <input
                    type="text"
                    value={locksRaw}
                    onChange={(e) => setLocksRaw(e.target.value)}
                    placeholder="unity-editor, excel-config"
                    className="gs-input w-full rounded-xl border px-3 py-2"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium gs-text-secondary">
                    声明依赖工具（逗号分隔）
                  </span>
                  <input
                    type="text"
                    value={toolsRaw}
                    onChange={(e) => setToolsRaw(e.target.value)}
                    placeholder="unitycli, xlsx-cli"
                    className="gs-input w-full rounded-xl border px-3 py-2"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium gs-text-secondary">
                    检查清单（每行一条）
                  </span>
                  <textarea
                    rows={3}
                    value={checklistRaw}
                    onChange={(e) => setChecklistRaw(e.target.value)}
                    className="gs-input w-full rounded-xl border px-3 py-2"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium gs-text-secondary">
                    预期交付物（逗号分隔）
                  </span>
                  <textarea
                    rows={3}
                    value={outputsRaw}
                    onChange={(e) => setOutputsRaw(e.target.value)}
                    className="gs-input w-full rounded-xl border px-3 py-2"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] font-medium gs-text-secondary">
                  能力包完整指令规范 (Markdown) *
                </span>
                <textarea
                  rows={8}
                  required
                  value={contentMd}
                  onChange={(e) => setContentMd(e.target.value)}
                  className="gs-input w-full rounded-xl border px-3 py-2 font-mono"
                />
              </label>

              {errorMsg && (
                <div className="gs-callout gs-callout-danger rounded-xl px-3 py-2">
                  {errorMsg}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-[var(--gs-hairline)]">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="gs-btn-ghost rounded-xl border px-4 py-2 font-medium"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="gs-btn-primary rounded-xl px-5 py-2 font-semibold disabled:opacity-50"
                >
                  {saving ? "保存中…" : "保存能力包"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
