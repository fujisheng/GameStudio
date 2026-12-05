import crypto from "node:crypto";
import type Database from "better-sqlite3";
import type {
  RoleDepartment,
  RolePermissions,
  RoleTier,
  WorkspaceMode,
} from "@gamestudio/protocol";
import { ensureRowExists, stringifyJson } from "./json-helpers.js";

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
      "负责项目架构规划、Epic 需求拆解、跨部门任务排期与关键审批闸门把控，确保研发目标按里程碑交付。",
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
