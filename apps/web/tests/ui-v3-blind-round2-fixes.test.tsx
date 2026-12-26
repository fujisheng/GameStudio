import { describe, expect, it } from "vitest";
import {
  INITIAL_RIGHT_DOCK_STATE,
  rightDockReducer,
} from "../src/lib/right-dock";
import { resolveWorkerJobSignal } from "../src/lib/status-signals";
import { getWorkerStatusLabel } from "../src/lib/inspector-ordering";

describe("UI v3 Blind Review Round 2 invariants", () => {
  it("P1-04: Right->Right child tabs pop LIFO on Escape while independent root tabs collapse", () => {
    let state = INITIAL_RIGHT_DOCK_STATE;
    state = rightDockReducer(state, {
      type: "open_pane",
      id: "rd-1",
      input: {
        kind: "org_thread",
        title: "线程回复",
        payload: { projectId: "p1", threadId: "t1" },
      },
    });
    const rootTabId = state.tabs[0]!.id;
    expect(state.tabs).toHaveLength(1);

    // Chained child opened with injected fromRightDock/parentTabId
    state = rightDockReducer(state, {
      type: "open_pane",
      id: "rd-2",
      input: {
        kind: "member_profile",
        title: "周程序",
        payload: { projectId: "p1", memberId: "m1" },
        fromRightDock: true,
        parentTabId: rootTabId,
      },
    });
    expect(state.tabs).toHaveLength(2);
    expect(state.tabs[1]!.parentTabId).toBe(rootTabId);

    // First Esc pops child tab back to parent (2 -> 1)
    state = rightDockReducer(state, { type: "pop_escape" });
    expect(state.open).toBe(true);
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0]!.id).toBe(rootTabId);

    // Second Esc collapses dock preserving snapshot
    state = rightDockReducer(state, { type: "pop_escape" });
    expect(state.open).toBe(false);
    expect(state.tabs).toHaveLength(1);
    expect(state.lastCollapsedSnapshot?.activeTabId).toBe(rootTabId);

    // Two independent root tabs (parentTabId === null) collapse together
    state = rightDockReducer(state, {
      type: "open_pane",
      id: "rd-3",
      input: { kind: "work_item", title: "WI-1", payload: { projectId: "p1", itemId: "w1" } },
    });
    state = rightDockReducer(state, {
      type: "open_pane",
      id: "rd-4",
      input: { kind: "work_item", title: "WI-2", payload: { projectId: "p1", itemId: "w2" } },
    });
    expect(state.tabs.every((t: { parentTabId?: string | null }) => !t.parentTabId)).toBe(true);
    state = rightDockReducer(state, { type: "pop_escape" });
    expect(state.open).toBe(false);
  });

  it("P1-04: WorkItem->WorkerSession and WorkerSession->CapabilityRun pop LIFO", () => {
    let state = INITIAL_RIGHT_DOCK_STATE;
    state = rightDockReducer(state, {
      type: "open_pane",
      id: "wi-1",
      input: { kind: "work_item", title: "WI-1", payload: { projectId: "p1", itemId: "w1" } },
    });
    state = rightDockReducer(state, {
      type: "open_pane",
      id: "ws-1",
      input: {
        kind: "worker_session",
        title: "Worker",
        payload: { projectId: "p1", jobId: "j1" },
        fromRightDock: true,
        parentTabId: "wi-1",
      },
    });
    state = rightDockReducer(state, {
      type: "open_pane",
      id: "cap-1",
      input: {
        kind: "capability_run",
        title: "Run",
        payload: { result: { slug: "test" } },
        fromRightDock: true,
        parentTabId: "ws-1",
      },
    });
    expect(state.tabs.map((t) => t.id)).toEqual(["wi-1", "ws-1", "cap-1"]);
    state = rightDockReducer(state, { type: "pop_escape" });
    expect(state.open).toBe(true);
    expect(state.tabs.map((t) => t.id)).toEqual(["wi-1", "ws-1"]);
    state = rightDockReducer(state, { type: "pop_escape" });
    expect(state.open).toBe(true);
    expect(state.tabs.map((t) => t.id)).toEqual(["wi-1"]);
    state = rightDockReducer(state, { type: "pop_escape" });
    expect(state.open).toBe(false);
  });

  it("P2-10: unknown/missing worker job resolves to quiet neutral 未找到", () => {
    expect(getWorkerStatusLabel("not_found")).toBe("未找到");
    const sig = resolveWorkerJobSignal("not_found");
    expect(sig.label).toBe("未找到");
    expect(sig.showDot).toBe(false);
    expect(sig.breathing).toBe(false);
  });
});
