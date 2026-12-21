import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Database from "better-sqlite3";
import type {
  CapabilityCategory,
  ProjectEngineType,
  RoleDepartment,
  RolePermissions,
  RoleTier,
  SchedulingTaskType,
  SkillExternalToolSpec,
  SkillToolScript,
  WorkflowStageDef,
  WorkspaceMode,
} from "@gamestudio/protocol";
import { computeSkillContentHash } from "./skill-service.js";
import { ensureRowExists, stringifyJson } from "./json-helpers.js";
import {
  BUILT_IN_V2_WORKFLOW_TEMPLATES,
  loadBuiltInCapabilityV2Packs,
  type BuiltInCapabilityV2Def,
} from "./capability-v2-presets.js";

/** 通用能力引擎默认执行席位 ID（按任务/工作流挂载的能力包自动调度运行，免去手工编制虚拟员工） */
export const AUTO_WORKER_MEMBER_ID = "member-auto-worker";

interface RolePresetDefinition {
  id: string;
  slug: string;
  name: string;
  department: RoleDepartment;
  tier: RoleTier;
  systemPrompt: string;
  defaultAgentId: string;
  defaultWorkspaceMode: WorkspaceMode;
  permissions: RolePermissions;
}

const DEFAULT_PERMISSIONS: RolePermissions = {
  canCreateTask: false,
  canAssignTask: false,
  canApproveInternalGate: false,
  canApproveProducerGate: false,
};

const LEAD_PERMISSIONS: RolePermissions = {
  canCreateTask: true,
  canAssignTask: true,
  canApproveInternalGate: true,
  canApproveProducerGate: false,
};

/** 设计文档 §5.4 内置的 10 个游戏研发角色预设 */
export const BUILT_IN_ROLE_PRESETS: ReadonlyArray<RolePresetDefinition> = [
  {
    id: "role-producer-orchestrator",
    slug: "producer-orchestrator",
    name: "制作人总控 (Producer Orchestrator)",
    department: "production",
    tier: "lead",
    systemPrompt:
      "仅负责需求受理、跨领域工单调度分配、制作人意图与硬约束转述及状态/审批中转，严禁产出具体技术方案或架构设计，所有方案与实现决策完全归属专业 Worker 工单内部解决。",
    defaultAgentId: "antigravity",
    defaultWorkspaceMode: "inherit",
    permissions: {
      canCreateTask: true,
      canAssignTask: true,
      canApproveInternalGate: true,
      canApproveProducerGate: true,
    },
  },
  {
    id: "role-design-lead",
    slug: "design-lead",
    name: "策划主管 (Design Lead)",
    department: "design",
    tier: "lead",
    systemPrompt:
      "负责核心玩法系统框架拆解、数值边界约束与策划文档内部审查，向下游策划专员派发具体设计与配表任务。",
    defaultAgentId: "antigravity",
    defaultWorkspaceMode: "inherit",
    permissions: LEAD_PERMISSIONS,
  },
  {
    id: "role-design-specialist",
    slug: "design-specialist",
    name: "系统/玩法/数值策划 (Design Specialist)",
    department: "design",
    tier: "specialist",
    systemPrompt:
      "负责具体玩法机制设计、配置表导出校验与关卡/战斗数值心流模拟调优，并交付可验证的配置与模拟报告。",
    defaultAgentId: "opencode2",
    defaultWorkspaceMode: "inherit",
    permissions: DEFAULT_PERMISSIONS,
  },
  {
    id: "role-art-lead",
    slug: "art-lead",
    name: "美术主管 (Art Lead)",
    department: "art",
    tier: "lead",
    systemPrompt:
      "负责项目视觉风格定调、UI/3D 美术生产规范检查、美术拆单派发与美术风格审批闸门把关。",
    defaultAgentId: "codex",
    defaultWorkspaceMode: "inherit",
    permissions: LEAD_PERMISSIONS,
  },
  {
    id: "role-ui-artist",
    slug: "ui-artist",
    name: "UI 美术 (UI Artist)",
    department: "art",
    tier: "specialist",
    systemPrompt:
      "负责界面视觉设计、HTML/Figma 原型裁图与 bbox 框选确认流程，产出高清界面预览并提交风格/交互闸门。",
    defaultAgentId: "codex",
    defaultWorkspaceMode: "inherit",
    permissions: DEFAULT_PERMISSIONS,
  },
  {
    id: "role-3d-artist",
    slug: "3d-artist",
    name: "3D 美术 (3D Artist)",
    department: "art",
    tier: "specialist",
    systemPrompt:
      "负责 3D 模型、材质贴图与导出资产规范检查，提供多视角渲染预览图供美术审核。",
    defaultAgentId: "codex",
    defaultWorkspaceMode: "inherit",
    permissions: DEFAULT_PERMISSIONS,
  },
  {
    id: "role-tech-lead",
    slug: "tech-lead",
    name: "程序主管 (Tech Lead)",
    department: "engineering",
    tier: "lead",
    systemPrompt:
      "负责技术架构约束、研发子任务拆分、代码审查与工程内部验收，协调客户端与服务端接口契约。",
    defaultAgentId: "antigravity",
    defaultWorkspaceMode: "inherit",
    permissions: LEAD_PERMISSIONS,
  },
  {
    id: "role-client-dev",
    slug: "client-dev",
    name: "客户端程序 (Client Dev)",
    department: "engineering",
    tier: "specialist",
    systemPrompt:
      "负责引擎客户端模块与玩法逻辑实现，严格遵守引擎编译验证规范并按需动态申请编辑器独占锁。",
    defaultAgentId: "opencode2",
    defaultWorkspaceMode: "inherit",
    permissions: DEFAULT_PERMISSIONS,
  },
  {
    id: "role-server-dev",
    slug: "server-dev",
    name: "服务器程序 (Server Dev)",
    department: "engineering",
    tier: "specialist",
    systemPrompt:
      "负责服务端协议、排行榜、存档与网络同步开发，支持使用 git_worktree 进行并行特性开发。",
    defaultAgentId: "codex",
    defaultWorkspaceMode: "git_worktree",
    permissions: DEFAULT_PERMISSIONS,
  },
  {
    id: "role-qa-lead",
    slug: "qa-lead",
    name: "QA 主管 / 自动化 QA (QA Lead / Automation QA)",
    department: "qa",
    tier: "lead",
    systemPrompt:
      "负责自动化 UI 点击流验证、真实运行截图留证、战斗模拟回归报告与最终可玩性验收闸门发起。",
    defaultAgentId: "antigravity",
    defaultWorkspaceMode: "inherit",
    permissions: {
      canCreateTask: false,
      canAssignTask: false,
      canApproveInternalGate: true,
      canApproveProducerGate: false,
    },
  },
];

/** 幂等写入内置 10 个游戏研发角色预设与默认制作人 human 成员 */
export function seedBuiltInStudioPresets(
  db: Database.Database,
  adminUserId: string,
): { roleCount: number; producerMemberId: string } {
  ensureRowExists(
    db,
    "users",
    adminUserId,
    `Admin user '${adminUserId}' not found`,
    "USER_NOT_FOUND",
  );

  const insertRole = db.prepare(`
    INSERT INTO role_profiles (
      id, slug, name, department, tier, system_prompt,
      skill_ids_json, default_agent_id, default_model, default_effort,
      required_capabilities_json, default_workspace_mode, permissions_json
    )
    VALUES (?, ?, ?, ?, ?, ?, '[]', ?, NULL, NULL, '[]', ?, ?)
    ON CONFLICT(slug) DO NOTHING
  `);

  const runSeed = db.transaction(() => {
    for (const preset of BUILT_IN_ROLE_PRESETS) {
      insertRole.run(
        preset.id,
        preset.slug,
        preset.name,
        preset.department,
        preset.tier,
        preset.systemPrompt,
        preset.defaultAgentId,
        preset.defaultWorkspaceMode,
        stringifyJson(preset.permissions),
      );
    }

    const existingMember = db
      .prepare(
        "SELECT id FROM members WHERE user_id = ? AND kind = 'human' LIMIT 1",
      )
      .get(adminUserId) as { id: string } | undefined;

    let producerMemberId: string;
    if (existingMember) {
      producerMemberId = existingMember.id;
    } else {
      const producerRole = db
        .prepare(
          "SELECT id FROM role_profiles WHERE slug = 'producer-orchestrator' LIMIT 1",
        )
        .get() as { id: string } | undefined;

      if (!producerRole) {
        throw new Error("Missing built-in producer-orchestrator role profile");
      }

      producerMemberId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO members (
           id, kind, display_name, role_profile_id, user_id,
           preferred_runner_id, agent_override_json, is_active
         )
         VALUES (?, 'human', ?, ?, ?, NULL, '{}', 1)`,
      ).run(producerMemberId, "制作人(我)", producerRole.id, adminUserId);
    }

    const countRow = db
      .prepare("SELECT COUNT(*) as count FROM role_profiles")
      .get() as { count: number };

    return {
      roleCount: countRow.count,
      producerMemberId,
    };
  });

  return runSeed();
}

interface BuiltInCapabilityDef {
  id: string;
  slug: string;
  name: string;
  category: CapabilityCategory;
  description: string;
  contentMd: string;
  preferredAgentId: string | null;
  requiredLocks: string[];
  requiredTools: string[];
  checklist: string[];
  expectedOutputs: string[];
  tags: string[];
  engines?: ProjectEngineType[];
  taskTypes?: SchedulingTaskType[];
  genres?: string[];
  license?: string | null;
  upstream?: string | null;
  toolScripts?: SkillToolScript[];
  externalTools?: SkillExternalToolSpec[];
}

function resolveSkillsRepoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../../.."),
    path.resolve(here, "../../../../.."),
    process.cwd(),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, ".agents", "skills"))) {
      return dir;
    }
  }
  return candidates[0];
}

function loadRepoSkillMarkdown(slug: string, fallbackMd: string): string {
  try {
    const skillMdPath = path.join(resolveSkillsRepoRoot(), ".agents", "skills", slug, "SKILL.md");
    if (!fs.existsSync(skillMdPath)) {
      return fallbackMd;
    }
    const raw = fs.readFileSync(skillMdPath, "utf8").replace(/\r\n/g, "\n");
    if (raw.startsWith("---\n")) {
      const endIdx = raw.indexOf("\n---\n", 4);
      const body = endIdx > 0 ? raw.slice(endIdx + 5).trim() : raw.trim();
      return body || fallbackMd;
    }
    return raw.trim() || fallbackMd;
  } catch {
    return fallbackMd;
  }
}

const BUILT_IN_CAPABILITY_PACKS: ReadonlyArray<BuiltInCapabilityDef> = [
  {
    id: "cap-game-design-spec",
    slug: "game-design-spec",
    name: "玩法与系统方案策划",
    category: "design",
    description: "梳理核心玩法循环、系统边界、状态流转与数值公式，输出结构化策划案与拆分建议。",
    contentMd: [
      "# 玩法与系统方案策划能力包（`game-design-spec`）",
      "",
      "> 适用场景：新系统立项、核心玩法改版、跨端功能拆单前的策划规格定稿。",
      "",
      "## 1. 动工前工程现状盘点",
      "1. 先阅读项目 `docs/design/` 既有设计文档、核心玩法代码模块与配置表结构，避免脱离工程现状拍脑袋设计。",
      "2. 明确本次改动涉及的上游依赖（输入、状态、经济/成长来源）与下游消费方（UI、音效、埋点、存档）。",
      "",
      "## 2. 方案结构化写作契约",
      "策划方案统一输出至 `docs/design/` 并包含以下必选章节：",
      "- **体验目标与玩家动机**：玩家为什么要玩这个系统，单局/单次操作 30 秒内获得什么正向反馈。",
      "- **核心循环与状态机**：用清晰步骤或状态转移表定义 `Idle -> Active -> Trigger -> Cooldown -> Reset` 等全状态路径。",
      "- **数值公式与配表字段**：给出基础公式、上下限边界值、异常兜底（如 0 除、溢出、负值、空库存）与具体需新增/调整的配置字段清单。",
      "- **交互与反馈要求**：明确关键操作反馈、失败提示文案、空态/加载态与多端适配要求。",
      "- **可量化验收标准**：至少给出 3 条可被 QA/程序直接验证的通过条件，避免模糊形容词。",
      "",
      "## 3. 边界与协同纪律",
      "- 若存在影响核心玩法方向的关键歧义，聚焦 ≤3 个核心问题呈请制作人拍板；已获自主授权时给出推荐默认方案并显式标注假设前提。",
      "- 方案定稿后附带清晰的研发拆单建议（策划配表 / 客户端 / 服务端 / 美术 UI / QA 验收）。",
    ].join("\n"),
    preferredAgentId: null,
    requiredLocks: [],
    requiredTools: [],
    checklist: [
      "明确核心玩法循环、状态机流转与异常兜底规则",
      "列出需新增或修改的配置表字段及数值边界",
      "给出可被 QA 直接验证的玩家体验验收标准",
    ],
    expectedOutputs: ["结构化 Markdown 策划方案", "配置/代码改动清单"],
    tags: ["builtin", "design"],
    engines: ["web", "unity", "godot", "unreal", "custom"],
    taskTypes: ["design"],
    license: "GameStudio Built-in",
    upstream: "GameStudio Core",
  },
  {
    id: "cap-game-config-balance",
    slug: "game-config-balance",
    name: "配置表与数值调优",
    category: "config",
    description: "读写 Excel/JSON 配置表，导出游戏数据并校验字段完整性与数值平衡边界。",
    contentMd: [
      "# 配置表与数值调优能力包（`game-config-balance`）",
      "",
      "> 适用场景：战斗/成长/掉落/关卡数值调优、配置表结构变更、数据导出与外键完整性校验。",
      "",
      "## 1. 安全改表与导表规范",
      "1. **严禁破坏表头与公式结构**：涉及 `.xlsx` 配置表时优先通过 `xlsx-cli` 或项目内置导表脚本进行结构化读写，执行前确认已持有 `excel-config` 独占锁避免并发覆盖。",
      "2. **严格遵守类型与主键约束**：所有表主键 ID 必须全局唯一且单调清晰；枚举字段、百分比精度、时间单位（ms / s）与现有表保持完全一致。",
      "3. **外键闭环核查**：修改 Skill / Buff / Item / Level / Drop 表后，必须反向检索所有引用方，确保零悬空引用、零未定义 ID。",
      "",
      "## 2. 数值调优与前后对比",
      "- 任何数值调整均须产出**变更前后对比表**（原值、新值、变化幅度、设计意图）。",
      "- 明确评估对关键体验曲线的影响：新手前 5 分钟节奏、中期资源缺口、后期战力/经济膨胀边界与极端构筑上限。",
      "- 若仓库存在无头数值仿真脚本，修改后必须重新运行模拟并确认无死局或异常胜率偏移。",
      "",
      "## 3. 交付与验收要求",
      "- 提交原始表与导出产物的成对变更，确保游戏启动加载零解析错误。",
      "- 若改动影响既有策划案数值表，同步原地更新对应设计文档以保持活文档一致。",
    ].join("\n"),
    preferredAgentId: null,
    requiredLocks: ["excel-config"],
    requiredTools: ["xlsx-cli"],
    checklist: [
      "配置导出无报错且所有跨表外键引用闭环",
      "输出清晰的核心数值变更前后对比表",
      "验证极端边界与异常输入下游戏加载不崩溃",
    ],
    expectedOutputs: ["导出后的配置产物", "数值平衡对比说明"],
    tags: ["builtin", "config", "balance"],
    engines: ["web", "unity", "godot", "unreal", "custom"],
    taskTypes: ["design", "coding"],
    license: "GameStudio Built-in",
    upstream: "GameStudio Core",
  },
  {
    id: "cap-gameplay-code-impl",
    slug: "gameplay-code-impl",
    name: "玩法与功能代码实现",
    category: "engineering",
    description: "按项目现有架构与编码规范编写功能模块、技能脚本与交互逻辑。",
    contentMd: [
      "# 玩法与功能代码实现能力包（`gameplay-code-impl`）",
      "",
      "> 适用场景：核心玩法逻辑编码、UI 交互接线、协议与状态管理实现、缺陷定位与 TDD 修复。",
      "",
      "## 1. 编码前上下文对齐",
      "1. 动工前先核对项目 `AGENTS.md`、硬约束账本（`CONSTRAINTS.md`）与邻近模块的目录组织、命名约定及错误处理模式。",
      "2. 优先复用仓库既有工具类、状态容器、事件总线与协议 Schema，严禁重复造轮子或引入与项目技术栈冲突的第三方依赖。",
      "",
      "## 2. 工程实现纪律",
      "- **逻辑与表现解耦**：核心玩法计算、状态转换与数值公式尽量保持纯函数/纯模块，便于无头单元测试与回归验证。",
      "- **先红后绿 TDD 闭环**：新增关键逻辑或修复 Bug 时，优先编写复现测试确认失败（RED），再编写最小干净实现令其转绿（GREEN）。",
      "- **健壮的边界防御**：显式处理空值、并发重入、断网/超时、零长度列表、组件卸载清理与异常恢复路径。",
      "- **保持改动收敛**：不顺手重构无关模块，关键公开 API 与非显而易见的不变量补充简明注释。",
      "",
      "## 3. 交付前自检",
      "- 跑通项目构建、类型检查（`typecheck`）与自动化测试套件，确保零新增警告与零回归。",
      "- 如涉及 Unity / 原生引擎代码，协同执行对应编译验证能力包确认引擎侧零报错。",
    ].join("\n"),
    preferredAgentId: null,
    requiredLocks: [],
    requiredTools: [],
    checklist: [
      "遵循仓库既有目录结构、命名与架构约束",
      "关键边界、空值与异常清理分支处理完整",
      "构建、类型检查与相关自动化测试全部通过",
    ],
    expectedOutputs: ["干净可审查的代码变更", "修改文件清单与自测验证说明"],
    tags: ["builtin", "engineering", "code"],
    engines: ["web", "unity", "godot", "unreal", "custom"],
    taskTypes: ["coding"],
    license: "GameStudio Built-in",
    upstream: "GameStudio Core",
  },
  {
    id: "cap-unity-compile-verify",
    slug: "unity-compile-verify",
    name: "Unity 编译与引擎刷新验证",
    category: "engineering",
    description: "通过 Unity 编辑器桥接刷新资源、检查 Console 报错并确保工程可编译运行。",
    contentMd: [
      "# Unity 编译与引擎刷新验证能力包（`unity-compile-verify`）",
      "",
      "> 适用场景：Unity C# 脚本修改、Prefab/Scene/资源导入变更后的引擎侧编译检查与 Console 报错清零。",
      "",
      "## 1. 串行编辑器访问与资源锁纪律",
      "1. 所有涉及 Unity Editor 刷新、编译与 PlayMode 操作必须严格持有 `unity-editor` 独占锁，禁止多个任务同时抢占同一 Unity 编辑器进程。",
      "2. 优先使用 `unitycli` 或官方 `unity` CLI 进行确定性批处理调用，避免依赖易漂移的窗口点击。",
      "",
      "## 2. 标准编译与诊断步骤",
      "1. **触发资产刷新**：执行 `AssetDatabase.Refresh` 确保新增/修改的 `.cs`、`.meta`、Prefab、Shader 与配置资产被 Unity 正确识别。",
      "2. **检查编译与 Console 日志**：拉取完整 Console Error/Warning，核实零 CS 编译错误、零 Missing Script / Missing Reference 资产断链。",
      "3. **按需执行 EditMode / PlayMode 测试**：若工程配置了 Unity Test Framework，对受影响程序集跑通关键用例并记录退出码。",
      "",
      "## 3. 阻塞与异常上报",
      "- 如检测到 Unity Editor 未启动、License 异常、弹窗阻塞或非本任务引入的底层崩溃，立即通过 `studio_report_blocker` 清晰附带日志上下文上报制作人。",
    ].join("\n"),
    preferredAgentId: null,
    requiredLocks: ["unity-editor"],
    requiredTools: ["unitycli"],
    checklist: [
      "Unity AssetDatabase 刷新与 C# 脚本编译全部通过",
      "Console 零新增 Error 报错且无 Missing Reference 断链",
      "记录编译命令、退出码与关键日志摘要留证",
    ],
    expectedOutputs: ["Unity 编译与 Console 状态检查结果", "测试/日志验证摘要"],
    tags: ["builtin", "unity", "verify"],
    engines: ["unity"],
    taskTypes: ["coding", "qa_verify"],
    license: "GameStudio Built-in",
    upstream: "GameStudio Core",
  },
  {
    id: "cap-ui-prototype-assets",
    slug: "ui-prototype-assets",
    name: "UI 原型与美术资产制作",
    category: "art",
    description: "制作交互 HTML 原型、生图切图资源或引擎 UI 预制体，并产出可直观拍板的视觉预览。",
    contentMd: [
      "# UI 原型与美术资产制作能力包（`ui-prototype-assets`）",
      "",
      "> 适用场景：游戏界面视觉定调、交互 HTML 原型快速验证、图标/立绘/切图资源产出与引擎 UI 预制体组装。",
      "",
      "## 1. 视觉定调与原画/原型流程",
      "1. 动工前先阅读项目 `docs/art/` 视觉规范与色板令牌，确保风格、明暗对比、字阶与圆角体系与整体产品一致。",
      "2. 复杂界面先产出**可直观点击体验的高保真 HTML 交互原型**或高清视觉预览图，通过 `studio_upload_artifact` 上传留证。",
      "3. 涉及美术风格定稿、主视角重构或布局框选确认时，通过 `studio_request_gate` 发起可视化审批拍板，避免盲目批产返工。",
      "",
      "## 2. 资产合规与切图规范",
      "- 需要外部生图时通过 `imagegen` 能力按项目画风提示词规范产出，并检查透明通道、边缘锯齿、分辨率倍率（@2x）与九宫格（9-Slice）拉伸安全区。",
      "- 所有产出资产落入项目约定的资源目录，同步校验路径引用完整性与包体尺寸预算。",
      "",
      "## 3. 多端可读性与视觉验收",
      "- 核查桌面端与移动端关键视口下的安全区、文字对比度、长文本截断与数字等宽对齐，保留多状态实机截图。",
    ].join("\n"),
    preferredAgentId: "codex",
    requiredLocks: [],
    requiredTools: ["imagegen"],
    checklist: [
      "上传高清视觉效果图或可交互 HTML 预览产物",
      "分辨率、透明通道、安全区与文字对比度全部达标",
      "遵循项目设计令牌与既定画风，无廉价占位元素",
    ],
    expectedOutputs: ["视觉截图 / 交互 HTML 预览产物", "合规切图或 UI 资产文件"],
    tags: ["builtin", "ui", "art"],
    engines: ["web", "unity", "godot", "unreal", "custom"],
    taskTypes: ["frontend_ui", "art_audio"],
    license: "GameStudio Built-in",
    upstream: "GameStudio Core",
  },
  {
    id: "cap-automated-qa-smoke",
    slug: "automated-qa-smoke",
    name: "自动化运行回归与验收留证",
    category: "qa",
    description: "执行战斗模拟或真实点击冒烟测试，截图留证并生成可读测试/体验报告。",
    contentMd: [
      "# 自动化运行回归与验收留证能力包（`automated-qa-smoke`）",
      "",
      "> 适用场景：版本里程碑验收、核心玩法主路径冒烟回归、战斗数值跑测与实机截图留证。",
      "",
      "## 1. 真实运行态验证铁律",
      "1. **拒绝只读代码猜通过**：必须基于真实启动流程、真实场景与真实操作路径执行冒烟点击或确定性战斗/数值回归。",
      "2. **串行独占槽位管理**：在 Unity 实机跑测时遵守 `unity-editor` 与 `host:unity-slot` 锁约束，避免多实例冲突导致假阴性。",
      "",
      "## 2. 留证与报告产出",
      "- 捕获关键主流程节点截图（启动界面、核心交互态、结算态、异常恢复态）或 HTML 对比报告，通过 `studio_upload_artifact` 上传。",
      "- 明确核对零崩溃、零未捕获异常、零关键 Console Error，并记录测试环境、Git Commit 与命令退出码。",
      "",
      "## 3. 问题分级与止损结论",
      "- 若发现崩溃、主流程阻塞、严重穿模或数值崩坏，按 **P0 阻塞 / P1 必修 / P2 建议** 清晰列出现象、最小复现步骤、截图与日志证据，并给出明确的放行/驳回结论。",
    ].join("\n"),
    preferredAgentId: null,
    requiredLocks: ["unity-editor", "host:unity-slot"],
    requiredTools: [],
    checklist: [
      "核心主路径在真实运行态跑通且无阻塞报错",
      "附带关键节点实机截图或结构化模拟回归报告",
      "给出按严重度分级的问题清单与明确验收结论",
    ],
    expectedOutputs: ["实机截图 / HTML 模拟报告", "QA 验收结论"],
    tags: ["builtin", "qa", "smoke", "unity"],
    engines: ["unity"],
    taskTypes: ["qa_verify"],
    license: "GameStudio Built-in",
    upstream: "GameStudio Core",
  },

  // --- P0 首批游戏创作高价值能力包（从 .agents/skills/<slug>/SKILL.md 读取完整正文，不再截断） ---
  {
    id: "cap-gs-game-brief-and-gdd",
    slug: "gs-game-brief-and-gdd",
    name: "游戏策划简报与活文档规范",
    category: "design",
    description:
      "3 题内极简立项拷问、1 页紧凑 GDD 简报、[locked]/[target]/[assumption] 三态需求标注与代码-文档双向对齐。",
    contentMd: loadRepoSkillMarkdown(
      "gs-game-brief-and-gdd",
      [
        "# 游戏策划简报与活文档规范（gs-game-brief-and-gdd）",
        "",
        "## 核心流程",
        "1. **极简立项拷问**：需求存在关键歧义时，单轮最多聚焦 3 个体验/约束问题；制作人授权自主决策时直接采用合理默认值并标注 `[assumption]`。",
        "2. **三态需求标记**：强制用 `[locked]`（制作人锁定）、`[target]`（体验目标）、`[assumption]`（AI 暂定假设）标注每条关键需求。",
        "3. **1 页核心简报**：在 `docs/design/GDD.md` 产出 ≤1 页紧凑核心骨架（体验支柱、30 秒核心循环、胜负与失败兜底、关键数值阈值、可量化验收标准），复杂系统拆至 `docs/design/feat-<slug>.md`。",
        "4. **活文档同步**：任何玩法/数值代码修改必须在同次提交中原地更新短案数值表，并维护合规 YAML Frontmatter（`status`/`version`/`supersedes`/`superseded_by`）。",
      ].join("\n"),
    ),
    preferredAgentId: null,
    requiredLocks: [],
    requiredTools: [],
    checklist: [
      "是否明确区分 [locked] / [target] / [assumption] 三态需求？",
      "是否包含核心循环（Core Loop）、胜负条件、边界/失败兜底与可量化验收标准？",
      "所有文档是否落在 docs/design/ 且符合 YAML Frontmatter 规范？",
    ],
    expectedOutputs: ["docs/design/GDD.md", "docs/design/feat-*.md", "变更影响清单"],
    tags: ["builtin", "p0", "design", "gdd", "living-docs", "web"],
    engines: ["web", "unity", "godot", "custom"],
    taskTypes: ["design"],
    license: "Apache-2.0 / MIT",
    upstream:
      "nexu-io/opengame (game-brief), awesome-gamedev-agent-skills (game-docs), mattpocock/skills (grill-me/to-spec)",
    toolScripts: [
      {
        name: "check-gdd-and-sim",
        command: "node scripts/capabilities/check-gdd-and-sim.mjs docs/design/GDD.md --json",
        description: "确定性校验 GDD Frontmatter、三态需求标记、核心循环与胜负条件",
        scriptPath: "scripts/capabilities/check-gdd-and-sim.mjs",
      },
    ],
    externalTools: [],
  },
  {
    id: "cap-gs-gameplay-systems-and-balance",
    slug: "gs-gameplay-systems-and-balance",
    name: "玩法系统设计与无头数值平衡",
    category: "design",
    description:
      "覆盖 9 大游戏品类正宗性锚点、3C/手感量化参数表、GAS 轻量 Web 技能/Buff 元模型与 1 秒 200-1000 局无头平衡仿真。",
    contentMd: loadRepoSkillMarkdown(
      "gs-gameplay-systems-and-balance",
      [
        "# 玩法系统设计与无头数值平衡（gs-gameplay-systems-and-balance）",
        "",
        "## 核心方法",
        "1. **9 大品类正宗性锚点**：覆盖塔防、肉鸽、卡牌、消除、剧情冒险、沙盒、RPG、平台跳跃、生存建造的核心机制检查表。",
        "2. **3C 与手感量化**：显式定义输入缓冲（80-150ms）、土狼时间（80-120ms）、受击顿帧（35-90ms）、镜头阻尼与屏幕微震（遵循 prefers-reduced-motion）。",
        "3. **GAS 轻量 Web 元模型**：使用渲染无关的纯 JSON/TS 四元组（Attribute / GameplayEffect / GameplayAbility / GameplayTag）表达技能、Buff 堆叠、打断与免疫。",
        "4. **无头确定性平衡仿真**：剥离 DOM/Canvas 渲染，提供固定种子无头脚本（`scripts/sim-balance.mjs`）1 秒跑完 200-1000 局，校验胜率分布、通关时长、经济曲线与死局率。",
      ].join("\n"),
    ),
    preferredAgentId: null,
    requiredLocks: [],
    requiredTools: [],
    checklist: [
      "核心系统是否完成 3C 与手感参数量化定义？",
      "技能/数值结构是否独立于渲染层，可由纯数据 JSON/TS 驱动？",
      "是否提供并运行了确定性无头数值模拟脚本且无明显数值崩坏/死局？",
    ],
    expectedOutputs: ["docs/design/systems-<slug>.md", "config/*.json", "无头平衡模拟报告"],
    tags: [
      "builtin",
      "p0",
      "design",
      "gameplay",
      "balance",
      "3c",
      "gas",
      "headless-sim",
      "web",
    ],
    engines: ["web", "unity", "godot", "custom"],
    taskTypes: ["design", "coding"],
    genres: [
      "tower_defense",
      "roguelike",
      "card_game",
      "match3",
      "adventure",
      "sandbox",
      "rpg",
      "platformer",
      "survival_crafting",
    ],
    license: "Apache-2.0",
    upstream:
      "nexu-io/opengame (3c/feel/flow/genres), awesome-gamedev-agent-skills (genres/*, level/dialogue/procgen), clean-room GAS & AutoTavern",
    toolScripts: [
      {
        name: "check-gdd-and-sim",
        command:
          "node scripts/capabilities/check-gdd-and-sim.mjs docs/design/GDD.md --sim artifacts/sim-report.json --json",
        description: "校验无头数值平衡模拟 JSON 指标（样本局数、极端胜率与死局率）",
        scriptPath: "scripts/capabilities/check-gdd-and-sim.mjs",
      },
    ],
    externalTools: [
      {
        id: "excel-mcp-server",
        name: "Excel MCP 数值演算引擎（可选）",
        kind: "mcp",
        optional: true,
        binary: "excel-mcp-server",
        envVars: ["EXCEL_MCP_URL"],
        setupHint: "如需无 Excel 479 公式计算与 Goal Seek，可安装并接入 haris-musa/excel-mcp-server。",
        fallbackHint: "未安装时自动降级为仓库纯 JSON/TS 配置 + Node.js 无头确定性平衡模拟脚本，零依赖开箱闭环。",
      },
    ],
  },
  {
    id: "cap-gs-product-research-and-ref-contract",
    slug: "gs-product-research-and-ref-contract",
    name: "产品竞品调研与参考转设计合约",
    category: "design",
    description:
      "证据驱动竞品调研、参考图/链接转 docs/art/DESIGN.md 设计合约、交互式 HTML 决策室与四轴去换皮洁净室复刻。",
    contentMd: loadRepoSkillMarkdown(
      "gs-product-research-and-ref-contract",
      [
        "# 产品竞品调研与参考转设计合约（gs-product-research-and-ref-contract）",
        "",
        "## 核心方法",
        "1. **证据账本纪律**：每条竞品结论必须附带可回溯来源，显式标注 `[已实证]` / `[推断]` / `[待验证]`，严禁编造数据或伪造确定性。",
        "2. **参考转设计合约**：将参考图、竞品链接或氛围描述稳定转译为 `docs/art/DESIGN.md`（主题锚点、Hex/OKLCH 色板、字阶、布局节奏、控件/动效语言与 Anti-Patterns 禁忌清单）及可选 `docs/art/style-sample.html`。",
        "3. **证据账本决策室**：多竞品对比或立项路线决策时，可产出零外链单文件 HTML `docs/design/decision-room-<topic>.html` 供右侧预览区交互审阅。",
        "4. **四轴去换皮洁净室复刻**：遇到「参考爆款做原创」需求，强制在题材世界观、视觉体系、核心机制微创新、资产来源四轴完成原创化并输出 `PROVENANCE.md`。",
      ].join("\n"),
    ),
    preferredAgentId: null,
    requiredLocks: [],
    requiredTools: [],
    checklist: [
      "所有调研结论是否具备可回溯证据来源且无未经证实的臆测？",
      "视觉参考是否已落盘为包含色板、布局与 Anti-Patterns 的 docs/art/DESIGN.md？",
      "涉及竞品借鉴/复刻时是否完成四轴原创差异化与合规红线核验？",
    ],
    expectedOutputs: [
      "docs/design/research-<topic>.md",
      "docs/art/DESIGN.md",
      "docs/design/decision-room-<topic>.html",
    ],
    tags: [
      "builtin",
      "p0",
      "research",
      "reference",
      "design-contract",
      "decision-room",
      "remake",
      "web",
    ],
    engines: ["web", "unity", "godot", "custom"],
    taskTypes: ["design", "docs_ops"],
    license: "Apache-2.0 / MIT",
    upstream:
      "nexu-io/opengame (reference-design-contract, research-decision-room, game-original-remake), mattpocock/skills (research), clean-room craft-anything",
    toolScripts: [],
    externalTools: [
      {
        id: "ego-browser",
        name: "浏览器实机参考采集（ego-browser / Chromium，可选）",
        kind: "cli",
        optional: true,
        binary: "ego",
        envVars: ["CHROME_EXECUTABLE"],
        setupHint: "启用 ego-browser Skill 或配置 CHROME_EXECUTABLE 可自动抓取在线竞品页面截图与交互结构。",
        fallbackHint: "离线或未配置浏览器时，自动降级为基于制作人上传参考图、本地文档与公开接口输出结构化 DESIGN.md，并显式标记 [待验证] 项。",
      },
    ],
  },
  {
    id: "cap-gs-web-game-ui-and-anti-slop",
    slug: "gs-web-game-ui-and-anti-slop",
    name: "Web 游戏 UI 规范与反廉价感校验",
    category: "art",
    description:
      "事件驱动 HUD、完整界面状态栈、1360x860 与移动安全区适配、Anti-AI-Slop 七项禁用红线与确定性静态 Lint 检查。",
    contentMd: loadRepoSkillMarkdown(
      "gs-web-game-ui-and-anti-slop",
      [
        "# Web 游戏 UI 规范与反廉价感校验（gs-web-game-ui-and-anti-slop）",
        "",
        "## 核心规范",
        "1. **事件驱动 HUD**：仅在数据变化时更新 DOM，严禁在 requestAnimationFrame 每帧无条件刷写文本；动态数字强制 `font-variant-numeric: tabular-nums`。",
        "2. **完整界面状态栈**：覆盖 Title / Playing / Paused / Victory / Defeat / Settings，兼容桌面 `1360x860` 与移动竖屏安全区（`viewport-fit=cover` + 热区 `>= 44px`）。",
        "3. **Anti-AI-Slop 七项禁用红线**：禁用默认紫蓝/紫粉廉价渐变、禁用无层次毛玻璃堆砌、禁用残留 `TODO`/`Lorem`/`Starter` 占位文案、禁用 HUD 遮挡核心操作区、禁用无反馈死按钮。",
        "4. **双产出契约**：交付可运行 UI 代码 + `docs/art/<ui>-process.md`（设计依据、色板与多视口实机截图）。",
      ].join("\n"),
    ),
    preferredAgentId: null,
    requiredLocks: [],
    requiredTools: [],
    checklist: [
      "HUD 更新是否事件驱动且数字启用 tabular-nums 无抖动？",
      "是否逐条通过 Anti-AI-Slop 七项禁用红线检查与双视口（桌面/移动）无遮挡检查？",
      "是否沉淀 docs/art/ 视觉过程文档与实机截图？",
    ],
    expectedOutputs: ["游戏 UI 源码/样式", "多分辨率实机截图", "docs/art/<ui>-process.md"],
    tags: ["builtin", "p0", "art", "ui", "hud", "anti-slop", "frontend", "web"],
    engines: ["web"],
    taskTypes: ["frontend_ui", "art_audio"],
    license: "Apache-2.0",
    upstream:
      "awesome-gamedev-agent-skills (game-ui-ux), nexu-io/opengame (anti-ai-slop, laws-of-ux, game-design-system)",
    toolScripts: [
      {
        name: "check-anti-slop",
        command: "node scripts/capabilities/check-anti-slop.mjs <ui_entry_or_dir> --json",
        description: "确定性扫描 HTML/CSS/TSX 中的占位残留、廉价紫蓝渐变与 HUD tabular-nums 缺失",
        scriptPath: "scripts/capabilities/check-anti-slop.mjs",
      },
    ],
    externalTools: [],
  },
  {
    id: "cap-gs-web-asset-pipeline-starter",
    slug: "gs-web-asset-pipeline-starter",
    name: "Web 游戏资产起步管线（场景/角色/绑定/3D/VFX/音频）",
    category: "art",
    description:
      "覆盖场景、角色精灵、2D/3D 动画绑定、3D GLB 模型、纯 Shader VFX 与 Web Audio 音效；严守 Tier 0-3 采购铁律并内置外部工具平滑降级。",
    contentMd: loadRepoSkillMarkdown(
      "gs-web-asset-pipeline-starter",
      [
        "# Web 游戏资产起步管线（gs-web-asset-pipeline-starter）",
        "",
        "## 四级资产采购铁律",
        "- **Tier 0（默认首选，$0）**：Three.js 程序化几何与纯 Shader VFX、Canvas/SVG/Phaser/PixiJS 2D 资产、Web Audio 程序化音效（或本机 `ashfox` 源码编译）。",
        "- **Tier 1（$0，须登记许可）**：项目既有资产或 CC0 / MIT / CC-BY 开源包。",
        "- **Tier 2（零云端费）**：本机 `rembg` / `blender` / `ffmpeg` / `sprite-dicing` 确定性后处理与骨骼绑定。",
        "- **Tier 3（付费 API 强制审批）**：调用按次计费多模态 API 前必须先汇报估价并获制作人明确批准。",
        "",
        "## 五大子类契约",
        "1. **场景构建**：2D 分层视差/瓦片或 Three.js 光照雾效场景，禁止不稳定外链 CDN。",
        "2. **角色与 2D 精灵**：多帧动画严格走「先审 1 张 Key-Pose 主图 → 再批产动作帧」，统一脚底锚点与真透明通道。",
        "3. **动画绑定**：3D GLB 遵守朝向/脚底归零/骨骼命名与连通性；无外部绑定工具时使用弹簧/挤压拉伸/关节摆动程序化动画平滑降级。",
        "4. **3D 模型与面数预算**：主角 <=8k、敌兵/道具 <=2.5k、装饰 <=1k，加载失败具备程序化 Fallback Mesh。",
        "5. **纯 Shader VFX & Web Audio 音效**：对象池粒子/Shader，Web Audio 必须在首次用户交互解锁并提供静音开关；所有资产登记 `docs/art/ASSET_MANIFEST.md`。",
      ].join("\n"),
    ),
    preferredAgentId: null,
    requiredLocks: [],
    requiredTools: [],
    checklist: [
      "是否遵守 Tier 0–3 采购优先级且未未经审批调用付费外部 API？",
      "资产目录是否具备 docs/art/ASSET_MANIFEST.md 许可与参数台账？",
      "音效是否包含静音开关且在浏览器首次交互后正常发声、无控制台报错？",
    ],
    expectedOutputs: [
      "游戏 2D/3D/VFX/音频资产源码或文件",
      "docs/art/ASSET_MANIFEST.md",
      "资产预览图",
    ],
    tags: [
      "builtin",
      "p0",
      "art",
      "assets",
      "scene",
      "character",
      "sprite",
      "rigging",
      "animation",
      "3d",
      "glb",
      "vfx",
      "audio",
      "web",
    ],
    engines: ["web"],
    taskTypes: ["art_audio", "coding", "frontend_ui"],
    license: "Apache-2.0 / MIT",
    upstream:
      "awesome-gamedev-agent-skills (create-game-assets, threejs/phaser/pixijs, audio-design), nexu-io/opengame (game-model-sourcing, game-3d-animation, game-procedural-animation, game-audio), MRRengi/rng-vfx",
    toolScripts: [
      {
        name: "check-asset-manifest",
        command:
          "node scripts/capabilities/check-asset-manifest.mjs docs/art/ASSET_MANIFEST.md --probe-tools --json",
        description: "确定性校验 ASSET_MANIFEST.md 合规/预算台账并探测可选外部资产工具状态",
        scriptPath: "scripts/capabilities/check-asset-manifest.mjs",
      },
    ],
    externalTools: [
      {
        id: "ashfox",
        name: "ashfox Assets-as-Code 编译器（可选）",
        kind: "cli",
        optional: true,
        binary: "ashfox",
        envVars: [],
        setupHint: "在 Node 24+ 环境安装 sigee-hub/ashfox CLI 后，可将 .ashfox 源码编译为带骨骼 GLB、九宫格 UI 与立体声音效。",
        fallbackHint: "未安装时自动走 Tier 0 降级：Three.js 程序化几何 + 纯 Shader VFX + Canvas/SVG 2D + Web Audio 合成，零依赖开箱可用。",
      },
      {
        id: "rembg",
        name: "rembg 角色精灵去背景抠图（可选）",
        kind: "cli",
        optional: true,
        binary: "rembg",
        envVars: [],
        setupHint: "安装 Python rembg CLI 可对外部生成的角色原画执行自动软抠图与透明通道归一化。",
        fallbackHint: "未安装时自动使用透明背景程序化 Canvas/SVG 绘制或纯色关键帧占位，保证角色资产立即可用。",
      },
      {
        id: "blender",
        name: "Blender 本地 3D 精修与骨骼绑定（可选）",
        kind: "dcc",
        optional: true,
        binary: "blender",
        envVars: [],
        setupHint: "本机安装 Blender 并加入 PATH 后，可执行本地高精 3D 网格减面、UV 烘焙与骨骼动作导出。",
        fallbackHint: "未安装时自动使用 Three.js 程序化几何 + 弹簧/摆动程序化动画与 CC0 开源 GLB，零阻塞运行。",
      },
      {
        id: "cloud-asset-api",
        name: "云端多模态生成 API（生图/3D/音频，可选且需审批）",
        kind: "api",
        optional: true,
        envVars: ["SCENARIO_API_KEY", "MESHY_API_KEY", "TRIPO_API_KEY", "ELEVENLABS_API_KEY"],
        setupHint: "配置对应供应商官方 API Key 后按需启用，调用前强制弹出消费前估价审批。",
        fallbackHint: "未配置付费 API Key 时全程走 Tier 0/1 零费用资产管线，绝不阻塞游戏原型开发。",
      },
    ],
  },
  {
    id: "cap-gs-game-qa-blind-review-and-gate",
    slug: "gs-game-qa-blind-review-and-gate",
    name: "游戏可玩性独立盲审与工程门禁",
    category: "qa",
    description:
      "作者不自评独立盲审、window.__gsGame 无头试玩观测契约、Hard Fail/P1/P2 分级止损与防篡改 QA 留证报告。",
    contentMd: loadRepoSkillMarkdown(
      "gs-game-qa-blind-review-and-gate",
      [
        "# 游戏可玩性独立盲审与工程门禁（gs-game-qa-blind-review-and-gate）",
        "",
        "## 核心铁律",
        "1. **作者不自评**：在独立上下文中以 `docs/design/GDD.md` + 固定 Rubric + 真实运行态交互截图打分，严禁只读代码臆断通过。",
        "2. **Web 无头试玩契约（`window.__gsGame`）**：游戏暴露 `window.__gsGame?.getState()` 返回 `{ phase, score, hp, level, entitiesCount, errors }`，供 Playwright 断言真实键鼠操作流。",
        "3. **分级止损门禁**：Hard Fail（`console.error`/`pageerror` > 0、白屏、核心交互无响应、模板残留、破坏 `CONSTRAINTS.md` 或门禁失败）一票否决；P1 发布前必修；P2 归档 Backlog。",
        "4. **防篡改留证**：落盘 `docs/qa/<milestone>-qa-report.md`，记录 Git SHA、门禁退出码、0 console errors 断言与 `docs/screenshots/*.png` 实机截图。",
      ].join("\n"),
    ),
    preferredAgentId: null,
    requiredLocks: [],
    requiredTools: [],
    checklist: [
      "是否在独立上下文基于真实运行态（而非仅读代码）完成验收？",
      "是否记录 Git SHA、确定性门禁结果、0 console errors 断言与多状态实机截图？",
      "是否明确分级列出 Hard Fail / P1 / P2 清单及最终放行结论？",
    ],
    expectedOutputs: ["docs/qa/<milestone>-qa-report.md", "docs/screenshots/*.png"],
    tags: ["builtin", "p0", "qa", "blind-review", "gate", "playwright", "web"],
    engines: ["web", "unity", "godot", "custom"],
    taskTypes: ["qa_verify"],
    license: "Apache-2.0 / MIT",
    upstream:
      "nexu-io/opengame (review-rubric, game-gates, game-flow), effekseer-vfx-skill (blind review), unclebob/ub-mode",
    toolScripts: [
      {
        name: "verify-ui-real",
        command: "TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run verify:ui-real",
        description: "零 Mock 真实服务端 + 无头 Chromium CDP 校验（0 console errors 与三栏几何）",
        scriptPath: "scripts/verify-web-real.mjs",
      },
    ],
    externalTools: [
      {
        id: "headless-chromium",
        name: "无头 Chromium / Playwright 试玩环境（可选）",
        kind: "cli",
        optional: true,
        binary: "npx",
        envVars: ["CHROME_EXECUTABLE"],
        setupHint: "使用本机 Chrome/Edge 或 Playwright Chromium 缓存即可运行真实点击流与 1360x860 截图留证。",
        fallbackHint: "无图形浏览器环境时自动降级为 HTTP API + 无头逻辑回归测试，并在 QA 报告中显式标注 UI 实机截图为 [待验证]。",
      },
    ],
  },
];

interface BuiltInWorkflowDef {
  id: string;
  slug: string;
  name: string;
  category: CapabilityCategory;
  description: string;
  stages: WorkflowStageDef[];
}

const BUILT_IN_WORKFLOW_TEMPLATES: ReadonlyArray<BuiltInWorkflowDef> = [
  {
    id: "wf-new-feature-e2e",
    slug: "new-feature-e2e",
    name: "新玩法 / 新功能端到端",
    category: "workflow",
    description: "从方案配表确认 → 并行研发代码与 UI 资源 → 自动化冒烟留证 → 最终效果拍板。",
    stages: [
      {
        key: "design",
        name: "1. 玩法方案与数据结构设计",
        descriptionTemplate: "结合工程现状完成详细玩法设计、边界处理与配表设计，提交方案供制作人拍板。",
        taskType: "design",
        capabilitySlugs: ["game-design-spec"],
        capabilityIds: [],
        dependsOn: [],
        preferredAgentId: null,
        requireGate: true,
        gateType: "design_approval",
        workspaceMode: "inherit",
      },
      {
        key: "code",
        name: "2a. 功能代码实现与编译验证",
        descriptionTemplate: "依据已确认方案完成代码实现、配置更新与工程编译验证。",
        taskType: "code",
        capabilitySlugs: ["gameplay-code-impl", "unity-compile-verify"],
        capabilityIds: [],
        dependsOn: ["design"],
        preferredAgentId: null,
        requireGate: false,
        gateType: "custom",
        workspaceMode: "inherit",
      },
      {
        key: "art",
        name: "2b. UI 原型与视觉资产准备",
        descriptionTemplate: "制作并导出所需 UI 界面/视觉资产预览，与工程实现并行推进。",
        taskType: "art",
        capabilitySlugs: ["ui-prototype-assets"],
        capabilityIds: [],
        dependsOn: ["design"],
        preferredAgentId: null,
        requireGate: true,
        gateType: "art_style_review",
        workspaceMode: "inherit",
      },
      {
        key: "qa",
        name: "3. 自动化运行冒烟与交付验收",
        descriptionTemplate: "集成代码与资源后执行真实跑测、截图留证与回归报告。",
        taskType: "qa",
        capabilitySlugs: ["automated-qa-smoke"],
        capabilityIds: [],
        dependsOn: ["code", "art"],
        preferredAgentId: null,
        requireGate: true,
        gateType: "playable_qa_review",
        workspaceMode: "inherit",
      },
    ],
  },
  {
    id: "wf-ui-production-flow",
    slug: "ui-production-flow",
    name: "UI 界面快速生产流水线",
    category: "art",
    description: "交互 HTML 原型确认 → 美术资产与代码接入 → 真实运行点击截图验收。",
    stages: [
      {
        key: "prototype",
        name: "1. UI 交互原型与视觉定调",
        descriptionTemplate: "制作可交互 HTML 原型或高清视觉稿，上传供制作人体验拍板。",
        taskType: "art",
        capabilitySlugs: ["ui-prototype-assets"],
        capabilityIds: [],
        dependsOn: [],
        preferredAgentId: null,
        requireGate: true,
        gateType: "interactive_review",
        workspaceMode: "inherit",
      },
      {
        key: "implement",
        name: "2. 引擎 UI 组装与逻辑绑定",
        descriptionTemplate: "将定稿原型落地为引擎 UI 结构、数据绑定与编译验证。",
        taskType: "code",
        capabilitySlugs: ["gameplay-code-impl", "unity-compile-verify"],
        capabilityIds: [],
        dependsOn: ["prototype"],
        preferredAgentId: null,
        requireGate: false,
        gateType: "custom",
        workspaceMode: "inherit",
      },
      {
        key: "verify",
        name: "3. 真实点击流与截图验收",
        descriptionTemplate: "在运行态真实点击界面关键入口并截取实机图供最终验收。",
        taskType: "qa",
        capabilitySlugs: ["automated-qa-smoke"],
        capabilityIds: [],
        dependsOn: ["implement"],
        preferredAgentId: null,
        requireGate: true,
        gateType: "playable_qa_review",
        workspaceMode: "inherit",
      },
    ],
  },
  {
    id: "wf-balance-level-tuning",
    slug: "balance-level-tuning",
    name: "数值配表与心流模拟调优",
    category: "config",
    description: "分析当前关卡/数值配置 → 修改调优并跑模拟验证 → 查看报告拍板落表。",
    stages: [
      {
        key: "analyze",
        name: "1. 现状配置盘点与调优目标拆解",
        descriptionTemplate: "盘点目标模块与配置表参数范围，明确本次数值或关卡曲线预期。",
        taskType: "design",
        capabilitySlugs: ["game-design-spec"],
        capabilityIds: [],
        dependsOn: [],
        preferredAgentId: null,
        requireGate: false,
        gateType: "design_approval",
        workspaceMode: "inherit",
      },
      {
        key: "tune",
        name: "2. 配表调整与心流回归模拟",
        descriptionTemplate: "按目标更新配置参数，执行导出校验及模拟报告对比。",
        taskType: "config",
        capabilitySlugs: ["game-config-balance", "automated-qa-smoke"],
        capabilityIds: [],
        dependsOn: ["analyze"],
        preferredAgentId: null,
        requireGate: true,
        gateType: "playable_qa_review",
        workspaceMode: "inherit",
      },
    ],
  },
  {
    id: "wf-quick-fix-iterate",
    slug: "quick-fix-iterate",
    name: "快速修 Bug / 小功能迭代",
    category: "engineering",
    description: "定位并修复问题或落地轻量改动 → 工程编译校验 → 交付确认。",
    stages: [
      {
        key: "fix",
        name: "1. 定位实现与工程编译验证",
        descriptionTemplate: "排查根因并完成最小化干净修复，刷新工程验证无编译报错。",
        taskType: "code",
        capabilitySlugs: ["gameplay-code-impl", "unity-compile-verify"],
        capabilityIds: [],
        dependsOn: [],
        preferredAgentId: null,
        requireGate: true,
        gateType: "custom",
        workspaceMode: "inherit",
      },
    ],
  },
  {
    id: "wf-web-game-p0-e2e",
    slug: "web-game-p0-e2e",
    name: "Web 游戏完整创作闭环（P0 能力包）",
    category: "workflow",
    description:
      "参考调研与 DESIGN.md 定调 → 1 页 GDD 与无头数值平衡 → Web UI 与起步资产管线 → 独立盲审 QA 留证。",
    stages: [
      {
        key: "research",
        name: "1. 参考调研与设计合约定调",
        descriptionTemplate:
          "采集参考与竞品证据，输出 docs/design/research-*.md 与包含色板/禁忌清单的 docs/art/DESIGN.md。",
        taskType: "design",
        capabilitySlugs: ["gs-product-research-and-ref-contract"],
        capabilityIds: [],
        dependsOn: [],
        preferredAgentId: null,
        requireGate: false,
        gateType: "design_approval",
        workspaceMode: "inherit",
      },
      {
        key: "design",
        name: "2. 1 页策划简报与玩法数值仿真",
        descriptionTemplate:
          "产出带 [locked]/[target]/[assumption] 标记的 docs/design/GDD.md 与无头平衡模拟报告。",
        taskType: "design",
        capabilitySlugs: ["gs-game-brief-and-gdd", "gs-gameplay-systems-and-balance"],
        capabilityIds: [],
        dependsOn: ["research"],
        preferredAgentId: null,
        requireGate: true,
        gateType: "design_approval",
        workspaceMode: "inherit",
      },
      {
        key: "ui_and_assets",
        name: "3. Web 游戏 UI 与起步资产实现",
        descriptionTemplate:
          "按 DESIGN.md 与 Tier 0-3 铁律完成事件驱动 HUD、反廉价感校验、场景/角色/特效/Web Audio 资产及 ASSET_MANIFEST.md。",
        taskType: "art",
        capabilitySlugs: [
          "gs-web-game-ui-and-anti-slop",
          "gs-web-asset-pipeline-starter",
        ],
        capabilityIds: [],
        dependsOn: ["design"],
        preferredAgentId: null,
        requireGate: true,
        gateType: "art_style_review",
        workspaceMode: "inherit",
      },
      {
        key: "qa_blind_review",
        name: "4. 独立上下文盲审 QA 与门禁留证",
        descriptionTemplate:
          "基于 window.__gsGame 与真实运行态执行盲审打分、0 console errors 断言与实机截图归档。",
        taskType: "qa",
        capabilitySlugs: ["gs-game-qa-blind-review-and-gate"],
        capabilityIds: [],
        dependsOn: ["ui_and_assets"],
        preferredAgentId: null,
        requireGate: true,
        gateType: "playable_qa_review",
        workspaceMode: "inherit",
      },
    ],
  },
];

/** 幂等初始化通用能力执行席位、内置游戏能力包与工作流模板 */
export function seedBuiltInCapabilitiesAndWorkflows(db: Database.Database): void {
  const now = Date.now();
  const hasWorkflowTable = Boolean(
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'workflow_templates' LIMIT 1",
      )
      .get(),
  );
  if (!hasWorkflowTable) {
    return;
  }

  db.transaction(() => {
    // 1. 通用自动执行席位（跨项目零手动绑定即可按能力包调度）
    const existingAuto = db
      .prepare("SELECT id FROM members WHERE id = ? LIMIT 1")
      .get(AUTO_WORKER_MEMBER_ID) as { id: string } | undefined;
    if (!existingAuto) {
      const defaultRole = db
        .prepare("SELECT id FROM role_profiles WHERE slug = 'client-dev' LIMIT 1")
        .get() as { id: string } | undefined;
      if (defaultRole) {
        db.prepare(
          `INSERT INTO members (
             id, kind, display_name, role_profile_id, user_id,
             preferred_runner_id, agent_override_json, is_active
           )
           VALUES (?, 'agent', '工作室能力引擎', ?, NULL, NULL, '{}', 1)`,
        ).run(AUTO_WORKER_MEMBER_ID, defaultRole.id);
      }
    }

    // 2. 内置能力包（含旧 6 + P0 6 + Capability Pack v2 21 包；按 slug 幂等写入并回填结构化元数据）
    const allBuiltInCaps: ReadonlyArray<BuiltInCapabilityV2Def> = [
      ...BUILT_IN_CAPABILITY_PACKS,
      ...loadBuiltInCapabilityV2Packs(),
    ];
    const findSkillBySlug = db.prepare(
      `SELECT id, source_kind, version, content_md
       FROM skills WHERE scope = 'studio' AND slug = ? LIMIT 1`,
    );
    const insertSkill = db.prepare(
      `INSERT INTO skills (
         id, slug, scope, project_id, name, description, version,
         content_md, bundle_path, content_hash,
         required_tools_json, required_locks_json,
         category, preferred_agent_id, checklist_json, expected_outputs_json,
         source_kind, source_path, tags_json,
         engines_json, task_types_json, genres_json, license, upstream,
         external_tools_json, tool_scripts_json,
         engine_role, owner_role, cli_spec_json, cui_spec_json, ui_spec_json, prompt_layers_json,
         created_at, updated_at
       )
       VALUES (?, ?, 'studio', NULL, ?, ?, 1, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'builtin', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const backfillBuiltinMetadata = db.prepare(
      `UPDATE skills
       SET engines_json = CASE WHEN engines_json = '[]' OR engines_json IS NULL THEN ? ELSE engines_json END,
           task_types_json = CASE WHEN task_types_json = '[]' OR task_types_json IS NULL THEN ? ELSE task_types_json END,
           genres_json = CASE WHEN genres_json = '[]' OR genres_json IS NULL THEN ? ELSE genres_json END,
           license = COALESCE(license, ?),
           upstream = COALESCE(upstream, ?),
           external_tools_json = CASE WHEN external_tools_json = '[]' OR external_tools_json IS NULL THEN ? ELSE external_tools_json END,
           tool_scripts_json = CASE WHEN tool_scripts_json = '[]' OR tool_scripts_json IS NULL THEN ? ELSE tool_scripts_json END,
           engine_role = COALESCE(engine_role, ?),
           owner_role = COALESCE(owner_role, ?),
           cli_spec_json = COALESCE(cli_spec_json, ?),
           cui_spec_json = COALESCE(cui_spec_json, ?),
           ui_spec_json = COALESCE(ui_spec_json, ?),
           prompt_layers_json = COALESCE(prompt_layers_json, ?)
       WHERE id = ? AND source_kind = 'builtin'`,
    );
    const backfillUnmodifiedBuiltinContent = db.prepare(
      `UPDATE skills
       SET content_md = ?,
           content_hash = ?,
           checklist_json = ?,
           expected_outputs_json = ?,
           updated_at = ?
       WHERE id = ? AND source_kind = 'builtin' AND version = 1`,
    );

    const resolvedIdBySlug = new Map<string, string>();
    for (const cap of allBuiltInCaps) {
      const existing = findSkillBySlug.get(cap.slug) as
        | { id: string; source_kind?: string; version?: number; content_md?: string }
        | undefined;
      if (existing) {
        if (existing.source_kind === "builtin") {
          backfillBuiltinMetadata.run(
            stringifyJson(cap.engines ?? []),
            stringifyJson(cap.taskTypes ?? []),
            stringifyJson(cap.genres ?? []),
            cap.license ?? null,
            cap.upstream ?? null,
            stringifyJson(cap.externalTools ?? []),
            stringifyJson(cap.toolScripts ?? []),
            cap.engineRole ?? null,
            cap.ownerRole ?? null,
            cap.cliSpec ? stringifyJson(cap.cliSpec) : null,
            cap.cuiSpec ? stringifyJson(cap.cuiSpec) : null,
            cap.uiSpec ? stringifyJson(cap.uiSpec) : null,
            cap.promptLayers ? stringifyJson(cap.promptLayers) : null,
            existing.id,
          );
          if (
            (existing.version ?? 1) === 1 &&
            (existing.content_md ?? "") !== cap.contentMd
          ) {
            backfillUnmodifiedBuiltinContent.run(
              cap.contentMd,
              computeSkillContentHash(cap.contentMd, null),
              stringifyJson(cap.checklist),
              stringifyJson(cap.expectedOutputs),
              now,
              existing.id,
            );
          }
        }
        resolvedIdBySlug.set(cap.slug, existing.id);
        continue;
      }
      insertSkill.run(
        cap.id,
        cap.slug,
        cap.name,
        cap.description,
        cap.contentMd,
        computeSkillContentHash(cap.contentMd, null),
        stringifyJson(cap.requiredTools),
        stringifyJson(cap.requiredLocks),
        cap.category,
        cap.preferredAgentId,
        stringifyJson(cap.checklist),
        stringifyJson(cap.expectedOutputs),
        stringifyJson(cap.tags),
        stringifyJson(cap.engines ?? []),
        stringifyJson(cap.taskTypes ?? []),
        stringifyJson(cap.genres ?? []),
        cap.license ?? null,
        cap.upstream ?? null,
        stringifyJson(cap.externalTools ?? []),
        stringifyJson(cap.toolScripts ?? []),
        cap.engineRole ?? null,
        cap.ownerRole ?? null,
        cap.cliSpec ? stringifyJson(cap.cliSpec) : null,
        cap.cuiSpec ? stringifyJson(cap.cuiSpec) : null,
        cap.uiSpec ? stringifyJson(cap.uiSpec) : null,
        cap.promptLayers ? stringifyJson(cap.promptLayers) : null,
        now,
        now,
      );
      resolvedIdBySlug.set(cap.slug, cap.id);
    }

    // 3. 内置工作流模板（含 v2 双引擎全链路模板）
    const allBuiltInWorkflows = [
      ...BUILT_IN_WORKFLOW_TEMPLATES,
      ...BUILT_IN_V2_WORKFLOW_TEMPLATES,
    ];
    const findWfBySlug = db.prepare(
      "SELECT id FROM workflow_templates WHERE scope = 'studio' AND slug = ? LIMIT 1",
    );
    const insertWf = db.prepare(
      `INSERT INTO workflow_templates (
         id, slug, name, description, category, scope, project_id,
         is_builtin, stages_json, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, ?, 'studio', NULL, 1, ?, ?, ?)`,
    );

    for (const wf of allBuiltInWorkflows) {
      if (findWfBySlug.get(wf.slug)) {
        continue;
      }
      const stagesWithIds = wf.stages.map((st) => ({
        ...st,
        capabilityIds: st.capabilitySlugs
          .map((slug) => resolvedIdBySlug.get(slug))
          .filter((id): id is string => Boolean(id)),
      }));
      insertWf.run(
        wf.id,
        wf.slug,
        wf.name,
        wf.description,
        wf.category,
        stringifyJson(stagesWithIds),
        now,
        now,
      );
    }
  })();
}
