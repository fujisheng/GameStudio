import { createElement, lazy, type ComponentType, type ReactNode } from "react";
import type { StudioIconName } from "../components/icons";
import type { AutoSaveState } from "./settings-autosave";

/**
 * 设置中心信息架构（R7）：3 组 12 分类（偏好 / AI 与团队 / 扩展与系统）。
 * 保留「CLI 与模型」原位不动，保留「角色模板与协作」与「工作室成员」，
 * 历史深链 / 导航快照 / 搜索锚点通过 {@link normalizeSettingsSection} 与
 * {@link resolveSettingsSectionForAnchor} 无损兼容。
 */
export type SettingsGroupId = "preferences" | "agents" | "connections";

export type SettingsSection =
  | "general"
  | "appearance"
  | "account"
  | "models"
  | "dispatch"
  | "quotas"
  | "network"
  | "updates"
  | "plugins"
  | "templates"
  | "studio_members"
  | "channels";

/** 旧版（v0.7.0 及更早）分类 ID：仍可作为深链/快照输入，统一映射到 v3 分类。 */
export type LegacySettingsSection = "members" | "efficiency";

export const LEGACY_SETTINGS_SECTION_ALIASES: Readonly<
  Record<string, SettingsSection>
> = Object.freeze({
  members: "templates",
  member_templates: "templates",
  org_policy: "templates",
  efficiency: "quotas",
  "studio-members": "studio_members",
  studioMembers: "studio_members",
  org_channels: "channels",
  "org-channels": "channels",
  external_channels: "channels",
});

export interface SettingsSectionAutoSaveBridge {
  status: AutoSaveState["status"];
  error: string | null;
  retry?: () => void;
}

export interface SettingsSectionHeaderActions {
  desktop: ReactNode;
  mobile?: ReactNode;
}

export interface SettingsSectionComponentProps {
  highlightedAnchor: string | null;
  onNotice: (msg: string | null) => void;
  onError: (msg: string | null) => void;
  onNavigateSection: (section: SettingsSection, anchorId?: string | null) => void;
  onAutoSaveChange?: (state: SettingsSectionAutoSaveBridge) => void;
  onHeaderActionsChange?: (actions: SettingsSectionHeaderActions | null) => void;
}

export type SettingsSectionLoader = () => Promise<{
  default: ComponentType<SettingsSectionComponentProps>;
}>;

export interface SettingsSectionMeta {
  id: SettingsSection;
  groupId: SettingsGroupId;
  label: string;
  icon: StudioIconName;
  description: string;
  loadComponent: SettingsSectionLoader;
}

export interface SettingsGroupMeta {
  id: SettingsGroupId;
  label: string;
  sectionIds: ReadonlyArray<SettingsSection>;
}

export interface SettingsSearchEntry {
  id: string;
  title: string;
  description: string;
  sectionId: SettingsSection;
  anchorId: string;
  keywords: ReadonlyArray<string>;
}

export const SETTINGS_SECTIONS: ReadonlyArray<SettingsSectionMeta> = [
  {
    id: "general",
    groupId: "preferences",
    label: "通用",
    icon: "sliders",
    description: "语言、交互、通知与启动行为",
    loadComponent: () =>
      import("../components/settings/sections/GeneralSettingsSection").then(
        (m) => ({ default: m.GeneralSettingsSection }),
      ),
  },
  {
    id: "appearance",
    groupId: "preferences",
    label: "外观与字体",
    icon: "palette",
    description: "主题、调色板、字体与排版",
    loadComponent: () =>
      import("../components/settings/sections/AppearanceSettingsSection").then(
        (m) => ({ default: m.AppearanceSettingsSection }),
      ),
  },
  {
    id: "account",
    groupId: "preferences",
    label: "账户与安全",
    icon: "user-cog",
    description: "个人资料、头像、登录口令与会话控制",
    loadComponent: () =>
      import("../components/settings/sections/AccountSettingsSection").then(
        (m) => ({ default: m.AccountSettingsSection }),
      ),
  },
  {
    id: "models",
    groupId: "agents",
    label: "CLI 与模型",
    icon: "bot",
    description: "先选你要使用的模型，再在能力矩阵中配置各能力承担难度与偏好顺位（未选模型全站隐藏）",
    loadComponent: () =>
      import("../components/settings/sections/ModelsSettingsSection").then(
        (m) => ({ default: m.ModelsSettingsSection }),
      ),
  },
  {
    id: "dispatch",
    groupId: "agents",
    label: "调度与执行",
    icon: "git-branch",
    description: "总控如何拆解、并发、合入与自进化",
    loadComponent: () =>
      import("../components/settings/sections/DispatchSettingsSection").then(
        (m) => ({ default: m.DispatchSettingsSection }),
      ),
  },
  {
    id: "quotas",
    groupId: "agents",
    label: "额度与预算",
    icon: "activity",
    description: "订阅额度、冷却池、每日预算与回退容灾",
    loadComponent: () =>
      import("../components/settings/sections/QuotasSettingsSection").then(
        (m) => ({ default: m.QuotasSettingsSection }),
      ),
  },
  {
    id: "templates",
    groupId: "agents",
    label: "角色模板与协作",
    icon: "users",
    description: "角色模板库、新建项目默认团队、人设记忆与协作护栏",
    loadComponent: () =>
      import("../components/settings/sections/TemplatesSettingsSection").then(
        (m) => ({ default: m.TemplatesSettingsSection }),
      ),
  },
  {
    id: "studio_members",
    groupId: "agents",
    label: "工作室成员",
    icon: "network",
    description: "跨项目成员、角色与权限",
    loadComponent: () =>
      import("../components/settings/sections/StudioMembersSettingsSection").then(
        (m) => ({ default: m.StudioMembersSettingsSection }),
      ),
  },
  {
    id: "plugins",
    groupId: "connections",
    label: "插件与扩展",
    icon: "blocks",
    description: "工具、游戏预览与内容渲染插件统一管理",
    loadComponent: () =>
      import("../components/settings/sections/PluginsSettingsSection").then(
        (m) => ({ default: m.PluginsSettingsSection }),
      ),
  },
  {
    id: "channels",
    groupId: "connections",
    label: "外部渠道与桥接",
    icon: "link",
    description: "把日报与拍板推送到外部 / 调度 Orca Worker",
    loadComponent: () =>
      import("../components/settings/sections/ChannelsSettingsSection").then(
        (m) => ({ default: m.ChannelsSettingsSection }),
      ),
  },
  {
    id: "network",
    groupId: "connections",
    label: "网络与中转",
    icon: "smartphone",
    description: "局域网直连、外网中转与设备配对",
    loadComponent: () =>
      import("../components/settings/sections/NetworkSettingsSection").then(
        (m) => ({ default: m.NetworkSettingsSection }),
      ),
  },
  {
    id: "updates",
    groupId: "connections",
    label: "更新与维护",
    icon: "download",
    description: "版本、更新通道、镜像源与回滚维护",
    loadComponent: () =>
      import("../components/settings/sections/UpdatesSettingsSection").then(
        (m) => ({ default: m.UpdatesSettingsSection }),
      ),
  },
];

export const SETTINGS_GROUPS: ReadonlyArray<SettingsGroupMeta> = [
  {
    id: "preferences",
    label: "偏好",
    sectionIds: ["general", "appearance", "account"],
  },
  {
    id: "agents",
    label: "AI 与团队",
    sectionIds: ["models", "dispatch", "quotas", "templates", "studio_members"],
  },
  {
    id: "connections",
    label: "扩展与系统",
    sectionIds: ["plugins", "channels", "network", "updates"],
  },
];

export const SETTINGS_SECTION_BY_ID: Readonly<
  Record<SettingsSection, SettingsSectionMeta>
> = Object.fromEntries(
  SETTINGS_SECTIONS.map((item) => [item.id, item]),
) as Readonly<Record<SettingsSection, SettingsSectionMeta>>;

export const SETTINGS_GROUP_BY_ID: Readonly<
  Record<SettingsGroupId, SettingsGroupMeta>
> = Object.fromEntries(
  SETTINGS_GROUPS.map((item) => [item.id, item]),
) as Readonly<Record<SettingsGroupId, SettingsGroupMeta>>;

export const SETTINGS_SECTION_LABELS: Readonly<
  Record<SettingsSection, string>
> = Object.fromEntries(
  SETTINGS_SECTIONS.map((item) => [item.id, item.label]),
) as Readonly<Record<SettingsSection, string>>;

export const SERVER_CONFIG_SETTINGS_SECTIONS: ReadonlySet<SettingsSection> =
  new Set<SettingsSection>(["models", "templates", "dispatch", "quotas"]);

export function normalizeSettingsSection(raw: unknown): SettingsSection {
  if (typeof raw !== "string") {
    return "general";
  }
  const trimmed = raw.trim();
  if (trimmed in SETTINGS_SECTION_BY_ID) {
    return trimmed as SettingsSection;
  }
  const alias = LEGACY_SETTINGS_SECTION_ALIASES[trimmed];
  return alias ?? "general";
}

export const SETTINGS_SEARCH_INDEX: ReadonlyArray<SettingsSearchEntry> = [
  {
    id: "output-language",
    title: "回复语言（Agent 输出语言）",
    description: "统一约束总控、后台 Worker 与评审的自然语言输出",
    sectionId: "general",
    anchorId: "settings-output-language-section",
    keywords: ["输出语言", "回复语言", "语言", "language", "中文", "English", "日语"],
  },
  {
    id: "workspace-prefs",
    title: "交互与视图（快捷键 / 通知提醒）",
    description: "发送消息快捷键与待我拍板提醒设置",
    sectionId: "general",
    anchorId: "settings-workspace-section",
    keywords: ["快捷键", "发送", "enter", "提醒", "通知", "notification"],
  },
  {
    id: "rail-default-mode",
    title: "左侧导航栏默认状态",
    description: "控制冷启动时最左侧导航栏默认收起为图标轨还是展开显示名称",
    sectionId: "general",
    anchorId: "settings-workspace-section",
    keywords: ["左侧导航栏", "导航栏", "图标轨", "默认展开", "默认收起", "rail", "sidebar"],
  },
  {
    id: "onboarding-wizard",
    title: "启动引导（重新运行首次设置向导）",
    description: "重新检查账户安全、AI 运行环境、外观主题与首个项目配置",
    sectionId: "general",
    anchorId: "settings-onboarding-section",
    keywords: ["启动引导", "引导", "向导", "初始化", "新手", "onboarding", "wizard", "setup"],
  },
  {
    id: "startup-preference",
    title: "启动时打开（启动偏好）",
    description: "默认回到上次打开项目的「项目概览」，也可固定打开全局总览或恢复上次离开的位置",
    sectionId: "general",
    anchorId: "settings-startup-section",
    keywords: ["启动", "启动偏好", "启动时打开", "默认打开", "全局总览", "上次项目", "startup", "launch"],
  },
  {
    id: "appearance-theme",
    title: "主题与配色",
    description: "浅色 / 深色 / 跟随系统、Quiet 等 6 套精选调色板，其余预设主题（VS Code / GitHub / Catppuccin / Tokyo Night 等）收在「更多主题」",
    sectionId: "appearance",
    anchorId: "settings-appearance-section",
    keywords: [
      "主题",
      "外观",
      "深色",
      "浅色",
      "dark",
      "light",
      "调色板",
      "palette",
      "配色",
      "preview",
      "预览",
      "跟随系统",
      "system",
      "精选",
      "更多主题",
      "quiet",
      "vscode",
      "github",
      "catppuccin",
      "tokyo",
      "ayu",
      "gruvbox",
      "solarized",
      "dracula",
      "nord",
      "synthwave",
    ],
  },
  {
    id: "typography",
    title: "字体与排版",
    description: "界面、对话与代码三域独立字体、字号、行高及实时预览",
    sectionId: "appearance",
    anchorId: "settings-typography-section",
    keywords: ["字体", "排版", "字号", "行高", "等宽", "font", "typography", "mono"],
  },
  {
    id: "capability-matrix",
    title: "能力矩阵与模型选择",
    description: "勾选你要使用的模型，在二维能力矩阵中维护读文档、深度决策、编码、视觉、生图、生视频与自定义能力难度及偏好顺序",
    sectionId: "models",
    anchorId: "settings-capability-matrix-section",
    keywords: [
      "模型",
      "能力矩阵",
      "矩阵",
      "选模",
      "选择模型",
      "cli",
      "acp",
      "provider",
      "执行器",
      "探测",
      "读文档",
      "深度决策",
      "编码",
      "视觉",
      "vision",
      "生图",
      "image_generation",
      "生视频",
      "video_generation",
      "试测选模",
      "模拟器",
      "梯队",
      "回退",
      "matrix",
      "pool",
      "ladder",
      "reasoning",
      "coding",
      "effort",
      "推理强度",
      "默认推理强度",
    ],
  },
  {
    id: "global-dispatch-prefs",
    title: "全局调度偏好",
    description: "设置调度倾向（均衡推荐/质量优先/省流优先）、严格难度底线、向上借档、同款接力、429 短冷却与固定总控模型",
    sectionId: "models",
    anchorId: "settings-global-dispatch-prefs-section",
    keywords: [
      "调度偏好",
      "均衡推荐",
      "质量优先",
      "省流优先",
      "严格难度底线",
      "难度底线",
      "向上借档",
      "同 CLI",
      "跨 CLI",
      "429",
      "短冷却",
      "固定总控",
      "总控模型",
      "pinnedCoordinator",
      "bias",
      "preset",
      "strategy",
    ],
  },
  {
    id: "execution",
    title: "执行与容错（信任模式 / 并发 / 重试 / 超时）",
    description: "控制信任节奏、快路径调度、最大并发 Worker 数、失败重试与卡死超时",
    sectionId: "dispatch",
    anchorId: "settings-execution-section",
    keywords: ["信任模式", "并发", "重试", "超时", "卡死", "快路径", "fastpath", "trust", "timeout"],
  },
  {
    id: "collaboration",
    title: "跨 CLI 协作（会诊 / 接棒 / 盲审）",
    description: "开启跨 CLI 只读专家会诊、阶段专家接棒与分级合入异构盲审",
    sectionId: "dispatch",
    anchorId: "settings-collaboration-section",
    keywords: ["协作", "会诊", "接棒", "盲审", "分级", "review", "consult", "delegate"],
  },
  {
    id: "taste-profile",
    title: "工作室品味与软偏好（Taste Profile）",
    description: "管理注入到探索、执行与盲审阶段的审美、交互与工程习惯偏好（上限 15 条）",
    sectionId: "dispatch",
    anchorId: "settings-taste-profile-section",
    keywords: ["品味", "偏好", "taste", "审美", "记忆", "习惯"],
  },
  {
    id: "merge",
    title: "代码合入（合入方式 / 零冲突自动合入）",
    description: "设置分支保留或压缩提交策略，以及 L0 门禁全绿自动合入",
    sectionId: "dispatch",
    anchorId: "settings-merge-section",
    keywords: ["合入", "合并", "merge", "squash", "no_ff", "自动合入", "git"],
  },
  {
    id: "evolution",
    title: "系统自进化",
    description: "控制约束规则、能力包与脚本提案的审批或自动生效策略",
    sectionId: "dispatch",
    anchorId: "settings-evolution-section",
    keywords: ["自进化", "进化", "evolution", "提案"],
  },
  {
    id: "subscription-quota",
    title: "订阅额度",
    description: "追踪各 CLI 订阅剩余额度、重置周期并配置自定义周期上限",
    sectionId: "quotas",
    anchorId: "subscription-quota-config",
    keywords: ["订阅额度", "额度", "quota", "用量", "配额", "重置周期"],
  },
  {
    id: "quota-cooldowns",
    title: "限额冷却池",
    description: "查看当前处于限流或额度冷却中的订阅池并支持手动解除冷却",
    sectionId: "quotas",
    anchorId: "settings-quota-cooldowns-section",
    keywords: ["冷却池", "冷却", "重置冷却", "cooldown", "429", "限流"],
  },
  {
    id: "daily-budget",
    title: "预算控制（每日预算 USD）",
    description: "设置单日估计研发成本金额上限",
    sectionId: "quotas",
    anchorId: "settings-budget-section",
    keywords: ["预算", "每日预算", "成本", "budget", "usd", "费用"],
  },
  {
    id: "model-failover",
    title: "回退与容灾策略",
    description: "启用限额自动回退总开关与余量预警阈值（详细策略位于「CLI 与模型 → 全局调度偏好」）",
    sectionId: "quotas",
    anchorId: "settings-model-failover-section",
    keywords: [
      "容灾",
      "回退",
      "切换",
      "能力保护",
      "能力底线",
      "向上借档",
      "429",
      "限流",
      "余量预警",
      "failover",
      "fallback",
      "ladder",
      "梯队",
    ],
  },
  {
    id: "plugin-store",
    title: "插件与扩展（工具 / 预览 / 内容渲染）",
    description: "统一管理内置浏览器、游戏预览、Mermaid 图表、KaTeX 公式、音视频与代码高亮等全部插件，支持自定义注册",
    sectionId: "plugins",
    anchorId: "plugin-store",
    keywords: [
      "插件",
      "商店",
      "store",
      "plugin",
      "unity",
      "预览",
      "注册插件",
      "浏览器",
      "markdown",
      "渲染",
      "内容渲染",
      "内容渲染插件",
      "图表",
      "公式",
      "katex",
      "mermaid",
      "音视频",
      "代码高亮",
      "折叠块",
      "附件",
    ],
  },
  {
    id: "lan-devices",
    title: "局域网与设备",
    description: "连接通道切换、局域网 mDNS/UDP 发现及已授权移动设备管理",
    sectionId: "network",
    anchorId: "settings-lan-section",
    keywords: ["局域网", "设备", "配对", "lan", "mdns", "移动设备", "授权"],
  },
  {
    id: "relay",
    title: "外网中转（Relay）",
    description: "配置自建公网中转节点、共享密钥、重连与手机一次性配对码",
    sectionId: "network",
    anchorId: "settings-relay-section",
    keywords: ["中转", "外网", "relay", "隧道", "配对码", "公网"],
  },
  {
    id: "connect-info",
    title: "连接地址与客户端接入",
    description: "查看服务端接入地址、手动设置直连 URL 或粘贴外网配对串",
    sectionId: "network",
    anchorId: "settings-connect-info-section",
    keywords: ["连接地址", "直连", "配对串", "gsrelay", "url"],
  },
  {
    id: "updates-card",
    title: "版本与自动更新",
    description: "查看当前版本指纹、切换更新通道、检查更新、配置镜像源与版本回滚",
    sectionId: "updates",
    anchorId: "settings-updates-section",
    keywords: ["更新", "版本", "通道", "镜像", "github", "回滚", "update", "rollback"],
  },
  {
    id: "account-card",
    title: "当前账户与口令",
    description: "查看当前身份与角色权限，修改登录口令",
    sectionId: "account",
    anchorId: "settings-account-section",
    keywords: ["账户", "口令", "密码", "安全", "account", "password"],
  },
  {
    id: "account-avatar",
    title: "个人头像",
    description: "选择默认矢量头像预设、上传自定义图片或恢复默认头像",
    sectionId: "account",
    anchorId: "settings-avatar-section",
    keywords: [
      "头像",
      "avatar",
      "默认头像",
      "自定义头像",
      "上传头像",
      "个人资料",
      "profile",
    ],
  },
  {
    id: "session-card",
    title: "会话操作",
    description: "全量刷新工作区数据或安全退出当前登录会话",
    sectionId: "account",
    anchorId: "settings-session-section",
    keywords: ["刷新数据", "退出登录", "登出", "会话", "logout"],
  },
  {
    id: "org-channels-bridge",
    title: "外部渠道与 Orca 桥接",
    description: "配置 Webhook / Slack / 飞书 / Telegram 适配器与 gs org 桥接令牌",
    sectionId: "channels",
    anchorId: "settings-org-channels-section",
    keywords: ["webhook", "slack", "feishu", "telegram", "orca", "bridge", "gs org", "渠道", "桥接", "飞书"],
  },
  {
    id: "members-defaults",
    title: "新建项目默认团队预设",
    description: "设置新建项目默认团队预设（单人起步或空白）",
    sectionId: "templates",
    anchorId: "settings-members-templates-section",
    keywords: ["机器人", "成员", "模板", "团队", "默认", "bot", "member", "template", "总控"],
  },
  {
    id: "members-memory",
    title: "人设记忆与总控日报",
    description: "配置总控每日日报推送、记忆自动整理周期与人设档案镜像导出",
    sectionId: "templates",
    anchorId: "settings-members-memory-section",
    keywords: ["记忆", "人设", "日报", "整理", "memory", "persona", "digest", "镜像"],
  },
  {
    id: "members-guardrails",
    title: "协作规模、预算与安全护栏",
    description: "控制单项目机器人上限、汇报深度、预算护栏与高级协作护栏",
    sectionId: "templates",
    anchorId: "settings-members-guardrails-section",
    keywords: [
      "护栏",
      "深度",
      "上限",
      "预算",
      "token",
      "Token",
      "bot_daily_tokens",
      "防失控",
      "每日上限",
      "跨项目",
      "自动化",
      "cross project",
      "max depth",
      "guardrails",
      "budget",
      "多机器人",
    ],
  },
  {
    id: "member-templates-library",
    title: "角色模板库（卡片 / 编辑器）",
    description: "浏览内置与自定义角色模板，新建、编辑或删除机器人角色模板",
    sectionId: "templates",
    anchorId: "settings-member-templates-section",
    keywords: ["成员模板", "模板库", "角色", "人设", "template", "archetype", "编辑模板", "新建模板"],
  },
  {
    id: "studio-members",
    title: "工作室成员（跨项目成员 / 角色权限）",
    description: "管理跨项目共享的人类与机器人成员、角色与所属项目",
    sectionId: "studio_members",
    anchorId: "settings-studio-members-section",
    keywords: ["工作室成员", "跨项目", "成员", "角色", "权限", "邀请", "studio member", "directory"],
  },
  {
    id: "org-automations",
    title: "项目级自动化与成本护栏（按项目选择）",
    description: "选择可访问项目后管理该项目级定时 / 事件自动化与成本护栏（按项目生效）",
    sectionId: "dispatch",
    anchorId: "settings-org-automations-section",
    keywords: ["自动化", "定时", "automation", "成本护栏", "组织级", "项目选择器", "每日预算", "每月预算", "告警", "预算", "guardrail"],
  },
];

export interface SettingsSearchMatch extends SettingsSearchEntry {
  sectionLabel: string;
  groupLabel: string;
}

export function searchSettingsCatalog(rawQuery: string): SettingsSearchMatch[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return [];
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  const matches: SettingsSearchMatch[] = [];

  for (const entry of SETTINGS_SEARCH_INDEX) {
    const sectionMeta = SETTINGS_SECTION_BY_ID[entry.sectionId];
    const groupMeta = SETTINGS_GROUP_BY_ID[sectionMeta.groupId];
    const haystack = [
      entry.title,
      entry.description,
      sectionMeta.label,
      groupMeta.label,
      ...entry.keywords,
    ]
      .join(" ")
      .toLowerCase();

    if (tokens.every((token) => haystack.includes(token))) {
      matches.push({
        ...entry,
        sectionLabel: sectionMeta.label,
        groupLabel: groupMeta.label,
      });
    }
  }

  return matches;
}

/**
 * 根据设置锚点反查其所属分类（用于旧深链：例如 `openSettings("members", "settings-members-memory-section")`
 * 或 `openSettings("network", "settings-org-channels-section")` 在 v3 IA 下自动切换到正确分类）。
 */
const LEGACY_SETTINGS_ANCHOR_SECTIONS: Readonly<Record<string, SettingsSection>> =
  Object.freeze({
    "settings-markdown-plugins-section": "plugins",
    "settings-org-budget-link-section": "quotas",
  });

export function resolveSettingsSectionForAnchor(
  anchorId: string | null | undefined,
): SettingsSection | null {
  if (!anchorId) return null;
  const legacySection = LEGACY_SETTINGS_ANCHOR_SECTIONS[anchorId];
  if (legacySection) return legacySection;
  const entry = SETTINGS_SEARCH_INDEX.find((item) => item.anchorId === anchorId);
  return entry ? entry.sectionId : null;
}

interface PreloadableSettingsSectionEntry {
  Component: ComponentType<SettingsSectionComponentProps>;
  preload: () => Promise<void>;
}

function createPreloadableSettingsSection(
  loader: SettingsSectionLoader,
): PreloadableSettingsSectionEntry {
  let Resolved: ComponentType<SettingsSectionComponentProps> | null = null;
  let pending: Promise<{ default: ComponentType<SettingsSectionComponentProps> }> | null = null;
  const load = () => {
    if (!pending) {
      pending = loader()
        .then((mod) => {
          Resolved = mod.default;
          return mod;
        })
        .catch((err) => {
          pending = null;
          throw err;
        });
    }
    return pending;
  };
  const LazyInner = lazy(load);
  const Component: ComponentType<SettingsSectionComponentProps> = (props) =>
    Resolved ? createElement(Resolved, props) : createElement(LazyInner, props);
  return {
    Component,
    preload: () => load().then(() => undefined),
  };
}

const SETTINGS_SECTION_COMPONENT_ENTRIES = Object.fromEntries(
  SETTINGS_SECTIONS.map((meta) => [
    meta.id,
    createPreloadableSettingsSection(meta.loadComponent),
  ]),
) as Record<SettingsSection, PreloadableSettingsSectionEntry>;

export function getSettingsSectionComponent(
  sectionId: SettingsSection,
): ComponentType<SettingsSectionComponentProps> {
  return SETTINGS_SECTION_COMPONENT_ENTRIES[sectionId].Component;
}

export function preloadSettingsSection(sectionId: SettingsSection): Promise<void> {
  return SETTINGS_SECTION_COMPONENT_ENTRIES[sectionId].preload();
}

export async function preloadAllSettingsSections(): Promise<void> {
  await Promise.allSettled(
    SETTINGS_SECTIONS.map((meta) => preloadSettingsSection(meta.id)),
  );
}

if (typeof import.meta !== "undefined" && import.meta.env?.MODE === "test") {
  void preloadAllSettingsSections();
}
