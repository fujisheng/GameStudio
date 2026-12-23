import type { StudioIconName } from "../components/icons";

export type SettingsGroupId = "workspace" | "ai" | "system";

export type SettingsSection =
  | "general"
  | "appearance"
  | "models"
  | "members"
  | "dispatch"
  | "quotas"
  | "plugins"
  | "network"
  | "updates"
  | "account";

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
    groupId: "workspace",
    label: "常规",
    icon: "sliders",
    description: "回复语言、快捷键、桌面提醒与工程视图",
  },
  {
    id: "appearance",
    groupId: "workspace",
    label: "外观与排版",
    icon: "palette",
    description: "多套深浅主题、切换预览与三域字体排版",
  },
  {
    id: "models",
    groupId: "ai",
    label: "CLI 与模型",
    icon: "bot",
    description: "策略预设、CLI 与模型能力目录、能力档位梯队与任务活动路由",
  },
  {
    id: "members",
    groupId: "ai",
    label: "成员与机器人",
    icon: "users",
    description: "默认新建团队预设、机器人模板库入口、人数/层级/预算护栏与记忆策略",
  },
  {
    id: "dispatch",
    groupId: "ai",
    label: "调度与自动化",
    icon: "git-branch",
    description: "执行并发与容错、跨 CLI 协作、代码合入与自进化",
  },
  {
    id: "quotas",
    groupId: "ai",
    label: "额度与容灾",
    icon: "activity",
    description: "订阅额度监控、限额冷却池、每日预算与回退容灾策略",
  },
  {
    id: "plugins",
    groupId: "system",
    label: "插件与扩展",
    icon: "blocks",
    description: "游戏预览插件商店、引擎适配与内容渲染增强",
  },
  {
    id: "network",
    groupId: "system",
    label: "多端与连接",
    icon: "smartphone",
    description: "局域网设备配对、自建外网中转与客户端接入地址",
  },
  {
    id: "updates",
    groupId: "system",
    label: "版本与更新",
    icon: "download",
    description: "版本指纹、更新通道、镜像源与回滚管理",
  },
  {
    id: "account",
    groupId: "system",
    label: "账户与安全",
    icon: "user-cog",
    description: "当前登录身份、口令安全与会话控制",
  },
];

export const SETTINGS_GROUPS: ReadonlyArray<SettingsGroupMeta> = [
  {
    id: "workspace",
    label: "工作台",
    sectionIds: ["general", "appearance"],
  },
  {
    id: "ai",
    label: "AI 与调度",
    sectionIds: ["models", "members", "dispatch", "quotas"],
  },
  {
    id: "system",
    label: "扩展与系统",
    sectionIds: ["plugins", "network", "updates", "account"],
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
  new Set<SettingsSection>(["models", "members", "dispatch", "quotas"]);

export function normalizeSettingsSection(raw: unknown): SettingsSection {
  if (raw === "efficiency") {
    return "quotas";
  }
  if (typeof raw === "string" && raw in SETTINGS_SECTION_BY_ID) {
    return raw as SettingsSection;
  }
  return "general";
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
    id: "appearance-theme",
    title: "主题与配色",
    description: "深浅模式快速切换、32 套 Orca 灵感预设主题（VS Code / GitHub / Catppuccin / Tokyo Night 等）下拉选择与实时切换预览",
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
    sectionId: "network",
    anchorId: "settings-org-channels-section",
    keywords: ["webhook", "slack", "feishu", "telegram", "orca", "bridge", "gs org", "渠道", "桥接", "飞书"],
  },
  {
    id: "members-defaults",
    title: "默认配置与机器人模板库",
    description: "设置新建项目默认团队预设（单人起步或空白）并管理机器人角色模板库",
    sectionId: "members",
    anchorId: "settings-members-templates-section",
    keywords: ["机器人", "成员", "模板", "团队", "默认", "bot", "member", "template", "总控"],
  },
  {
    id: "members-memory",
    title: "人设记忆与总控日报",
    description: "配置总控每日日报推送、记忆自动整理周期与人设档案镜像导出",
    sectionId: "members",
    anchorId: "settings-members-memory-section",
    keywords: ["记忆", "人设", "日报", "整理", "memory", "persona", "digest", "镜像"],
  },
  {
    id: "members-guardrails",
    title: "协作规模、预算与安全护栏",
    description: "控制单项目机器人上限、汇报深度、预算护栏、跨项目共享与特性开关",
    sectionId: "members",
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
