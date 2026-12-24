import type { StudioIconName } from "../components/icons";

/**
 * UI v3 设置中心信息架构：4 组 12 分类（偏好 / 智能体 / 连接 / 工作室）。
 * 旧 3 组 10 分类中的 `members`（成员与机器人）迁移为工作室组的 `templates`（成员模板），
 * 旧深链 / 导航快照 / 搜索锚点通过 {@link normalizeSettingsSection} 与
 * {@link resolveSettingsSectionForAnchor} 无损兼容。
 */
export type SettingsGroupId = "preferences" | "agents" | "connections" | "studio";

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
  efficiency: "quotas",
  "studio-members": "studio_members",
  studioMembers: "studio_members",
  org_channels: "channels",
  "org-channels": "channels",
  external_channels: "channels",
});

export interface SettingsSectionMeta {
  id: SettingsSection;
  groupId: SettingsGroupId;
  label: string;
  icon: StudioIconName;
  description: string;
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
    description: "语言、交互与启动行为",
  },
  {
    id: "appearance",
    groupId: "preferences",
    label: "外观与字体",
    icon: "palette",
    description: "主题、调色板、字体与排版",
  },
  {
    id: "account",
    groupId: "preferences",
    label: "账户与安全",
    icon: "user-cog",
    description: "个人头像、登录口令与会话控制",
  },
  {
    id: "models",
    groupId: "agents",
    label: "CLI 与模型",
    icon: "bot",
    description: "执行器、模型目录与路由",
  },
  {
    id: "dispatch",
    groupId: "agents",
    label: "调度与自动化",
    icon: "git-branch",
    description: "总控如何拆解、并发与自我约束",
  },
  {
    id: "quotas",
    groupId: "agents",
    label: "额度与订阅",
    icon: "activity",
    description: "订阅额度、冷却池、预算与回退容灾",
  },
  {
    id: "network",
    groupId: "connections",
    label: "网络与中转",
    icon: "smartphone",
    description: "局域网直连、外网中转与设备配对",
  },
  {
    id: "updates",
    groupId: "connections",
    label: "更新与分发",
    icon: "download",
    description: "版本、更新渠道与移动端分发",
  },
  {
    id: "plugins",
    groupId: "connections",
    label: "插件与扩展",
    icon: "blocks",
    description: "扩展停靠栏、状态栏与内容渲染",
  },
  {
    id: "templates",
    groupId: "studio",
    label: "成员模板",
    icon: "users",
    description: "新建机器人时可直接套用；默认团队、人设记忆与协作护栏",
  },
  {
    id: "studio_members",
    groupId: "studio",
    label: "工作室成员",
    icon: "network",
    description: "跨项目成员、角色与权限",
  },
  {
    id: "channels",
    groupId: "studio",
    label: "外部渠道与桥接",
    icon: "link",
    description: "把日报与拍板推送到外部 / 调度 Orca Worker",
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
    label: "智能体",
    sectionIds: ["models", "dispatch", "quotas"],
  },
  {
    id: "connections",
    label: "连接",
    sectionIds: ["network", "updates", "plugins"],
  },
  {
    id: "studio",
    label: "工作室",
    sectionIds: ["templates", "studio_members", "channels"],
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
    title: "交互与视图（快捷键 / 专业视图 / 桌面提醒）",
    description: "发送消息快捷键、专业工程视图开关与待我拍板提醒",
    sectionId: "general",
    anchorId: "settings-workspace-section",
    keywords: ["快捷键", "发送", "enter", "专业工程视图", "pro", "提醒", "通知", "notification"],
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
    description: "默认回到上次打开项目的「项目看板」，也可固定打开全局总览或上次离开的位置",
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
    id: "dispatch-preset",
    title: "调度策略预设",
    description: "一键切换均衡推荐、质量优先、省流快速或自定义策略",
    sectionId: "models",
    anchorId: "settings-dispatch-preset-section",
    keywords: ["预设", "均衡推荐", "质量优先", "省流快速", "自定义", "preset", "strategy"],
  },
  {
    id: "cli-providers",
    title: "CLI 与模型能力目录",
    description: "探测本机 ACP CLI 能力徽章，查看或手动覆写模型能力标签、档位与启停状态",
    sectionId: "models",
    anchorId: "settings-cli-providers-section",
    keywords: [
      "cli",
      "acp",
      "provider",
      "执行器",
      "探测",
      "订阅",
      "能力目录",
      "视觉",
      "vision",
      "生图",
      "image_generation",
      "覆写",
      "模型",
      "档位",
      "推理强度",
      "effort",
    ],
  },
  {
    id: "capability-ladders",
    title: "能力档位梯队",
    description: "按深度决策、主力编码、轻量快速、视觉理解、图像生成维护首选与自动回退顺位",
    sectionId: "models",
    anchorId: "settings-capability-ladders-section",
    keywords: [
      "梯队",
      "能力梯队",
      "能力档位",
      "备选",
      "回退",
      "深度决策",
      "主力编码",
      "轻量快速",
      "视觉理解",
      "图像生成",
      "生图",
      "档位",
      "推理强度",
      "ladder",
      "pool",
      "fallback",
      "effort",
      "thinking",
    ],
  },
  {
    id: "activity-routing",
    title: "任务活动路由与调度模拟器",
    description: "为 8 类任务活动配置默认难度、允许 CLI 与首选偏置，并实时演练选模与跳过原因",
    sectionId: "models",
    anchorId: "settings-activity-routing-section",
    keywords: [
      "任务活动",
      "路由",
      "routing",
      "activity",
      "难度",
      "模拟器",
      "调度模拟",
      "simulator",
      "指令统筹",
      "方案探索",
      "代码实现",
      "界面视觉",
      "盲审",
      "冲突消解",
      "图像生成",
      "文档",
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
    description: "启用限额自动回退、跨 CLI 同款接力、严格能力与档位保护、向上借档、429 短冷却与预警阈值",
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
    title: "插件 Store 与管理",
    description: "浏览、安装、配置或注册游戏预览、引擎适配与研发工具插件",
    sectionId: "plugins",
    anchorId: "plugin-store",
    keywords: ["插件", "商店", "store", "plugin", "unity", "预览", "注册插件"],
  },
  {
    id: "markdown-plugins",
    title: "内容渲染插件",
    description: "启用或关闭 Mermaid 图表、KaTeX 公式、游戏脚本高亮等 Markdown 增强",
    sectionId: "plugins",
    anchorId: "settings-markdown-plugins-section",
    keywords: ["markdown", "渲染", "图表", "公式", "内容渲染插件", "katex", "mermaid"],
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
    title: "默认配置与机器人模板库",
    description: "设置新建项目默认团队预设（单人起步或空白）并管理机器人角色模板库",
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
    description: "控制单项目机器人上限、汇报深度、预算护栏、跨项目共享与特性开关",
    sectionId: "templates",
    anchorId: "settings-members-guardrails-section",
    keywords: [
      "护栏",
      "深度",
      "上限",
      "预算",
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
    title: "成员模板库（卡片 / 编辑器）",
    description: "浏览内置与自定义成员模板，新建、编辑或删除机器人角色模板",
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
export function resolveSettingsSectionForAnchor(
  anchorId: string | null | undefined,
): SettingsSection | null {
  if (!anchorId) return null;
  const entry = SETTINGS_SEARCH_INDEX.find((item) => item.anchorId === anchorId);
  return entry ? entry.sectionId : null;
}
