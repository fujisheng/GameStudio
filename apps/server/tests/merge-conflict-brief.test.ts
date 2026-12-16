import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  classifyConflictFeatureArea,
  deriveLegacyMergeConflictBrief,
  isMergeConflictBrief,
  stripRawFileListFromConflictText,
} from "@gamestudio/protocol";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { buildMergeConflictBrief } from "../src/scheduling/merge-conflict-brief.js";
import type { MergeQueueItem, SchedulingTicket } from "../src/scheduling/types.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("MergeConflictBrief protocol helpers & server feature-first extractor (TDD)", () => {
  let tmpRoot: string;
  let db: ReturnType<typeof openDatabase>;
  const projectId = "proj-conflict-brief";
  const now = 1_797_139_106_187;

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-merge-brief-"));
    db = openDatabase(path.join(tmpRoot, "data"));
    runMigrations(db);
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(projectId, "gamestudio", "GameStudio", "web", 50, now, now);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("1. maps repository & game file paths to human-readable feature areas and strips raw file lists", () => {
    expect(classifyConflictFeatureArea("apps/web/src/components/MarkdownContent.tsx")).toBe(
      "Markdown 富内容渲染与插件扩展",
    );
    expect(classifyConflictFeatureArea("apps/server/src/http/range-stream.ts")).toBe(
      "服务端接口与媒体流服务",
    );
    expect(classifyConflictFeatureArea("apps/web/src/components/StudioSettingsView.tsx")).toBe(
      "设置中心与交互偏好",
    );
    expect(classifyConflictFeatureArea("apps/web/src/components/ProjectDispatcherChatView.tsx")).toBe(
      "总控与协同对话流界面",
    );
    expect(classifyConflictFeatureArea("apps/web/src/index.css")).toBe(
      "全站样式系统与响应式布局",
    );
    expect(classifyConflictFeatureArea("docs/_ledger/CONSTRAINTS.md")).toBe(
      "架构约束账本与规划文档",
    );
    expect(classifyConflictFeatureArea(".gamestudio/ledger/CONSTRAINTS.md")).toBe(
      "架构约束账本与规划文档",
    );
    expect(classifyConflictFeatureArea("Client/Config/Excel/战斗配置表.xlsx")).toBe(
      "游戏数值配表与资产",
    );
    expect(classifyConflictFeatureArea("Assets/Scripts/Combat/SkillSystem.cs")).toBe(
      "游戏前端与客户端玩法逻辑",
    );

    const cleaned = stripRawFileListFromConflictText(
      "L1 Integrator 在 2 轮内未能解决冲突 (apps/server/src/http/range-stream.ts, apps/web/src/components/MarkdownContent.tsx)",
    );
    expect(cleaned).not.toContain("apps/server/src/http/range-stream.ts");
    expect(cleaned).not.toContain("MarkdownContent.tsx");
    expect(cleaned).toContain("未能自动解决冲突");
  });

  it("2. derives readable feature points cleanly for legacy pending merge decision payloads", () => {
    const legacy = deriveLegacyMergeConflictBrief(
      {
        mergeQueueDecision: true,
        ticketId: "tkt-38ca01ec",
        worktreePath: "/Volumes/FData/GameStudio/.gamestudio/worktrees/38ca01ec-markdown",
        conflictingFiles: [
          "apps/server/src/http/range-stream.ts",
          "apps/server/src/http/routes/dispatch.routes.ts",
          "apps/web/src/components/MarkdownContent.tsx",
          "apps/web/src/components/ProjectKnowledgeBaseView.tsx",
          "apps/web/src/components/StudioSettingsView.tsx",
          "apps/web/src/index.css",
        ],
      },
      {
        title: "合并审批 / 冲突裁决：Markdown 渲染能力补齐与插件化扩展架构",
        question:
          "L1 Integrator 在 2 轮内未能解决冲突 (apps/server/src/http/range-stream.ts, apps/web/src/components/MarkdownContent.tsx)",
      },
    );

    expect(legacy).not.toBeNull();
    expect(isMergeConflictBrief(legacy)).toBe(true);
    expect(legacy!.headline).not.toContain("range-stream.ts");
    expect(legacy!.headline).not.toContain("MarkdownContent.tsx");
    expect(legacy!.featurePoints.length).toBeGreaterThanOrEqual(4);
    expect(legacy!.featurePoints.map((fp) => fp.featureArea)).toEqual(
      expect.arrayContaining([
        "Markdown 富内容渲染与插件扩展",
        "服务端接口与媒体流服务",
        "Wiki 知识库与项目文档视图",
        "设置中心与交互偏好",
        "全站样式系统与响应式布局",
      ]),
    );
    expect(legacy!.codeDetails.map((d) => d.path)).toEqual(
      expect.arrayContaining([
        "apps/server/src/http/range-stream.ts",
        "apps/web/src/components/MarkdownContent.tsx",
      ]),
    );
  });

  it("3. builds feature-first brief from live DB history, flags likely duplicate merged ticket, and collects conflict points without exposing raw paths in headline", () => {
    // Seed already-merged duplicate ticket tkt-a113dec0 and sibling ticket tkt-860a9011
    db.prepare(
      `INSERT INTO scheduling_tickets (
         id, project_id, title, mandate, role_label, status, workspace_mode,
         latest_report_json, merge_commit_sha, created_at, updated_at, ended_at
       ) VALUES (?, ?, ?, ?, ?, 'merged', 'isolated_worktree', ?, ?, ?, ?, ?)`,
    ).run(
      "tkt-a113dec0",
      projectId,
      "Markdown 渲染能力补齐与插件化扩展架构（重发）：架构图/代码脚本/视频预览等，并为后续插件铺路",
      "完成 Markdown 富内容渲染能力补齐与插件化架构改造",
      "Rich Content & Extension Architecture Engineer",
      JSON.stringify({
        state: "ready",
        summary:
          "完成 Markdown 富内容渲染补齐（Mermaid SVG 图表、脚本分词高亮、206/416 Range 流式音视频、Alerts/折叠/LaTeX）与插件化注册表，接入设置中心启停开关。",
        taskReport: {
          schemaVersion: 1,
          ticketId: "tkt-a113dec0",
          title: "Markdown 渲染能力补齐与插件化扩展架构（重发）",
          status: "completed",
          scope: {
            changedFiles: [
              "apps/web/src/components/MarkdownContent.tsx",
              "apps/server/src/http/range-stream.ts",
              "apps/web/src/components/StudioSettingsView.tsx",
              "apps/web/src/components/ProjectKnowledgeBaseView.tsx",
              "apps/web/src/index.css",
            ],
          },
          outcome: { achieved: "已合入主干 6 插件架构与设置中心开关" },
        },
      }),
      "1aff618b53b534518da4e7b28f085ea5e7001414",
      now - 5000,
      now - 2000,
      now - 2000,
    );

    db.prepare(
      `INSERT INTO scheduling_merge_queue (
         id, project_id, ticket_id, status, tier, merge_strategy, require_approval,
         conflicting_files_json, merged_commit_sha, created_at, updated_at, merged_at
       ) VALUES (?, ?, ?, 'merged', 'L1', 'no_ff', 0, ?, ?, ?, ?, ?)`,
    ).run(
      "mq-a113",
      projectId,
      "tkt-a113dec0",
      JSON.stringify(["apps/web/src/index.css"]),
      "1aff618b53b534518da4e7b28f085ea5e7001414",
      now - 3000,
      now - 2000,
      now - 2000,
    );

    db.prepare(
      `INSERT INTO scheduling_tickets (
         id, project_id, title, mandate, role_label, status, workspace_mode,
         latest_report_json, merge_commit_sha, created_at, updated_at, ended_at
       ) VALUES (?, ?, ?, ?, ?, 'merged', 'isolated_worktree', ?, ?, ?, ?, ?)`,
    ).run(
      "tkt-860a9011",
      projectId,
      "文字溢出修复：文档与任务报告等视图左侧标题栏文字超出容器，并巡检全站同类溢出",
      "修复左侧标题栏溢出",
      "Frontend Layout Defect Engineer",
      JSON.stringify({
        state: "ready",
        summary: "完成全站文字溢出与 @container 容器查询布局治理。",
        taskReport: {
          schemaVersion: 1,
          ticketId: "tkt-860a9011",
          title: "文字溢出修复",
          status: "completed",
          scope: {
            changedFiles: [
              "apps/web/src/components/ProjectKnowledgeBaseView.tsx",
              "apps/web/src/components/DiscussionsView.tsx",
              "apps/web/src/index.css",
            ],
          },
          outcome: { achieved: "已治理全站溢出与窄屏布局" },
        },
      }),
      "58c5ac821950bcbb2996944d523d49803797215f",
      now - 6000,
      now - 1000,
      now - 1000,
    );

    const incomingTicket: SchedulingTicket = {
      id: "tkt-38ca01ec",
      projectId,
      title: "Markdown 渲染能力补齐与插件化扩展架构：架构图/代码脚本/视频预览等，并为后续插件铺路",
      mandate: "目标：补齐 Markdown 富文本渲染并完成插件化微内核改造。",
      roleLabel: "Rich Content & Extension Architecture Engineer",
      status: "merge_blocked",
      workspaceMode: "isolated_worktree",
      worktreePath: null,
      branchName: "gs/ticket/38ca01ec-markdown",
      baseGitRef: "6eb7d96",
      targetBranch: "main",
      mergeCommitSha: null,
      retainedReason: null,
      dependsOn: [],
      originMessageId: null,
      activeAssignmentId: null,
      providerId: "opencode2",
      modelId: null,
      latestReport: {
        state: "ready",
        summary:
          "完成 Markdown 富文本渲染能力全量补齐与插件化微内核扩展架构改造，支持设置中心插件启停。",
      },
      humanAction: null,
      handedBackTriggers: [],
      createdAt: now - 8000,
      updatedAt: now,
      endedAt: null,
    };

    const mergeItem: MergeQueueItem = {
      id: "mq-0a81f938",
      projectId,
      ticketId: incomingTicket.id,
      status: "needs_human",
      tier: "L2",
      mergeStrategy: "no_ff",
      requireApproval: false,
      conflictingFiles: [
        "apps/server/src/http/range-stream.ts",
        "apps/server/src/http/routes/dispatch.routes.ts",
        "apps/web/src/components/MarkdownContent.tsx",
        "apps/web/src/components/ProjectKnowledgeBaseView.tsx",
        "apps/web/src/components/StudioSettingsView.tsx",
        "apps/web/src/components/DiscussionsView.tsx",
        "apps/web/src/index.css",
      ],
      gateReport: null,
      integratorAttempts: 2,
      mergedCommitSha: null,
      lastError:
        "L1 Integrator 在 2 轮内未能解决冲突 (apps/server/src/http/range-stream.ts, apps/web/src/components/MarkdownContent.tsx)",
      createdAt: now - 1000,
      updatedAt: now,
      mergedAt: null,
    };

    const brief = buildMergeConflictBrief({
      db,
      projectId,
      ticket: incomingTicket,
      mergeItem,
      projectRoot: tmpRoot,
    });

    expect(brief.headline).not.toContain("apps/server/src/http/range-stream.ts");
    expect(brief.headline).not.toContain("MarkdownContent.tsx");
    expect(brief.recommendation).toContain("tkt-a113dec0");

    const dup = brief.overlappingMergedTickets.find((t) => t.ticketId === "tkt-a113dec0");
    const sibling = brief.overlappingMergedTickets.find((t) => t.ticketId === "tkt-860a9011");
    expect(dup?.isLikelyDuplicate).toBe(true);
    expect(sibling?.isLikelyDuplicate).toBe(false);

    expect(brief.featurePoints.length).toBeGreaterThanOrEqual(4);
    const mdFeature = brief.featurePoints.find(
      (fp) => fp.featureArea === "Markdown 富内容渲染与插件扩展",
    );
    expect(mdFeature).toBeDefined();
    expect(mdFeature?.incomingChange).toContain("Markdown");
    expect(mdFeature?.mainlineChange).toContain("tkt-a113dec0");
    expect(mdFeature?.files).toContain("apps/web/src/components/MarkdownContent.tsx");

    expect(brief.codeDetails.length).toBe(7);
    expect(brief.codeDetails.map((d) => d.path)).toContain("apps/server/src/http/range-stream.ts");
  });
});
