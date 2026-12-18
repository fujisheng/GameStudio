import { describe, expect, it } from "vitest";
import {
  buildWorkerSessionBreadcrumb,
  canSwitchWorkerInBreadcrumb,
  resolveWorkerBreadcrumbTarget,
} from "../src/lib/worker-session-breadcrumb";

describe("worker-session-breadcrumb (Topmost path navigation model)", () => {
  it("builds 3 ordered breadcrumb segments (project > task > worker) and maps clickable targets", () => {
    const segments = buildWorkerSessionBreadcrumb({
      projectId: "proj-gs",
      projectName: "GameStudio",
      jobId: "tkt-c2965fb0",
      taskTitle: "Worker 会话详情页重设计",
      roleLabel: "Frontend Session Designer",
      returnView: "board",
    });

    expect(segments).toHaveLength(3);
    expect(segments[0]).toEqual({
      id: "project",
      label: "GameStudio",
      fullLabel: "GameStudio",
      clickable: true,
      isCurrent: false,
      targetView: "chat",
      tooltip: "前往项目总控对话 · GameStudio",
    });
    expect(segments[1]).toEqual({
      id: "task",
      label: "Worker 会话详情页重设计",
      fullLabel: "Worker 会话详情页重设计",
      clickable: true,
      isCurrent: false,
      targetView: "board",
      tooltip: "前往任务看板 · Worker 会话详情页重设计",
    });
    expect(segments[2]).toEqual({
      id: "worker",
      label: "Frontend Session Designer",
      fullLabel: "Frontend Session Designer",
      clickable: false,
      isCurrent: true,
      targetView: null,
      tooltip: "Frontend Session Designer",
    });
  });

  it("targets reports view for task segment when opened from reports", () => {
    expect(resolveWorkerBreadcrumbTarget("project", "reports")).toBe("chat");
    expect(resolveWorkerBreadcrumbTarget("task", "reports")).toBe("reports");
    expect(resolveWorkerBreadcrumbTarget("task", "chat")).toBe("board");
    expect(resolveWorkerBreadcrumbTarget("task", null)).toBe("board");

    const segments = buildWorkerSessionBreadcrumb({
      projectId: "proj-1",
      projectName: "FrostTD",
      jobId: "tkt-report",
      taskTitle: "状态验收",
      roleLabel: "QA",
      returnView: "reports",
    });
    expect(segments[1]?.targetView).toBe("reports");
    expect(segments[1]?.tooltip).toContain("任务报告");
  });

  it("falls back gracefully when projectName, taskTitle, or roleLabel are blank", () => {
    const segments = buildWorkerSessionBreadcrumb({
      projectId: "proj-empty",
      projectName: "   ",
      jobId: "tkt-404",
      taskTitle: "",
      roleLabel: null,
      returnView: undefined,
    });

    expect(segments[0]?.label).toBe("项目");
    expect(segments[1]?.label).toBe("tkt-404");
    expect(segments[2]?.label).toBe("Worker");
  });

  it("determines when the worker segment exposes a sibling/round switcher", () => {
    expect(canSwitchWorkerInBreadcrumb(0, 0)).toBe(false);
    expect(canSwitchWorkerInBreadcrumb(1, 1)).toBe(false);
    expect(canSwitchWorkerInBreadcrumb(2, 1)).toBe(true);
    expect(canSwitchWorkerInBreadcrumb(1, 2)).toBe(true);
    expect(canSwitchWorkerInBreadcrumb(3, 2)).toBe(true);
  });
});
