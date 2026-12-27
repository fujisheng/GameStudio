import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  CapabilityDoctorReport,
  Project,
  Skill,
  SkillReadinessReport,
  TaskReportDiffFileSummary,
} from "@gamestudio/protocol";
import {
  buildThemeCssVariables,
  STUDIO_THEMES,
} from "../src/lib/themes";
import { getDiffFileStatusMeta } from "../src/lib/report-diff-utils";
import { priorityBadgeClass, taskStatusBadgeClass } from "../src/lib/format";
import { buildCapabilityToolInventory } from "../src/lib/capability-tools";
import {
  api,
  type DispatchOverview,
  type ProjectExecutionTrace,
  type ProjectKnowledgeListing,
  type ProjectTaskReportsResponse,
  type StudioGlobalBoardResponse,
  type StudioGlobalDispatchMessage,
  type StudioGlobalThread,
  type TaskReportRecord,
} from "../src/lib/api";

const mockStudioState: Record<string, unknown> = {};

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

import { TaskReportChangedFilesList } from "../src/components/TaskReportChangedFilesList";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import { ProjectCapabilitiesView } from "../src/components/ProjectCapabilitiesView";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { StudioGlobalBoardView } from "../src/components/StudioGlobalBoardView";
import { StudioGlobalDispatcherChatView } from "../src/components/StudioGlobalDispatcherChatView";
import { QuickTriageView } from "../src/components/QuickTriageView";
import { ExecutionTraceNetworkView } from "../src/components/ExecutionTraceNetworkView";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";

const WEB_ROOT = path.resolve(__dirname, "..");
const COMPONENTS_DIR = path.join(WEB_ROOT, "src/components");
const LIB_DIR = path.join(WEB_ROOT, "src/lib");

function walkFiles(dir: string, exts: string[]): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results.sort();
}

function extractJsxOpeningTags(source: string, tagName: string): string[] {
  const tags: string[] = [];
  const prefix = `<${tagName}`;
  let idx = 0;
  while (idx < source.length) {
    const start = source.indexOf(prefix, idx);
    if (start === -1) break;
    const nextChar = source[start + prefix.length];
    if (nextChar && !/[\s/>]/.test(nextChar)) {
      idx = start + prefix.length;
      continue;
    }
    let braceDepth = 0;
    let inQuote: '"' | "'" | "`" | null = null;
    let i = start + prefix.length;
    while (i < source.length) {
      const ch = source[i]!;
      const prev = i > 0 ? source[i - 1] : "";
      if (inQuote) {
        if (ch === inQuote && prev !== "\\") {
          inQuote = null;
        }
      } else if (ch === '"' || ch === "'" || ch === "`") {
        inQuote = ch;
      } else if (ch === "{") {
        braceDepth += 1;
      } else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === ">" && braceDepth === 0) {
        tags.push(source.slice(start, i + 1));
        i += 1;
        break;
      }
      i += 1;
    }
    idx = i;
  }
  return tags;
}

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexColor(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractCssBlock(css: string, selector: string): string {
  const idx = css.indexOf(selector);
  if (idx < 0) return "";
  const openIdx = css.indexOf("{", idx);
  if (openIdx < 0) return "";
  let depth = 0;
  for (let i = openIdx; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(openIdx + 1, i);
    }
  }
  return "";
}

function extractCssVars(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /(--gs-[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(block)) !== null) {
    out[match[1]!] = match[2]!.trim();
  }
  return out;
}

function makeBaseStudioState(): Record<string, unknown> {
  const now = 1_765_500_000_000;
  const project: Project = {
    id: "proj-1",
    slug: "star-runner",
    name: "StarRunner",
    description: "Web action game",
    engineType: "web",
    priority: 90,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: now,
    updatedAt: now,
  };
  const overview: DispatchOverview = {
    projects: [
      {
        projectId: "proj-1",
        projectName: "StarRunner",
        slug: "star-runner",
        engineType: "web",
        status: "working",
        activeWorkersCount: 1,
        totalJobsCount: 3,
        doneJobsCount: 1,
        pendingDecisionCount: 1,
        activeGoal: "治理标签色彩",
        latestDigest: "推进中",
        repoPath: "/repo/star-runner",
        dispatcherAgent: "claude",
        dispatcherModel: "claude-opus-4-6",
        updatedAt: now,
      },
    ],
    pendingDecisions: [
      {
        projectId: "proj-1",
        projectName: "StarRunner",
        scope: "project",
        messageId: "dec-1",
        title: "确认配色方案",
        question: "是否启用中性色收敛？",
        options: [{ id: "yes", label: "确认" }],
        createdAt: now,
      },
    ],
    pendingEvolutionCount: 2,
    pendingEvolutions: [
      {
        id: "evo-pass",
        projectId: "proj-1",
        projectName: "StarRunner",
        sourceJobId: "job-1",
        triggerKind: "manual",
        proposalKind: "project_skill",
        slug: "tag-audit",
        title: "标签颜色静态审计规则",
        rationaleMd: "禁止无语义彩色标签",
        evidence: {},
        payload: {},
        verificationStatus: "passed",
        verificationLog: "ok",
        status: "draft",
        targetRef: null,
        createdAt: now,
        resolvedAt: null,
      },
      {
        id: "evo-fail",
        projectId: "proj-1",
        projectName: "StarRunner",
        sourceJobId: "job-2",
        triggerKind: "manual",
        proposalKind: "constraint",
        slug: "bad-rule",
        title: "待修正约束草案",
        rationaleMd: "校验失败样本",
        evidence: {},
        payload: {},
        verificationStatus: "failed",
        verificationLog: "err",
        status: "draft",
        targetRef: null,
        createdAt: now - 1000,
        resolvedAt: null,
      },
    ],
    globalThread: {
      status: "idle",
      activeGoal: "",
      latestDigest: "",
      pendingDecisionCount: 0,
      updatedAt: now,
    },
  };

  return {
    projects: [project],
    selectedProjectId: "proj-1",
    skills: [],
    can: () => true,
    refreshCatalog: vi.fn().mockResolvedValue(undefined),
    setActiveTab: vi.fn(),
    setActiveCapabilityRun: vi.fn(),
    selectedTaskReportId: null,
    setSelectedTaskReportId: vi.fn(),
    openKnowledgeDoc: vi.fn(),
    openExecutionDrawer: vi.fn(),
    openReportFileDiff: vi.fn(),
    executionDrawerOpen: false,
    selectedExecutionJobId: null,
    selectedExecutionDiffFilePath: null,
    openWorkerLiveSession: vi.fn(),
    dispatchVersionByProject: {},
    reportProjectSubviewSignals: vi.fn(),
    reportCompletedJobsSnapshot: vi.fn(),
    isCompletedJobUnread: () => false,
    markCompletedJobSeen: vi.fn(),
    selectedKnowledgePath: null,
    setSelectedKnowledgePath: vi.fn(),
    setProjectKnowledgeCount: vi.fn(),
    openProjectView: vi.fn(),
    openTaskReport: vi.fn(),
    globalBoardVersion: 0,
    openProjectChat: vi.fn(),
    openGlobalChatWithProjects: vi.fn(),
    isProjectOutcomeUnread: () => false,
    markProjectOutcomeSeen: vi.fn(),
    globalDispatchVersion: 0,
    bumpGlobalDispatchVersion: vi.fn(),
    pendingGlobalMentionProjectIds: [],
    setPendingGlobalMentionProjectIds: vi.fn(),
    sendShortcut: "enter",
    markDecisionResolved: vi.fn(),
    dispatchOverview: overview,
    inbox: { blockers: [], gates: [] },
    refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
  };
}

function resetMockStudioState(overrides: Record<string, unknown> = {}) {
  for (const k of Object.keys(mockStudioState)) {
    delete mockStudioState[k];
  }
  Object.assign(mockStudioState, makeBaseStudioState(), overrides);
}

describe("Tag & Badge Color Semantics Governance", () => {
  beforeEach(() => {
    resetMockStudioState();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe("1. Full-Site Static Guards & WCAG AA Contrast", () => {
    it("forbids gs-badge-info and getStatusBadgeClass('info') across all web components and libs", () => {
      const files = [
        ...walkFiles(COMPONENTS_DIR, [".tsx", ".ts"]),
        ...walkFiles(LIB_DIR, [".tsx", ".ts"]),
      ];
      const violations: string[] = [];
      for (const file of files) {
        const content = fs.readFileSync(file, "utf8");
        if (
          /\bgs-badge-info\b/.test(content) ||
          /getStatusBadgeClass\(\s*["']info["']\s*\)/.test(content)
        ) {
          violations.push(path.relative(WEB_ROOT, file));
        }
      }
      expect(violations).toEqual([]);
    });

    it("forbids <button> elements wearing gs-badge-* classes (buttons must use gs-btn-*)", () => {
      const files = walkFiles(COMPONENTS_DIR, [".tsx"]);
      const violations: string[] = [];
      for (const file of files) {
        const content = fs.readFileSync(file, "utf8");
        const buttonOpenTags = extractJsxOpeningTags(content, "button");
        for (const tag of buttonOpenTags) {
          if (/\bgs-badge-(?:success|warning|danger|info|neutral)\b/.test(tag)) {
            violations.push(`${path.relative(WEB_ROOT, file)}: ${tag.replace(/\s+/g, " ").slice(0, 140)}`);
          }
        }
      }
      expect(violations).toEqual([]);
    });

    it("ensures --gs-text-secondary on --gs-surface-subtle satisfies WCAG AA (>= 4.5) across all 32 themes", () => {
      const css = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
      const baseVarsByTheme = {
        light: extractCssVars(extractCssBlock(css, 'html[data-theme="light"]')),
        dark: extractCssVars(extractCssBlock(css, 'html[data-theme="dark"]')),
      };

      for (const preset of STUDIO_THEMES) {
        const vars = {
          ...baseVarsByTheme[preset.mode],
          ...buildThemeCssVariables(preset),
        };
        const fg = vars["--gs-text-secondary"]!;
        const bg = vars["--gs-surface-subtle"]!;
        expect(fg, `${preset.id} --gs-text-secondary`).toMatch(/^#[0-9a-f]{6}$/i);
        expect(bg, `${preset.id} --gs-surface-subtle`).toMatch(/^#[0-9a-f]{6}$/i);
        const ratio = contrastRatio(fg, bg);
        expect(
          ratio,
          `${preset.id} neutral tag contrast (${fg} on ${bg})`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    });
  });

  describe("2. Pure Helpers Semantic Mapping", () => {
    it("neutralizes all git file-change badges in getDiffFileStatusMeta", () => {
      for (const status of [
        "added",
        "modified",
        "deleted",
        "renamed",
        "copied",
        "type_changed",
        "unavailable",
        "unchanged",
      ] as const) {
        const meta = getDiffFileStatusMeta(status);
        expect(meta.badgeClass).toContain("gs-badge-neutral");
        expect(meta.badgeClass).not.toMatch(/gs-badge-(?:success|info|warning|danger)/);
      }
    });

    it("converges taskStatusBadgeClass and priorityBadgeClass to restrained 3-tone + neutral rules", () => {
      expect(taskStatusBadgeClass("in_progress")).toContain("gs-badge-success");
      expect(taskStatusBadgeClass("in_review")).toContain("gs-badge-warning");
      expect(taskStatusBadgeClass("blocked")).toContain("gs-badge-danger");
      expect(taskStatusBadgeClass("changes_requested")).toContain("gs-badge-danger");
      for (const quietStatus of ["done", "queued", "ready", "backlog", "cancelled"] as const) {
        expect(taskStatusBadgeClass(quietStatus)).toContain("gs-badge-neutral");
      }

      expect(priorityBadgeClass("p0")).toContain("gs-badge-danger");
      expect(priorityBadgeClass("p1")).toContain("gs-badge-warning");
      expect(priorityBadgeClass("p2")).toContain("gs-badge-neutral");
      expect(priorityBadgeClass("p3")).toContain("gs-badge-neutral");
    });

    it("neutralizes routine capability readiness/tool tones while keeping cost/missing-required warnings", () => {
      const now = Date.now();
      const baseSkill: Skill = {
        id: "sk-1",
        slug: "demo-skill",
        scope: "studio",
        projectId: null,
        name: "Demo Skill",
        description: "desc",
        version: 1,
        contentMd: "# Demo",
        bundlePath: null,
        contentHash: "h",
        requiredTools: ["node"],
        requiredLocks: [],
        category: "engineering",
        preferredAgentId: null,
        checklist: [],
        expectedOutputs: [],
        sourceKind: "builtin",
        sourcePath: null,
        tags: [],
        engines: ["web"],
        taskTypes: ["coding"],
        genres: [],
        license: null,
        upstream: null,
        status: "active",
        toolScripts: [{ name: "check", command: "node check.mjs", description: "check" }],
        externalTools: [],
        cliSpec: {
          namespace: "demo",
          actions: [
            {
              id: "free-act",
              label: "Free Action",
              description: "free",
              command: "node free.mjs",
              params: [],
              outputs: [],
              requiresApproval: null,
            },
            {
              id: "paid-act",
              label: "Paid Action",
              description: "paid",
              command: "node paid.mjs",
              params: [],
              outputs: [],
              requiresApproval: "cost_estimate",
              estimatedCostUsd: 0.1,
            },
          ],
        },
        createdAt: now,
        updatedAt: now,
      };
      const readiness: SkillReadinessReport = {
        skillId: "sk-1",
        slug: "demo-skill",
        overallStatus: "missing_required",
        summary: "missing",
        tools: [
          {
            id: "opt-tool",
            name: "Optional Tool",
            kind: "cli",
            optional: true,
            available: false,
            detectedVia: null,
            setupHint: "",
            fallbackHint: "fallback",
          },
          {
            id: "req-tool",
            name: "Required Tool",
            kind: "cli",
            optional: false,
            available: false,
            detectedVia: null,
            setupHint: "install",
            fallbackHint: "",
          },
          {
            id: "ready-tool",
            name: "Ready Tool",
            kind: "cli",
            optional: false,
            available: true,
            detectedVia: "/usr/bin/ready",
            setupHint: "",
            fallbackHint: "",
          },
        ],
      };

      const inv = buildCapabilityToolInventory(baseSkill, readiness);
      expect(inv.badgeTone).toBe("neutral");
      expect(inv.items.find((i) => i.id === "cli:free-act")?.statusTone).toBe("neutral");
      expect(inv.items.find((i) => i.id === "cli:paid-act")?.statusTone).toBe("warning");
      expect(inv.items.find((i) => i.id === "script:check")?.statusTone).toBe("neutral");
      expect(inv.items.find((i) => i.id === "ext:opt-tool")?.statusTone).toBe("neutral");
      expect(inv.items.find((i) => i.id === "ext:ready-tool")?.statusTone).toBe("neutral");
      expect(inv.items.find((i) => i.id === "ext:req-tool")?.statusTone).toBe("warning");
      expect(inv.items.find((i) => i.id === "req:node")?.statusTone).toBe("neutral");
    });
  });

  describe("3. Component Rendering Governance", () => {
    it("neutralizes changed-file letter badges in TaskReportChangedFilesList", () => {
      const files: TaskReportDiffFileSummary[] = [
        { path: "src/add.ts", oldPath: null, status: "added", additions: 5, deletions: 0, isBinary: false, isImage: false, similarity: null, inReport: true, inGit: true },
        { path: "src/mod.ts", oldPath: null, status: "modified", additions: 2, deletions: 1, isBinary: false, isImage: false, similarity: null, inReport: true, inGit: true },
        { path: "src/del.ts", oldPath: null, status: "deleted", additions: 0, deletions: 4, isBinary: false, isImage: false, similarity: null, inReport: true, inGit: true },
        { path: "src/ren.ts", oldPath: "src/old.ts", status: "renamed", additions: 0, deletions: 0, isBinary: false, isImage: false, similarity: 95, inReport: true, inGit: true },
      ];
      render(
        <TaskReportChangedFilesList
          files={files}
          defaultExpanded
          onSelectFile={vi.fn()}
        />,
      );

      for (const code of ["A", "M", "D", "R"]) {
        const badge = screen.getByText(code);
        expect(badge.className).toMatch(/gs-diff-code-(?:add|mod|del|ren)/);
        expect(badge.className).not.toMatch(/gs-badge-(?:success|info|warning|danger)/);
      }
    });

    it("neutralizes source & chosen-option tags in InspectorTaskReportBody while retaining gate pass/fail emphasis", () => {
      const now = 1_765_500_000_000;
      const report: TaskReportRecord = {
        taskId: "t-1",
        projectId: "proj-1",
        title: "Report Test",
        roleLabel: "程序",
        status: "done",
        source: "structured",
        agentId: "claude",
        modelId: "claude-opus-4-6",
        modelTier: "t2",
        attemptNo: 1,
        branchName: "gs/ticket/t-1",
        mergeCommitSha: null,
        gateReport: {
          status: "failed",
          ranAt: now,
          checks: [{ name: "typecheck", ok: false, severity: "hard", detail: "1 error" }],
        },
        reportMdPath: null,
        markdownContent: "# Report",
        createdAt: now,
        finishedAt: now,
        updatedAt: now,
        durationMs: 1000,
        executiveSummary: "摘要",
        decisions: [],
        technicalChoices: [
          { topic: "状态令牌", chosen: "中性为主", rationale: "降低噪音", alternatives: [] },
        ],
        architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
        implementation: { approach: "", steps: [], changedFiles: [] },
        outcome: { achieved: "达成", metrics: [], verification: "ok", risksOrFollowups: [] },
        processArtifacts: [],
        wikiDocsUpdated: [],
        completeness: { score: 5, total: 5, missingSections: [] },
      };

      const { rerender } = render(
        <InspectorTaskReportBody
          projectId="proj-1"
          taskId="t-1"
          job={null}
          structuredReport={report}
          loadingStructuredReport={false}
          onOpenKnowledgeDoc={vi.fn()}
        />,
      );

      expect(screen.getByText("结构化提交").className).not.toMatch(/gs-badge-(?:success|info|warning|danger|accent)/);
      expect(screen.getByText("0/1 通过").className).toContain("destructive");

      const dims = screen.getByTestId("drawer-structured-report-dimensions");
      expect(within(dims).queryByText("选定方案")).toBeNull();

      rerender(
        <InspectorTaskReportBody
          projectId="proj-1"
          taskId="t-1"
          job={null}
          structuredReport={{
            ...report,
            source: "manual",
            gateReport: {
              status: "passed",
              ranAt: now,
              checks: [{ name: "typecheck", ok: true, severity: "hard", detail: "ok" }],
            },
          }}
          loadingStructuredReport={false}
          onOpenKnowledgeDoc={vi.fn()}
        />,
      );

      expect(screen.getByText("人工修订").className).not.toMatch(/gs-badge-(?:success|info|warning|danger|accent)/);
      expect(screen.getByText("1/1 通过").className).toContain("success");
    });

    it("neutralizes source, chosen-option, and outcome metric pills in ProjectTaskReportsView", async () => {
      const now = 1_765_500_000_000;
      const reportsPayload: ProjectTaskReportsResponse = {
        summary: {
          totalTasks: 2,
          completedTasks: 2,
          runningTasks: 0,
          attentionTasks: 0,
          structuredReportsCount: 1,
          synthesizedReportsCount: 0,
          coveragePercent: 100,
          totalDecisionsCount: 0,
          totalTechChoicesCount: 1,
          totalProcessArtifactsCount: 0,
          recentDecisions: [],
          recentTechChoices: [],
          architectureHighlights: [],
        },
        reports: [
          {
            taskId: "t-rep-1",
            projectId: "proj-1",
            title: "结构化报告治理",
            roleLabel: "UI",
            status: "done",
            source: "structured",
            agentId: "claude",
            modelId: "claude-opus-4-6",
            modelTier: "t2",
            attemptNo: 1,
            branchName: null,
            mergeCommitSha: null,
            gateReport: null,
            reportMdPath: null,
            markdownContent: "# 1",
            createdAt: now,
            finishedAt: now,
            updatedAt: now,
            durationMs: 1000,
            executiveSummary: "摘要 1",
            decisions: [],
            technicalChoices: [
              { topic: "标签策略", chosen: "中性默认", rationale: "克制", alternatives: [] },
            ],
            architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
            implementation: { approach: "", steps: [], changedFiles: [] },
            outcome: {
              achieved: "完成",
              metrics: ["WCAG AA 达标"],
              verification: "ok",
              risksOrFollowups: [],
            },
            processArtifacts: [],
            wikiDocsUpdated: [],
            completeness: { score: 5, total: 5, missingSections: [] },
          },
          {
            taskId: "t-rep-2",
            projectId: "proj-1",
            title: "人工修订报告",
            roleLabel: "QA",
            status: "done",
            source: "manual",
            agentId: "codex",
            modelId: "gpt-5.4",
            modelTier: "t2",
            attemptNo: 1,
            branchName: null,
            mergeCommitSha: null,
            gateReport: null,
            reportMdPath: null,
            markdownContent: "# 2",
            createdAt: now - 1000,
            finishedAt: now - 1000,
            updatedAt: now - 1000,
            durationMs: 1000,
            executiveSummary: "摘要 2",
            decisions: [],
            technicalChoices: [],
            architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
            implementation: { approach: "", steps: [], changedFiles: [] },
            outcome: { achieved: "ok", metrics: [], verification: "ok", risksOrFollowups: [] },
            processArtifacts: [],
            wikiDocsUpdated: [],
            completeness: { score: 5, total: 5, missingSections: [] },
          },
        ],
        unlinkedProcessArtifacts: [],
      };

      vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(reportsPayload);
      vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
        taskId: "t-rep-1",
        projectId: "proj-1",
        sourceKind: "merge_commit",
        branchName: "main",
        mergeCommitSha: "abc",
        baseRef: "abc^",
        headRef: "abc",
        unavailableReason: null,
        totals: { files: 0, additions: 0, deletions: 0 },
        files: [],
      });

      const user = userEvent.setup();
      const origWidth = window.innerWidth;
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 900,
      });
      try {
        render(
          <ProjectTaskReportsView projectId="proj-1" projectName="StarRunner" />,
        );

        await screen.findByText("结构化报告治理");
        // IssueStudio v3 list rows render quiet pure-text source metadata without loud badges
        const reportRow = screen.getAllByTestId("task-report-item")[0]!;
        expect(reportRow.querySelector(".gs-badge-danger, .gs-badge-warning, .gs-badge-accent, .gs-badge-success")).toBeNull();

        await user.click(screen.getByText("结构化报告治理"));
        const detail = await screen.findByTestId("task-report-detail-view");
        // Technical metadata (source/completeness) folds cleanly behind quiet "技术详情" toggle
        await user.click(within(detail).getByTestId("report-mobile-meta-toggle"));
        const sourceMatches = within(detail).getAllByText(/结构化提交/);
        expect(sourceMatches.length).toBeGreaterThan(0);
        expect(sourceMatches.some((el) => el.className.includes("gs-badge-danger") || el.className.includes("gs-badge-warning"))).toBe(false);
        expect(within(detail).queryByText("选定方案")).toBeNull();
        expect(within(detail).getByText("WCAG AA 达标").className).not.toMatch(/gs-badge-(?:danger|warning|accent|info|success)/);
      } finally {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: origWidth,
        });
      }
    });

    it("neutralizes metadata/source/scope/ready tags in ProjectCapabilitiesView while keeping deprecated/missing/cost warnings", async () => {
      const now = 1_765_500_000_000;
      const skills: Skill[] = [
        {
          id: "sk-proj-sync",
          slug: "ui-audit",
          scope: "project",
          projectId: "proj-1",
          name: "UI 色彩审校",
          description: "desc",
          version: 1,
          contentMd: "# UI",
          bundlePath: null,
          contentHash: "h1",
          requiredTools: [],
          requiredLocks: [],
          category: "art",
          preferredAgentId: null,
          checklist: [],
          expectedOutputs: [],
          sourceKind: "local_sync",
          sourcePath: ".agents/skills/ui-audit/SKILL.md",
          tags: [],
          engines: ["web"],
          taskTypes: ["frontend_ui"],
          genres: [],
          license: null,
          upstream: null,
          status: "active",
          ownerRole: "art_vfx",
          engineRole: "web_prototype",
          cliSpec: {
            namespace: "ui",
            actions: [
              {
                id: "run",
                label: "成本动作",
                description: "run",
                command: "node run.mjs",
                params: [],
                outputs: [],
                requiresApproval: "cost_estimate",
                estimatedCostUsd: 0.2,
              },
            ],
          },
          cuiSpec: { slashCommand: "/ui-audit", aliases: [], approvalCards: [] },
          toolScripts: [],
          externalTools: [],
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "sk-dep",
          slug: "dep-skill",
          scope: "project",
          projectId: "proj-1",
          name: "旧版停用能力",
          description: "deprecated",
          version: 1,
          contentMd: "# Old",
          bundlePath: null,
          contentHash: "h2",
          requiredTools: [],
          requiredLocks: [],
          category: "design",
          preferredAgentId: null,
          checklist: [],
          expectedOutputs: [],
          sourceKind: "builtin",
          sourcePath: null,
          tags: [],
          engines: ["web"],
          taskTypes: ["design"],
          genres: [],
          license: null,
          upstream: null,
          status: "deprecated",
          toolScripts: [],
          externalTools: [],
          createdAt: now - 1000,
          updatedAt: now - 1000,
        },
      ];
      resetMockStudioState({ skills });

      const doctor: CapabilityDoctorReport = {
        checkedAt: now,
        hostTools: [],
        packs: [],
      };
      const readinessMap: Record<string, SkillReadinessReport> = {
        "sk-proj-sync": {
          skillId: "sk-proj-sync",
          slug: "ui-audit",
          overallStatus: "missing_required",
          summary: "missing",
          tools: [],
        },
        "sk-dep": {
          skillId: "sk-dep",
          slug: "dep-skill",
          overallStatus: "ready",
          summary: "ready",
          tools: [],
        },
      };

      vi.spyOn(api, "getCapabilityDoctor").mockResolvedValue(doctor);
      vi.spyOn(api, "listSkillsReadiness").mockResolvedValue({
        items: Object.values(readinessMap),
      });

      const user = userEvent.setup();
      render(<ProjectCapabilitiesView projectId="proj-1" projectName="StarRunner" viewMode="project" />);

      const detail = await screen.findByTestId("capability-detail-pane");
      await waitFor(() => {
        expect(within(detail).getByTestId("capability-readiness-panel")).toBeInTheDocument();
      });

      expect(within(detail).getByText("项目专属").closest(".gs-badge")).toBeNull();
      expect(within(detail).getByText("本地同步").closest(".gs-badge")).toBeNull();
      const enabledLabel = within(detail).getByText("已启用");
      expect(enabledLabel.closest(".gs-badge")).toBeNull();
      expect(enabledLabel.parentElement?.querySelector('[data-tone="neutral"]')).not.toBeNull();
      const execLabel = within(detail).getByText("可执行工具驱动");
      expect(execLabel.closest(".gs-badge")).toBeNull();
      expect(execLabel.parentElement?.querySelector('[data-tone="neutral"]')).not.toBeNull();
      expect(within(detail).getByText("CUI /ui-audit").closest(".gs-badge")).toBeNull();
      expect(within(detail).getByTestId("capability-readiness-panel").querySelector('[data-tone="warning"]')).not.toBeNull();
      expect(within(detail).getByText("Tier 3 · 需消费估价审批").parentElement?.querySelector('[data-tone="warning"]')).not.toBeNull();

      await user.click(screen.getByText("旧版停用能力"));
      await waitFor(() => {
        expect(within(detail).getByText("已停用")).toBeInTheDocument();
      });
      expect(within(detail).getByText("已停用").parentElement?.querySelector('[data-tone="warning"]')).not.toBeNull();
      expect(within(detail).getByText("内置").closest(".gs-badge")).toBeNull();
      expect(within(detail).getByTestId("capability-readiness-panel").querySelector('[data-tone="neutral"]')).not.toBeNull();
    });

    it("neutralizes draft & docType tags in ProjectKnowledgeBaseView while keeping superseded warning", async () => {
      const now = 1_765_500_000_000;
      const listing: ProjectKnowledgeListing = {
        workspaceRoot: "/repo/star-runner",
        counts: { all: 2, design: 1, tech: 1, art: 0, qa: 0, general: 0 },
        lifecycleCounts: { canonical: 0, draft: 1, superseded: 1, archived: 0 },
        sourceCounts: { ledger: 0, docs: 2, superpowers: 0, root: 0 },
        kindCounts: { markdown: 2, json: 0, text: 0, image: 0 },
        items: [
          {
            path: "docs/tech/draft.md",
            name: "draft.md",
            title: "协议草案",
            category: "tech",
            kind: "markdown",
            docStatus: "draft",
            sourceGroup: "docs",
            docType: "architecture",
            admissionStatus: "admitted",
            sizeBytes: 512,
            updatedAt: now,
            excerpt: "draft",
          },
          {
            path: "docs/design/old.md",
            name: "old.md",
            title: "旧版设计",
            category: "design",
            kind: "markdown",
            docStatus: "superseded",
            sourceGroup: "docs",
            docType: "gdd",
            admissionStatus: "admitted",
            sizeBytes: 512,
            updatedAt: now - 1000,
            excerpt: "old",
          },
        ],
      };

      vi.spyOn(api, "getProjectKnowledge").mockResolvedValue(listing);
      vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
        item: listing.items[0]!,
        content: "# 协议草案",
      });
      vi.spyOn(api, "getProjectStandardization").mockRejectedValue(
        new Error("skip audit in unit test"),
      );

      render(
        <div className="flex">
          <DocsCol2Panel projectId="proj-1" project={null} onCollapse={() => {}} />
          <ProjectKnowledgeBaseView projectId="proj-1" projectName="StarRunner" />
        </div>,
      );

      // Expand architecture bucket (all buckets default collapsed when studio mock lacks knowledge view mode)
      const archToggle = await screen.findByTestId("col2-docs-group-architecture-toggle");
      await userEvent.setup().click(archToggle);
      const docRows = await screen.findAllByTestId("col2-docs-wiki-item");
      // IssueStudio v3 Wiki rows render quiet pure text (zero loud badges on draft/category metadata)
      for (const row of docRows) {
        expect(row.querySelector(".gs-badge-danger, .gs-badge-warning, .gs-badge-accent, .gs-badge-success")).toBeNull();
      }
      expect(screen.getAllByText("草案").length).toBeGreaterThan(0);
      expect(screen.getByText("架构规范")).not.toHaveClass("gs-badge-warning");
      // Expand historical section to verify superseded marker keeps quiet warning text (not loud danger/accent)
      const histToggle = screen.queryByTestId("col2-docs-wiki-historical-toggle");
      if (histToggle) await userEvent.setup().click(histToggle);
      const supersededMatches = await screen.findAllByText(/已替代/);
      expect(supersededMatches.length).toBeGreaterThan(0);
      expect(supersededMatches.some((el) => el.className.includes("gs-badge-danger"))).toBe(false);
    });

    it("neutralizes queued/origin/completeness in StudioGlobalBoardView and @mention/resolved in StudioGlobalDispatcherChatView", async () => {
      const now = 1_765_500_000_000;
      const boardRes: StudioGlobalBoardResponse = {
        generatedAt: now,
        projects: [
          {
            projectId: "proj-1",
            projectName: "StarRunner",
            slug: "star-runner",
            engineType: "web",
            status: "working",
            activeGoal: "治理",
            latestDigest: "推进中",
            repoPath: "/repo/star-runner",
            runningCount: 1,
            queuedCount: 2,
            attentionCount: 1,
            doneTodayCount: 1,
            doneCount: 1,
            totalCount: 4,
            reportCount: 1,
            updatedAt: now,
          },
        ],
        tasks: [
          {
            id: "t-g-1",
            projectId: "proj-1",
            projectName: "StarRunner",
            projectSlug: "star-runner",
            title: "跨项目工单",
            roleLabel: "程序",
            taskType: "coding",
            status: "queued",
            ticketStatus: "queued",
            originScope: "studio_global",
            originGlobalMessageId: "gm-1",
            agentId: "codex",
            modelId: "gpt-5.4",
            effectiveModelLabel: "gpt-5.4",
            modelTier: "t2",
            livePhase: null,
            liveToolTitle: null,
            blockedReason: null,
            lastError: null,
            resultSummary: null,
            hasReport: false,
            reportSummary: null,
            isStale: false,
            staleReason: null,
            createdAt: now,
            updatedAt: now,
            finishedAt: null,
          },
        ],
        recentReports: [
          {
            taskId: "t-r-1",
            projectId: "proj-1",
            projectName: "StarRunner",
            projectSlug: "star-runner",
            title: "全球汇总报告",
            roleLabel: "UI",
            status: "done",
            source: "structured",
            executiveSummary: "已收敛",
            completenessScore: 5,
            completenessTotal: 5,
            decisionsCount: 1,
            technicalChoicesCount: 1,
            updatedAt: now,
            finishedAt: now,
          },
        ],
        capacity: { used: 1, max: 4, queued: 2 },
        totals: {
          projectCount: 1,
          activeProjectCount: 1,
          runningCount: 1,
          queuedCount: 2,
          attentionCount: 1,
          doneTodayCount: 1,
          reportCount: 1,
        },
      };

      vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue(boardRes);

      const user = userEvent.setup();
      const { unmount } = render(<StudioGlobalBoardView />);

      expect((await screen.findByText("2 排队")).closest(".gs-badge")).toBeNull();
      expect(
        within(screen.getByTestId("global-board-task-t-g-1")).getByText(/通用调度/).closest(".gs-badge"),
      ).toBeNull();
      expect(screen.getByText("1 待处理").parentElement?.querySelector('[data-tone="warning"]')).not.toBeNull();
      expect(screen.getByText("1 进行中").parentElement?.querySelector('[data-tone="success"]')).not.toBeNull();

      await user.click(screen.getByTestId("global-board-mode-reports"));
      expect((await screen.findByText(/完整度 5\/5/)).closest(".gs-badge")).toBeNull();

      unmount();

      const thread: StudioGlobalThread = {
        id: "global",
        dispatcherAgent: "claude",
        dispatcherModel: "claude-opus-4-6",
        status: "idle",
        activeGoal: "",
        latestDigest: "",
        lastError: null,
        createdAt: now,
        updatedAt: now,
      };
      const messages: StudioGlobalDispatchMessage[] = [
        {
          id: "gm-1",
          role: "user",
          kind: "text",
          contentMd: "检查 StarRunner",
          payload: {},
          targetProjectIds: ["proj-1"],
          linkedProjectId: "proj-1",
          linkedProjectMessageId: null,
          status: "sent",
          decisionChoice: null,
          createdAt: now - 2000,
          resolvedAt: null,
        },
        {
          id: "gm-2",
          role: "dispatcher",
          kind: "decision_card",
          contentMd: "是否收敛",
          payload: { title: "收敛确认", question: "确认执行？", options: [] },
          targetProjectIds: ["proj-1"],
          linkedProjectId: "proj-1",
          linkedProjectMessageId: null,
          status: "resolved",
          decisionChoice: "全部中性化",
          createdAt: now - 1000,
          resolvedAt: now,
        },
      ];
      vi.spyOn(api, "getGlobalDispatch").mockResolvedValue({
        thread,
        messages,
        messagePagination: {
          totalCount: 2,
          hasMoreOlder: false,
          hasMoreNewer: false,
          oldestCursor: "gm-1",
          newestCursor: "gm-2",
        },
        userMessageOutline: [],
      });

      render(<StudioGlobalDispatcherChatView />);

      expect((await screen.findByText("@StarRunner")).closest(".gs-badge")).toBeNull();
      const confirmedEl = screen.getByText("已确认：全部中性化");
      expect(confirmedEl.closest(".gs-badge")).toBeNull();
      expect(confirmedEl.parentElement?.querySelector('[data-tone="neutral"]')).not.toBeNull();
    });

    it("governs QuickTriageView, ExecutionTraceNetworkView, and MobileNavDrawer tag semantics", async () => {
      const now = 1_765_500_000_000;
      const { unmount } = render(<QuickTriageView />);

      expect(screen.getByTestId("inbox-count-needs-me")).toHaveTextContent("3");
      expect(screen.getByTestId("inbox-section-needs-me")).toBeInTheDocument();
      unmount();

      const trace: ProjectExecutionTrace = {
        projectId: "proj-1",
        selectedBatchId: "cap-1",
        batches: [
          {
            id: "cap-1",
            title: "当前批次",
            createdAt: now,
            totalJobs: 1,
            doneJobs: 0,
            failedJobs: 1,
            activeJobs: 0,
            dispatcherAgent: "claude",
            dispatcherModelLabel: "Opus 4.6",
          },
        ],
        coordinator: {
          agentId: "claude",
          modelId: "claude-opus-4-6",
          effectiveModelLabel: "Opus 4.6",
          modelSource: "studio_setting",
          status: "done",
        },
        nodes: [
          {
            id: "job:j1",
            jobId: "j1",
            kind: "worker",
            label: "Worker",
            roleLabel: "程序",
            taskTitle: "执行测试",
            agentId: "codex",
            modelId: "gpt-5.4",
            effectiveModelLabel: "gpt-5.4",
            modelSource: "studio_setting",
            modelTier: "t2",
            worktreeMode: "git_worktree",
            status: "failed",
            dependsOnJobIds: [],
            startedAt: now - 4000,
            finishedAt: now - 1000,
            durationMs: 3000,
            attemptNo: 2,
            deliverablesCount: 0,
            costUsd: 0,
          },
        ],
        edges: [],
        steps: [
          { id: "s1", seq: 1, timestamp: now - 5000, kind: "user_request", title: "需求", detailMd: "", fromNodeId: "producer", toNodeId: "coordinator", actorRole: "制作人", status: "done", source: "persisted", capsuleMessageId: null, jobId: null, agentId: null, modelId: null, effectiveModelLabel: null, modelTier: null },
          { id: "s2", seq: 2, timestamp: now - 4000, kind: "worker_handoff", title: "接力", detailMd: "", fromNodeId: "coordinator", toNodeId: "job:j1", actorRole: "总控", status: "done", source: "persisted", capsuleMessageId: null, jobId: "j1", agentId: null, modelId: null, effectiveModelLabel: null, modelTier: null },
          { id: "s3", seq: 3, timestamp: now - 3000, kind: "worker_consult", title: "会诊", detailMd: "", fromNodeId: "job:j1", toNodeId: "peer:design", actorRole: "程序", status: "done", source: "persisted", capsuleMessageId: null, jobId: "j1", agentId: null, modelId: null, effectiveModelLabel: null, modelTier: null },
          { id: "s4", seq: 4, timestamp: now - 2000, kind: "worker_auto_heal", title: "自愈", detailMd: "", fromNodeId: "coordinator", toNodeId: "job:j1", actorRole: "系统", status: "running", source: "persisted", capsuleMessageId: null, jobId: "j1", agentId: null, modelId: null, effectiveModelLabel: null, modelTier: null },
          { id: "s5", seq: 5, timestamp: now - 1000, kind: "worker_failed", title: "失败", detailMd: "", fromNodeId: "job:j1", toNodeId: null, actorRole: "程序", status: "failed", source: "persisted", capsuleMessageId: null, jobId: "j1", agentId: null, modelId: null, effectiveModelLabel: null, modelTier: null },
        ],
      };

      const { unmount: unmountTrace } = render(
        <ExecutionTraceNetworkView
          trace={trace}
          loading={false}
          error={null}
          scope="latest"
          selectedBatchId="cap-1"
          onSelectBatch={vi.fn()}
          onRefresh={vi.fn()}
          onOpenJobReport={vi.fn()}
          onOpenJobLogs={vi.fn()}
        />,
      );

      // Style v4: ExecutionTraceNetworkView renders quiet flat text (zero gs-badge pills) while retaining warning/danger text tones
      expect(screen.getByText("最新在前")).not.toHaveClass("gs-badge");
      expect(screen.getByText("发起需求")).not.toHaveClass("gs-badge");
      expect(screen.getByText("跨 CLI 接力")).not.toHaveClass("gs-badge");
      expect(screen.getByText("专家会诊")).not.toHaveClass("gs-badge");
      expect(screen.getByText("自愈重派")).toHaveClass("gs-status-text-warning");
      expect(screen.getByText("自愈重派")).not.toHaveClass("gs-badge");
      expect(screen.getByText("执行失败")).toHaveClass("gs-status-text-danger");
      expect(screen.getByText("执行失败")).not.toHaveClass("gs-badge");
      expect(
        screen.getByTestId("execution-trace-view").querySelectorAll(".gs-badge"),
      ).toHaveLength(0);
      unmountTrace();

      const pausedProject: Project = {
        id: "proj-paused",
        slug: "dungeon-craft",
        name: "DungeonCraft",
        description: "Paused",
        engineType: "unity",
        priority: 50,
        status: "paused",
        defaultWorkspaceMode: "shared_locked",
        baseBranch: "main",
        gitRemote: "origin",
        artifactRetentionDays: 30,
        settings: {},
        createdAt: now,
        updatedAt: now,
      };
      const overviewMap = new Map([
        [
          "proj-paused",
          {
            projectId: "proj-paused",
            projectName: "DungeonCraft",
            slug: "dungeon-craft",
            engineType: "unity" as const,
            status: "needs_you" as const,
            activeWorkersCount: 0,
            totalJobsCount: 1,
            doneJobsCount: 0,
            pendingDecisionCount: 2,
            activeGoal: "",
            latestDigest: "",
            repoPath: null,
            dispatcherAgent: "claude",
            dispatcherModel: "claude-opus-4-6",
            updatedAt: now,
          },
        ],
      ]);

      render(
        <MobileNavDrawer
          open
          onClose={vi.fn()}
          activeTab="global_home"
          projectViewMode="chat"
          effectiveProjectId="proj-paused"
          projects={[pausedProject]}
          overviewByProjectId={overviewMap}
          dagByProject={{}}
          knowledgeCountByProject={{}}
          triageCount={2}
          connectionLabel="内网 · 在线"
          canManageProjects
          refreshingRuntime={false}
          isProjectOutcomeUnread={() => false}
          isProjectSubviewUnread={() => false}
          markProjectOutcomeSeen={vi.fn()}
          markProjectSubviewSeen={vi.fn()}
          onOpenGlobalHome={vi.fn()}
          onSelectProjectChat={vi.fn()}
          onOpenProjectView={vi.fn()}
          onRefreshRuntime={vi.fn()}
          onCreateProject={vi.fn()}
          displayName="制作人"
          displayInitial="制"
          username="admin"
          roleLabel="管理员"
          mustChangePassword={false}
          loadingData={false}
          accountMenuOpen={false}
          onAccountMenuOpenChange={vi.fn()}
          quotaPopoverOpen={false}
          onQuotaPopoverOpenChange={vi.fn()}
          subscriptionUsage={null}
          subscriptionUsageLoading={false}
          subscriptionUsageError={null}
          onRefreshSubscriptionUsage={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={vi.fn()}
        />,
      );

      expect(screen.getByTestId("mobile-drawer-connection-pill")).toHaveClass("gs-badge-neutral");
      expect(screen.getByText("暂停")).toHaveClass("gs-badge-neutral");
      const warningBadges = screen.getAllByText("2");
      expect(warningBadges.length).toBeGreaterThanOrEqual(1);
      for (const badge of warningBadges) {
        expect(badge).toHaveClass("gs-badge-warning");
      }
    });
  });
});
