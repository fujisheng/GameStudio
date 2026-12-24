import { describe, expect, it } from "vitest";
import type { WorkItem } from "@gamestudio/protocol";
import {
  formatWorkItemKey,
  isFocusWorkItem,
  selectKeyTasks,
} from "../src/lib/v3/key-tasks";

const NOW = 1_766_500_000_000;
const DAY = 86_400_000;

function makeItem(overrides: Partial<WorkItem> & { id: string; number: number }): WorkItem {
  return {
    projectId: "p-1",
    parentItemId: null,
    milestoneId: null,
    originMessageId: null,
    legacyTaskId: null,
    title: `任务 ${overrides.number}`,
    descriptionMd: "",
    doneMeans: "",
    itemType: "task",
    status: "planned",
    priority: "p2",
    labels: [],
    phaseName: "M1",
    ownerMemberId: "m-owner",
    assigneeMemberId: null,
    claimedAt: null,
    requesterMemberId: null,
    reviewerMemberId: null,
    needsYouMemberId: null,
    needsYouPayload: null,
    startAt: null,
    dueAt: null,
    actualStartAt: null,
    completedAt: null,
    estimateHours: 8,
    actualHours: null,
    isMilestone: false,
    progressPct: 0,
    progressMode: "manual",
    waitingNote: null,
    waitingWakeRef: null,
    checkbackAt: null,
    blockedReason: null,
    version: 1,
    archivedAt: null,
    archivedReason: null,
    createdAt: NOW - 10 * DAY,
    updatedAt: NOW - DAY,
    ...overrides,
  };
}

describe("ui-v3 key-tasks", () => {
  it("formats work item key as WI-<number>", () => {
    expect(formatWorkItemKey({ number: 12 })).toBe("WI-12");
  });

  it("detects focus label in Chinese and English", () => {
    expect(isFocusWorkItem(makeItem({ id: "a", number: 1, labels: ["重点"] }))).toBe(true);
    expect(isFocusWorkItem(makeItem({ id: "b", number: 2, labels: [" Focus "] }))).toBe(true);
    expect(isFocusWorkItem(makeItem({ id: "c", number: 3, labels: ["ui-v3-demo"] }))).toBe(false);
  });

  it("excludes done, canceled, and archived items", () => {
    const items = [
      makeItem({ id: "done", number: 1, status: "done", labels: ["重点"] }),
      makeItem({ id: "canceled", number: 2, status: "canceled", priority: "p0" }),
      makeItem({ id: "archived", number: 3, status: "in_progress", archivedAt: NOW }),
      makeItem({ id: "active", number: 4, status: "planned" }),
    ];
    const selected = selectKeyTasks(items, NOW);
    expect(selected.map((it) => it.id)).toEqual(["active"]);
  });

  it("force-includes focus-labeled items ahead of normal p0 items and ranks by needs_you, priority, status, dueAt, updatedAt", () => {
    const items = [
      makeItem({ id: "p3-focus", number: 1, priority: "p3", status: "planned", labels: ["重点"] }),
      makeItem({ id: "p0-needs", number: 2, priority: "p0", status: "needs_you" }),
      makeItem({ id: "p0-prog-late", number: 3, priority: "p0", status: "in_progress", dueAt: NOW + 5 * DAY }),
      makeItem({ id: "p0-prog-soon", number: 4, priority: "p0", status: "in_progress", dueAt: NOW + 1 * DAY }),
      makeItem({ id: "p1-blocked", number: 5, priority: "p1", status: "blocked" }),
      makeItem({ id: "p2-planned", number: 6, priority: "p2", status: "planned", updatedAt: NOW }),
      makeItem({ id: "p2-older", number: 7, priority: "p2", status: "planned", updatedAt: NOW - 3 * DAY }),
    ];
    const selected = selectKeyTasks(items, NOW, 5);
    expect(selected.map((it) => it.id)).toEqual([
      "p3-focus",
      "p0-needs",
      "p0-prog-soon",
      "p0-prog-late",
      "p1-blocked",
    ]);
  });

  it("supports custom limit and returns empty array for limit <= 0", () => {
    const items = [
      makeItem({ id: "a", number: 1, priority: "p1", dueAt: NOW + DAY }),
      makeItem({ id: "b", number: 2, priority: "p1", dueAt: NOW + 2 * DAY }),
      makeItem({ id: "c", number: 3, priority: "p2" }),
    ];
    expect(selectKeyTasks(items, NOW, 2).map((it) => it.id)).toEqual(["a", "b"]);
    expect(selectKeyTasks(items, NOW, 0)).toEqual([]);
  });

  it("breaks ties by updatedAt descending when dueAt matches or is null", () => {
    const items = [
      makeItem({ id: "old", number: 1, priority: "p1", status: "in_progress", updatedAt: NOW - 2 * DAY }),
      makeItem({ id: "new", number: 2, priority: "p1", status: "in_progress", updatedAt: NOW }),
    ];
    expect(selectKeyTasks(items, NOW, 5).map((it) => it.id)).toEqual(["new", "old"]);
  });
});
