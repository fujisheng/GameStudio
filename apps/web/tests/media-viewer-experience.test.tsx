import fs from "node:fs";
import path from "node:path";
import { createContext, useContext, useState, type ReactNode } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ABSOLUTE_MIN_MEDIA_SCALE,
  DEFAULT_MIN_MEDIA_SCALE,
  MAX_MEDIA_SCALE,
  MEDIA_ZOOM_STOPS,
  applyPinchZoom,
  applyWheelZoom,
  clampMediaScale,
  clampPanOffset,
  computeFitScale,
  computePinchMetrics,
  computeZoomBounds,
  createActualTransform,
  createFitTransform,
  extractDisplaySourcePath,
  inferMediaFormatLabel,
  isImagePath,
  stepGalleryIndex,
  stepMediaZoom,
  toggleQuickZoom,
  zoomTransformAtPoint,
  type MediaLightboxItem,
} from "../src/lib/media-viewer";
import {
  InlineMediaThumbnail,
  MediaLightbox,
} from "../src/components/media";
import { MarkdownContent } from "../src/components/MarkdownContent";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { StudioGlobalDispatcherChatView } from "../src/components/StudioGlobalDispatcherChatView";
import {
  api,
  type ProjectKnowledgeListing,
  type ProjectTaskReportsResponse,
  type WorkerJob,
} from "../src/lib/api";

if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  class JSDomPointerEvent extends MouseEvent {
    pointerId: number;
    pointerType: string;
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 1;
      this.pointerType = params.pointerType ?? "mouse";
    }
  }
  Object.defineProperty(window, "PointerEvent", {
    value: JSDomPointerEvent,
    configurable: true,
  });
  Object.defineProperty(globalThis, "PointerEvent", {
    value: JSDomPointerEvent,
    configurable: true,
  });
}

const mockOpenKnowledgeDoc = vi.fn();
const mockSetSelectedKnowledgePath = vi.fn();
const mockSetProjectKnowledgeCount = vi.fn();
const mockOpenExecutionDrawer = vi.fn();
const mockOpenWorkerLiveSession = vi.fn();
const mockSetSelectedTaskReportId = vi.fn();
const mockOpenProjectView = vi.fn();
const mockOpenProjectChat = vi.fn();
const mockBumpGlobalDispatchVersion = vi.fn();
const mockSetPendingGlobalMentionProjectIds = vi.fn();
const mockMarkDecisionResolved = vi.fn();

const MockStudioContext = createContext<Record<string, unknown> | null>(null);

function createMockStudio(overrides: Record<string, unknown> = {}) {
  return {
    selectedKnowledgePath: null,
    setSelectedKnowledgePath: mockSetSelectedKnowledgePath,
    setProjectKnowledgeCount: mockSetProjectKnowledgeCount,
    openKnowledgeDoc: mockOpenKnowledgeDoc,
    openExecutionDrawer: mockOpenExecutionDrawer,
    openWorkerLiveSession: mockOpenWorkerLiveSession,
    selectedTaskReportId: null,
    setSelectedTaskReportId: mockSetSelectedTaskReportId,
    openProjectView: mockOpenProjectView,
    openProjectChat: mockOpenProjectChat,
    openTaskReport: vi.fn(),
    dispatchVersionByProject: {},
    reportProjectSubviewSignals: vi.fn(),
    reportCompletedJobsSnapshot: vi.fn(),
    isCompletedJobUnread: () => false,
    markCompletedJobSeen: vi.fn(),
    projects: [
      {
        id: "proj-1",
        slug: "test-game",
        name: "TestGame",
        description: "Test",
        engineType: "web",
        priority: 80,
        status: "active",
        defaultWorkspaceMode: "git_worktree",
        baseBranch: "main",
        gitRemote: "origin",
        artifactRetentionDays: 30,
        settings: {},
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ],
    globalDispatchVersion: 0,
    bumpGlobalDispatchVersion: mockBumpGlobalDispatchVersion,
    pendingGlobalMentionProjectIds: [],
    setPendingGlobalMentionProjectIds: mockSetPendingGlobalMentionProjectIds,
    executionDrawerOpen: false,
    sendShortcut: "enter",
    markDecisionResolved: mockMarkDecisionResolved,
    ...overrides,
  };
}

vi.mock("../src/lib/store", () => ({
  DEFAULT_LEFT_SIDEBAR_WIDTH: 252,
  DEFAULT_RIGHT_PANEL_WIDTH: 420,
  MIN_LEFT_SIDEBAR_WIDTH: 200,
  MAX_LEFT_SIDEBAR_WIDTH: 420,
  MIN_RIGHT_PANEL_WIDTH: 340,
  MAX_RIGHT_PANEL_WIDTH: 680,
  useStudio: () => {
    const ctx = useContext(MockStudioContext);
    return ctx ?? createMockStudio();
  },
  useOptionalStudio: () => {
    const ctx = useContext(MockStudioContext);
    return ctx ?? createMockStudio();
  },
}));

function StudioHarness({
  children,
  overrides,
}: {
  children: ReactNode;
  overrides?: Record<string, unknown>;
}) {
  const [selectedKnowledgePath, setSelectedKnowledgePath] = useState<string | null>(null);
  const [selectedTaskReportId, setSelectedTaskReportId] = useState<string | null>(null);
  const value = createMockStudio({
    selectedKnowledgePath,
    setSelectedKnowledgePath: (next: string | null) => {
      mockSetSelectedKnowledgePath(next);
      setSelectedKnowledgePath(next);
    },
    selectedTaskReportId,
    setSelectedTaskReportId: (next: string | null) => {
      mockSetSelectedTaskReportId(next);
      setSelectedTaskReportId(next);
    },
    ...overrides,
  });
  return (
    <MockStudioContext.Provider value={value}>
      {children}
    </MockStudioContext.Provider>
  );
}

describe("1. Pure Media Zoom, Pan, Pinch, Gallery & Path Sanitization Logic", () => {
  it("computes fit scale without blurry upscaling of small images and respects zoom bounds", () => {
    // Large 2400x1600 image inside 1000x800 viewport -> shrinks to fit
    const largeFit = computeFitScale(
      { width: 2400, height: 1600 },
      { width: 1000, height: 800 },
      40,
    );
    expect(largeFit).toBeCloseTo(960 / 2400, 4);

    // Small 200x120 sprite inside 1000x800 viewport -> capped at 1.0
    const smallFit = computeFitScale(
      { width: 200, height: 120 },
      { width: 1000, height: 800 },
      40,
    );
    expect(smallFit).toBe(1);

    // Zero or invalid dimensions fall back cleanly to 1
    expect(computeFitScale({ width: 0, height: 0 }, { width: 800, height: 600 })).toBe(1);
    expect(computeFitScale({ width: Number.NaN, height: 400 }, { width: 0, height: 0 })).toBe(1);

    // Zoom bounds adapt when fitScale is smaller than DEFAULT_MIN_MEDIA_SCALE
    const tinyImageBounds = computeZoomBounds(0.15);
    expect(tinyImageBounds.minScale).toBeCloseTo(0.15, 4);
    expect(tinyImageBounds.maxScale).toBe(MAX_MEDIA_SCALE);

    const extremeFitBounds = computeZoomBounds(0.02);
    expect(extremeFitBounds.minScale).toBe(ABSOLUTE_MIN_MEDIA_SCALE);

    const normalBounds = computeZoomBounds(0.8);
    expect(normalBounds.minScale).toBe(DEFAULT_MIN_MEDIA_SCALE);
    expect(normalBounds.maxScale).toBe(MAX_MEDIA_SCALE);

    expect(clampMediaScale(999, 0.25, 8)).toBe(8);
    expect(clampMediaScale(0.01, 0.25, 8)).toBe(0.25);
    expect(clampMediaScale(Number.NaN, 0.25, 8)).toBe(0.25);
    expect(MEDIA_ZOOM_STOPS).toContain(1);
  });

  it("handles wheel zoom around cursor, discrete zoom steps, quick toggle, pan clamping, and pinch gestures", () => {
    const natural = { width: 2000, height: 1000 };
    const viewport = { width: 1000, height: 800 };
    const fitScale = computeFitScale(natural, viewport, 0); // 0.5
    const initial = createFitTransform(natural, viewport);
    expect(initial.scale).toBeCloseTo(0.5, 4);
    expect(initial.mode).toBe("fit");
    expect(initial.offsetX).toBe(0);
    expect(initial.offsetY).toBe(0);

    // Wheel up (negative deltaY) zooms in and anchors toward cursor
    const zoomedIn = applyWheelZoom(initial, {
      deltaY: -120,
      cursor: { x: 250, y: 100 }, // right-bottom relative to center
      natural,
      viewport,
      fitScale,
    });
    expect(zoomedIn.scale).toBeGreaterThan(initial.scale);
    expect(zoomedIn.mode).toBe("custom");
    // Zooming toward right-bottom shifts offset left/up (negative) or clamps safely
    expect(Number.isFinite(zoomedIn.offsetX)).toBe(true);
    expect(Number.isFinite(zoomedIn.offsetY)).toBe(true);

    // Trackpad pinch (ctrlKey: true) zooms smoothly and clamps to maxScale
    let highZoom = initial;
    for (let i = 0; i < 40; i += 1) {
      highZoom = applyWheelZoom(highZoom, {
        deltaY: -120,
        ctrlKey: true,
        cursor: { x: 0, y: 0 },
        natural,
        viewport,
        fitScale,
      });
    }
    expect(highZoom.scale).toBe(MAX_MEDIA_SCALE);

    // Wheel down clamps to minScale
    let lowZoom = initial;
    for (let i = 0; i < 40; i += 1) {
      lowZoom = applyWheelZoom(lowZoom, {
        deltaY: 120,
        cursor: { x: 0, y: 0 },
        natural,
        viewport,
        fitScale,
      });
    }
    expect(lowZoom.scale).toBe(computeZoomBounds(fitScale).minScale);

    // Discrete zoom steps
    const stepUp = stepMediaZoom(initial, "in", natural, viewport, fitScale);
    expect(stepUp.scale).toBeGreaterThan(initial.scale);
    const stepDown = stepMediaZoom(stepUp, "out", natural, viewport, fitScale);
    expect(stepDown.scale).toBeLessThan(stepUp.scale);

    // Actual 1:1 transform & quick toggle
    const actual = createActualTransform(natural, viewport);
    expect(actual.scale).toBe(1);
    expect(actual.mode).toBe("actual");

    const toggledFromFit = toggleQuickZoom(initial, { x: 0, y: 0 }, natural, viewport, fitScale);
    expect(toggledFromFit.scale).toBe(1);
    const toggledBack = toggleQuickZoom(toggledFromFit, { x: 0, y: 0 }, natural, viewport, fitScale);
    expect(toggledBack.scale).toBeCloseTo(fitScale, 4);
    expect(toggledBack.mode).toBe("fit");

    // Small image (fitScale === 1) toggles between 1x and 2x
    const smallFit = createFitTransform({ width: 300, height: 200 }, viewport);
    const smallZoomed = toggleQuickZoom(smallFit, { x: 0, y: 0 }, { width: 300, height: 200 }, viewport, 1);
    expect(smallZoomed.scale).toBe(2);

    // Pan clamping: fits inside viewport -> clamped to (0, 0); zoomed beyond -> clamped to maxPan
    expect(clampPanOffset(120, -80, 0.4, natural, viewport)).toEqual({
      offsetX: 0,
      offsetY: 0,
    });
    const clampedZoomed = clampPanOffset(5000, -5000, 2, natural, viewport);
    expect(clampedZoomed.offsetX).toBe(1500); // (2000*2 - 1000)/2 = 1500
    expect(clampedZoomed.offsetY).toBe(-600); // -(1000*2 - 800)/2 = -600

    // Pinch zoom
    const startPinch = computePinchMetrics({ x: 100, y: 100 }, { x: 200, y: 100 });
    const endPinch = computePinchMetrics({ x: 50, y: 100 }, { x: 250, y: 100 });
    expect(startPinch.distance).toBe(100);
    expect(endPinch.distance).toBe(200);
    const pinched = applyPinchZoom(
      initial,
      startPinch,
      endPinch,
      { x: 500, y: 400 },
      natural,
      viewport,
      fitScale,
    );
    expect(pinched.scale).toBeCloseTo(1, 3);

    // zoomTransformAtPoint returns valid clamped transform
    const directZoom = zoomTransformAtPoint(initial, 2, { x: 0, y: 0 }, natural, viewport, fitScale);
    expect(directZoom.scale).toBe(2);
  });

  it("handles gallery navigation, source path sanitization (stripping sessionToken), and format inference", () => {
    expect(stepGalleryIndex(0, -1, 4)).toBe(3);
    expect(stepGalleryIndex(3, 1, 4)).toBe(0);
    expect(stepGalleryIndex(0, 1, 1)).toBe(0);
    expect(stepGalleryIndex(0, 1, 0)).toBe(0);

    // Extracts path param and strips tokens so credentials never leak in UI
    expect(
      extractDisplaySourcePath(
        "/api/projects/p1/knowledge/raw?path=docs%2Fart%2Fshot.png&sessionToken=secret-jwt&relayToken=relay-123",
      ),
    ).toBe("docs/art/shot.png");

    expect(
      extractDisplaySourcePath(
        "/api/projects/p1/dispatch/attachments/att-1?sessionToken=secret-jwt",
        "attachments/hud.png",
      ),
    ).toBe("attachments/hud.png");

    expect(extractDisplaySourcePath("data:image/png;base64,iVBORw0KGgo=")).toBe(
      "inline data URI (PNG)",
    );

    expect(inferMediaFormatLabel("docs/art/ui.webp")).toBe("WEBP");
    expect(inferMediaFormatLabel("/api/attachments/1", "image/jpeg", "pic")).toBe("JPG");
    expect(isImagePath("artifacts/01-light.png")).toBe(true);
    expect(isImagePath("docs/design/spec.md")).toBe(false);
  });
});

describe("2. Unified InlineMediaThumbnail & MediaLightbox Interaction", () => {
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
    delete document.documentElement.dataset.reducedMotion;
    vi.restoreAllMocks();
  });

  it("shows loading state, natural dimensions on load, clear retryable error state with sanitized path, and zero residual overlay after close", async () => {
    const user = userEvent.setup();
    const galleryItems: MediaLightboxItem[] = [
      {
        id: "img-1",
        src: "/api/projects/p1/knowledge/raw?path=docs%2Fart%2Fshot-1.png&sessionToken=top-secret-token",
        alt: "主界面浅色截图",
        title: "主界面浅色截图",
        sourcePath: "docs/art/shot-1.png",
      },
      {
        id: "img-2",
        src: "/api/projects/p1/knowledge/raw?path=docs%2Fart%2Fshot-2.webp&sessionToken=top-secret-token",
        alt: "窄屏深色截图",
        title: "窄屏深色截图",
        sourcePath: "docs/art/shot-2.webp",
      },
    ];

    function Harness() {
      const [openIdx, setOpenIdx] = useState<number | null>(null);
      return (
        <div>
          <InlineMediaThumbnail
            item={galleryItems[0]!}
            variant="prose"
            testId="unit-thumb-0"
            onOpen={() => setOpenIdx(0)}
          />
          <MediaLightbox
            open={openIdx !== null}
            items={galleryItems}
            index={openIdx ?? 0}
            onIndexChange={setOpenIdx}
            onClose={() => setOpenIdx(null)}
          />
        </div>
      );
    }

    render(<Harness />);

    const thumb = screen.getByTestId("unit-thumb-0");
    // Initial loading indicator visible before onLoad
    expect(within(thumb).getByTestId("media-thumbnail-loading")).toBeInTheDocument();

    const img = within(thumb).getByRole("img", { name: "主界面浅色截图" }) as HTMLImageElement;
    Object.defineProperty(img, "naturalWidth", { value: 1920, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: 1080, configurable: true });
    fireEvent.load(img);

    await waitFor(() => {
      expect(within(thumb).queryByTestId("media-thumbnail-loading")).toBeNull();
    });
    expect(thumb).toHaveTextContent("1920×1080");
    expect(thumb).toHaveTextContent("PNG");

    // Simulate failure -> shows clear fallback with sourcePath (and NO sessionToken leak) + retry
    fireEvent.error(img);
    const errCard = await within(thumb).findByTestId("media-thumbnail-error");
    expect(errCard).toHaveTextContent("docs/art/shot-1.png");
    expect(errCard.textContent).not.toContain("top-secret-token");

    await user.click(within(errCard).getByRole("button", { name: /重试加载/ }));
    expect(within(thumb).getByRole("img", { name: "主界面浅色截图" })).toBeInTheDocument();

    // Open lightbox
    await user.click(within(thumb).getByRole("img", { name: "主界面浅色截图" }));
    const dialog = await screen.findByTestId("media-lightbox");
    expect(dialog).toBeInTheDocument();
    expect(document.body.style.overflow).toBe("hidden");
    expect(dialog).toHaveTextContent("1 / 2");
    expect(dialog).toHaveTextContent("docs/art/shot-1.png");
    expect(dialog.textContent).not.toContain("top-secret-token");

    // Wheel zoom in & out
    const stage = within(dialog).getByTestId("media-lightbox-stage");
    const zoomLabel = within(dialog).getByTestId("media-lightbox-zoom-level");
    const beforePct = parseInt(zoomLabel.textContent ?? "100", 10);

    fireEvent.wheel(stage, { deltaY: -120, clientX: 300, clientY: 200 });
    const afterWheelInPct = parseInt(zoomLabel.textContent ?? "100", 10);
    expect(afterWheelInPct).toBeGreaterThan(beforePct);

    // Click 1:1 button & Fit button
    await user.click(within(dialog).getByTestId("media-lightbox-actual"));
    expect(zoomLabel).toHaveTextContent("100%");

    // Zoom in via button and drag-pan
    await user.click(within(dialog).getByTestId("media-lightbox-zoom-in"));
    expect(parseInt(zoomLabel.textContent ?? "100", 10)).toBeGreaterThan(100);

    const canvas = within(dialog).getByTestId("media-lightbox-canvas");
    const transformBeforePan = canvas.style.transform;
    fireEvent.pointerDown(stage, { pointerId: 1, button: 0, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 260, clientY: 230 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    expect(canvas.style.transform).not.toBe(transformBeforePan);

    await user.click(within(dialog).getByTestId("media-lightbox-fit"));

    // Keyboard ArrowRight switches to second image; ArrowLeft wraps/returns
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => {
      expect(dialog).toHaveTextContent("2 / 2");
      expect(dialog).toHaveTextContent("窄屏深色截图");
    });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await waitFor(() => {
      expect(dialog).toHaveTextContent("1 / 2");
    });

    // Escape closes and leaves zero residual dialog or scrim
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("media-lightbox")).toBeNull();
    });
    expect(document.body.querySelectorAll('[role="dialog"]').length).toBe(0);
    expect(document.body.style.overflow).toBe("");
  });

  it("respects prefers-reduced-motion when lightbox opens and closes", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      media: "(prefers-reduced-motion: reduce)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    const items: MediaLightboxItem[] = [
      { id: "m1", src: "https://example.com/a.png", alt: "A" },
    ];
    render(
      <MediaLightbox
        open
        items={items}
        index={0}
        onIndexChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const dialog = screen.getByTestId("media-lightbox");
    expect(dialog.getAttribute("data-reduced-motion")).toBe("true");
    vi.unstubAllGlobals();
  });
});

describe("3. Site-Wide Integration: Markdown, Task Reports, Wiki, Inspector & Global Chat", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.body.style.overflow = "";
  });

  it("renders both Markdown image embeds and image links inline with shared multi-image Lightbox", async () => {
    const user = userEvent.setup();
    const md = [
      "# 设计参考",
      "",
      "![浅色主图](./ui-reference/01-light.png)",
      "",
      "以及过程截图链接：[深色对比](./ui-reference/02-dark.webp)",
      "",
      "<img src=x onerror=alert(1)>",
    ].join("\n");

    render(
      <MarkdownContent
        content={md}
        context={{
          surface: "wiki",
          projectId: "p1",
          docPath: "docs/art/design.md",
        }}
      />,
    );

    const imgs = screen.getAllByRole("img");
    expect(imgs).toHaveLength(2);
    expect(imgs[0]?.getAttribute("src")).toContain("docs%2Fart%2Fui-reference%2F01-light.png");
    expect(imgs[1]?.getAttribute("src")).toContain("docs%2Fart%2Fui-reference%2F02-dark.webp");

    // Click first image -> opens shared gallery lightbox 1 / 2 and navigates to 2 / 2
    await user.click(imgs[0]!);
    const dialog = await screen.findByTestId("media-lightbox");
    expect(dialog).toHaveTextContent("1 / 2");
    expect(dialog).toHaveTextContent("浅色主图");

    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => {
      expect(dialog).toHaveTextContent("2 / 2");
      expect(dialog).toHaveTextContent("深色对比");
    });

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("media-lightbox")).toBeNull();
    });
  });

  it("renders inline image thumbnails in ProjectTaskReportsView for task processArtifacts and legacy artifacts", async () => {
    const user = userEvent.setup();
    const mockReports: ProjectTaskReportsResponse = {
      summary: {
        totalTasks: 1,
        completedTasks: 1,
        runningTasks: 0,
        attentionTasks: 0,
        structuredReportsCount: 1,
        synthesizedReportsCount: 0,
        coveragePercent: 100,
        totalDecisionsCount: 0,
        totalTechChoicesCount: 0,
        totalProcessArtifactsCount: 2,
        recentDecisions: [],
        recentTechChoices: [],
        architectureHighlights: [],
      },
      reports: [
        {
          taskId: "tkt-img",
          projectId: "proj-1",
          title: "任务报告缩略图联调",
          roleLabel: "Frontend",
          status: "done",
          source: "structured",
          agentId: "codex",
          modelId: "gpt-5",
          modelTier: "t2",
          attemptNo: 1,
          branchName: "gs/ticket/tkt-img",
          mergeCommitSha: "abc1234",
          durationMs: 12000,
          executiveSummary: "包含内联截图的任务总结 ![内联图](artifacts/inline-shot.png)",
          decisions: [],
          technicalChoices: [],
          architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
          implementation: { approach: "已完成交付", steps: [], changedFiles: [] },
          outcome: { achieved: "已验收", metrics: [], verification: "ok", risksOrFollowups: [] },
          gateReport: null,
          processArtifacts: [
            {
              path: "artifacts/desktop-light.png",
              name: "desktop-light.png",
              title: "desktop-light.png",
              category: "art",
              kind: "image",
              rawUrl: "/api/projects/proj-1/knowledge/raw?path=artifacts%2Fdesktop-light.png",
            },
            {
              path: "artifacts/mobile-dark.webp",
              name: "mobile-dark.webp",
              title: "mobile-dark.webp",
              category: "art",
              kind: "image",
              rawUrl: "/api/projects/proj-1/knowledge/raw?path=artifacts%2Fmobile-dark.webp",
            },
          ],
          wikiDocsUpdated: [],
          completeness: { score: 4, total: 5, missingSections: ["decisions"] },
          reportMdPath: ".gamestudio/task-reports/tkt-img.md",
          markdownContent: "# Report",
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_100_000,
          finishedAt: 1_700_000_100_000,
        },
      ],
      unlinkedProcessArtifacts: [
        {
          path: "docs/screenshots/legacy-shot.png",
          name: "legacy-shot.png",
          title: "legacy-shot.png",
          category: "art",
          kind: "image",
          docType: "process_artifact",
          exclusionReason: "non_core_asset",
          exclusionDetail: "过程截图已隔离出核心 Wiki",
          rawUrl: "/api/projects/proj-1/knowledge/raw?path=docs%2Fscreenshots%2Flegacy-shot.png",
          sizeBytes: 2048,
          updatedAt: 1_700_000_000_000,
          excerpt: "docs/screenshots/legacy-shot.png",
        },
      ],
    };

    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(mockReports);

    const origWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    try {
      render(
        <StudioHarness>
          <ProjectTaskReportsView projectId="proj-1" projectName="TestGame" />
        </StudioHarness>,
      );

      const taskBtn = await screen.findByTestId("task-report-item");
      await user.click(taskBtn);

      // Image processArtifacts render immediately inline as thumbnails (not hidden behind click-to-load)
      const grid = await screen.findByTestId("task-report-image-artifacts");
      const gridImgs = within(grid).getAllByRole("img");
      expect(gridImgs).toHaveLength(2);

      await user.click(gridImgs[0]!);
      const lightbox = await screen.findByTestId("media-lightbox");
      expect(lightbox).toHaveTextContent("1 / 2");
      expect(lightbox).toHaveTextContent("desktop-light.png");

      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() => {
        expect(screen.queryByTestId("media-lightbox")).toBeNull();
      });

      // Legacy image artifact also opens unified Lightbox
      await user.click(screen.getByTestId("reports-mobile-back-to-list"));
      await user.click(await screen.findByText("legacy-shot.png"));
      const legacyView = await screen.findByTestId("legacy-process-artifact-view");
      const legacyImg = within(legacyView).getByRole("img", { name: "legacy-shot.png" });
      await user.click(legacyImg);
      expect(await screen.findByTestId("media-lightbox")).toHaveTextContent("legacy-shot.png");
      fireEvent.keyDown(window, { key: "Escape" });
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
    }
  });

  it("renders Wiki direct image assets with unified multi-image Lightbox and Inspector visual deliverables with zoom & Prev/Next", async () => {
    const user = userEvent.setup();
    const listing: ProjectKnowledgeListing = {
      workspaceRoot: "/mock/ws",
      counts: { all: 2, design: 0, tech: 0, art: 2, qa: 0, general: 0 },
      lifecycleCounts: { canonical: 2, draft: 0, superseded: 0, archived: 0 },
      sourceCounts: { ledger: 0, docs: 2, superpowers: 0, root: 0 },
      kindCounts: { markdown: 0, json: 0, text: 0, image: 2, video: 0, audio: 0 },
      items: [
        {
          path: "docs/art/ui-reference/01-light.png",
          name: "01-light.png",
          title: "01-light.png",
          category: "art",
          kind: "image",
          docStatus: "canonical",
          sourceGroup: "docs",
          rawUrl: "/api/projects/proj-1/knowledge/raw?path=docs%2Fart%2Fui-reference%2F01-light.png",
          sizeBytes: 4096,
          updatedAt: 1_700_000_200_000,
          excerpt: "light",
        },
        {
          path: "docs/art/ui-reference/02-dark.png",
          name: "02-dark.png",
          title: "02-dark.png",
          category: "art",
          kind: "image",
          docStatus: "canonical",
          sourceGroup: "docs",
          rawUrl: "/api/projects/proj-1/knowledge/raw?path=docs%2Fart%2Fui-reference%2F02-dark.png",
          sizeBytes: 4096,
          updatedAt: 1_700_000_100_000,
          excerpt: "dark",
        },
      ],
    };
    vi.spyOn(api, "getProjectStandardization").mockResolvedValue({
      audit: {
        workspaceRoot: "/mock/ws",
        exists: true,
        isDirectory: true,
        isGitRepo: false,
        detectedEngine: "web",
        hasManifest: false,
        complianceScore: 100,
        grade: "standard",
        summary: "ok",
        checks: [],
        protectedZones: [],
        legacyDocDirs: [],
        discoveredSkillsCount: 0,
        docStats: {
          total: 2,
          coreWikiCount: 2,
          processQuarantineCount: 0,
          historicalCount: 0,
          unclassifiedCount: 0,
          missingFrontmatterCount: 0,
        },
        classifiedDocs: [],
        backups: [],
        manifest: null,
      },
    });
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue(listing);

    const { unmount } = render(
      <StudioHarness>
        <ProjectKnowledgeBaseView projectId="proj-1" projectName="TestGame" />
      </StudioHarness>,
    );

    const mainStageImg = await screen.findByTestId("wiki-image-stage-thumb");
    await user.click(within(mainStageImg).getByRole("img", { name: "01-light.png" }));
    const wikiLightbox = await screen.findByTestId("media-lightbox");
    expect(wikiLightbox).toHaveTextContent("1 / 2");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => {
      expect(wikiLightbox).toHaveTextContent("2 / 2");
      expect(wikiLightbox).toHaveTextContent("02-dark.png");
    });
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("media-lightbox")).toBeNull();
    });
    unmount();

    // InspectorTaskReportBody with multiple deliverables preserves inspector-image-lightbox + zoom + Prev/Next + Wiki jump
    const job: WorkerJob = {
      id: "job-1",
      projectId: "proj-1",
      dispatchMessageId: "msg-1",
      orcaDispatchId: null,
      taskTitle: "视觉对比验收",
      roleLabel: "UI Engineer",
      agentId: "codex",
      modelId: "gpt-5",
      worktreeMode: "inherit",
      skillIds: [],
      specMd: "验收",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 1,
      status: "done",
      resultSummary: "完成",
      previewUrl: null,
      lastError: null,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_100_000,
      finishedAt: 1_700_000_100_000,
      deliverables: [
        {
          path: "docs/art/ui-reference/01-light.png",
          name: "01-light.png",
          title: "01-light.png",
          category: "art",
          kind: "image",
          rawUrl: "/api/projects/proj-1/knowledge/raw?path=docs%2Fart%2Fui-reference%2F01-light.png",
        },
        {
          path: "docs/art/ui-reference/02-dark.png",
          name: "02-dark.png",
          title: "02-dark.png",
          category: "art",
          kind: "image",
          rawUrl: "/api/projects/proj-1/knowledge/raw?path=docs%2Fart%2Fui-reference%2F02-dark.png",
        },
      ],
    };

    render(
      <InspectorTaskReportBody
        projectId="proj-1"
        taskId="job-1"
        job={job}
        structuredReport={null}
        loadingStructuredReport={false}
        onOpenKnowledgeDoc={mockOpenKnowledgeDoc}
      />,
    );

    await user.click(
      screen.getByTestId("inspector-visual-shot-docs/art/ui-reference/01-light.png"),
    );
    const inspLightbox = await screen.findByTestId("inspector-image-lightbox");
    expect(inspLightbox).toHaveTextContent("1 / 2");
    expect(within(inspLightbox).getByTestId("media-lightbox-zoom-level")).toBeInTheDocument();
    await user.click(within(inspLightbox).getByRole("button", { name: /在 Wiki 中查看/ }));
    expect(mockOpenKnowledgeDoc).toHaveBeenCalledWith("docs/art/ui-reference/01-light.png");
    await waitFor(() => {
      expect(screen.queryByTestId("inspector-image-lightbox")).toBeNull();
    });
  });

  it("opens MediaLightbox when clicking image attachments in StudioGlobalDispatcherChatView", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getGlobalDispatch").mockResolvedValue({
      thread: {
        id: "global-1",
        status: "idle",
        latestDigest: null,
        activeRunsCount: 0,
        updatedAt: 1_700_000_000_000,
      },
      messages: [
        {
          id: "gm-1",
          role: "user",
          kind: "chat",
          contentMd: "请参考这两张图",
          targetProjectIds: ["proj-1"],
          linkedProjectId: null,
          status: "delivered",
          decisionChoice: null,
          payload: {
            attachments: [
              {
                id: "att-1",
                name: "ref-a.png",
                mimeType: "image/png",
                sizeBytes: 1024,
                url: "/api/dispatch/global/attachments/att-1",
              },
              {
                id: "att-2",
                name: "ref-b.webp",
                mimeType: "image/webp",
                sizeBytes: 2048,
                url: "/api/dispatch/global/attachments/att-2",
              },
            ],
          },
          createdAt: 1_700_000_000_000,
        },
      ],
      messagePagination: {
        hasMoreOlder: false,
        oldestMessageId: "gm-1",
        newestMessageId: "gm-1",
        totalCount: 1,
      },
      userMessageOutline: [],
    } as never);

    render(
      <StudioHarness>
        <StudioGlobalDispatcherChatView />
      </StudioHarness>,
    );

    const imgA = await screen.findByAltText("ref-a.png");
    await user.click(imgA);
    const dialog = await screen.findByTestId("media-lightbox");
    expect(dialog).toHaveTextContent("1 / 2");
    expect(dialog).toHaveTextContent("ref-a.png");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => {
      expect(dialog).toHaveTextContent("2 / 2");
      expect(dialog).toHaveTextContent("ref-b.webp");
    });
    fireEvent.keyDown(window, { key: "Escape" });
  });

  it("enforces zero hardcoded palette/hex colors across new media components", () => {
    const mediaDir = path.resolve(__dirname, "../src/components/media");
    expect(fs.existsSync(mediaDir)).toBe(true);
    const files = fs
      .readdirSync(mediaDir)
      .filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"));
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const file of files) {
      const content = fs.readFileSync(path.join(mediaDir, file), "utf8");
      expect(content).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(content).not.toMatch(
        /\b(?:bg|text|border)-(?:slate|gray|zinc|indigo|cyan|sky|blue|violet|purple|emerald|green|amber|yellow|rose|red|orange|teal|pink)-\d{2,3}\b/,
      );
    }
  });
});
