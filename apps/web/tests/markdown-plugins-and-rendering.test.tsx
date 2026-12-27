import { createContext, useContext, useState, type ReactNode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownContent } from "../src/components/MarkdownContent";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { api, type ProjectKnowledgeItem } from "../src/lib/api";
import type { SettingsSection } from "../src/lib/settings-catalog";
import {
  createMarkdownPluginRegistry,
  defaultMarkdownPluginRegistry,
  type MarkdownRendererPlugin,
} from "../src/lib/markdown-plugins";

interface MockStudioContextValue {
  selectedKnowledgePath: string | null;
  setSelectedKnowledgePath: (next: string | null) => void;
  setProjectKnowledgeCount: (projectId: string, count: number) => void;
  openExecutionDrawer: () => void;
  openProjectView: () => void;
  openTaskReport: () => void;
  dispatchVersionByProject: Record<string, number>;
  // StudioSettingsView fields
  user: {
    id: string;
    username: string;
    displayName: string;
    role: "admin";
    isActive: boolean;
    allProjects: boolean;
    permissions: string[];
    createdAt: number;
  };
  theme: "light" | "dark";
  toggleTheme: () => void;
  palette: "neutral";
  setPalette: () => void;
  resetPalette: () => void;
  notificationsEnabled: boolean;
  setNotificationsEnabled: () => void;
  sendShortcut: "enter" | "mod_enter";
  setSendShortcut: () => void;
  rightPanelWidth: number;
  setRightPanelWidth: () => void;
  resetRightPanelWidth: () => void;
  leftSidebarWidth: number;
  setLeftSidebarWidth: () => void;
  resetLeftSidebarWidth: () => void;
  runtimeStatus: null;
  studioSettings: null;
  setStudioSettingsSnapshot: () => void;
  subscriptionUsage: null;
  setSubscriptionUsageSnapshot: () => void;
  settingsSection: SettingsSection;
  setSettingsSection: () => void;
  settingsAnchorId: null;
  clearSettingsAnchorId: () => void;
  can: () => boolean;
  loadingData: boolean;
  refreshAll: () => Promise<void>;
  refreshRuntimeAndDispatch: () => Promise<void>;
  setAccountModalOpen: () => void;
  logout: () => Promise<void>;
  connectionChannel: "direct";
  connectionSwitching: boolean;
  switchConnectionChannel: () => Promise<void>;
  lanDiscoveryStatus: null;
  refreshLanDiscoveryStatus: () => Promise<void>;
  approveLanPairing: () => Promise<void>;
  rejectLanPairing: () => Promise<void>;
  revokePairedDevice: () => Promise<void>;
}

const mockSetSelectedKnowledgePath = vi.fn();
const mockSetProjectKnowledgeCount = vi.fn();
const MockStudioContext = createContext<MockStudioContextValue | null>(null);

function createBaseStudioValue(
  overrides?: Partial<MockStudioContextValue>,
): MockStudioContextValue {
  return {
    selectedKnowledgePath: null,
    setSelectedKnowledgePath: mockSetSelectedKnowledgePath,
    setProjectKnowledgeCount: mockSetProjectKnowledgeCount,
    openExecutionDrawer: vi.fn(),
    openProjectView: vi.fn(),
    openTaskReport: vi.fn(),
    dispatchVersionByProject: {},
    user: {
      id: "u-admin",
      username: "admin",
      displayName: "制作人",
      role: "admin",
      isActive: true,
      allProjects: true,
      permissions: ["view", "discuss", "task_manage", "project_manage", "governance_manage", "user_manage"],
      createdAt: 1_765_000_000_000,
    },
    theme: "light",
    toggleTheme: vi.fn(),
    palette: "neutral",
    setPalette: vi.fn(),
    resetPalette: vi.fn(),
    notificationsEnabled: true,
    setNotificationsEnabled: vi.fn(),
    sendShortcut: "enter",
    setSendShortcut: vi.fn(),
    rightPanelWidth: 420,
    setRightPanelWidth: vi.fn(),
    resetRightPanelWidth: vi.fn(),
    leftSidebarWidth: 252,
    setLeftSidebarWidth: vi.fn(),
    resetLeftSidebarWidth: vi.fn(),
    runtimeStatus: null,
    studioSettings: null,
    setStudioSettingsSnapshot: vi.fn(),
    subscriptionUsage: null,
    setSubscriptionUsageSnapshot: vi.fn(),
    settingsSection: "general",
    setSettingsSection: vi.fn(),
    settingsAnchorId: null,
    clearSettingsAnchorId: vi.fn(),
    can: () => true,
    loadingData: false,
    refreshAll: async () => undefined,
    refreshRuntimeAndDispatch: async () => undefined,
    setAccountModalOpen: vi.fn(),
    logout: async () => undefined,
    connectionChannel: "direct",
    connectionSwitching: false,
    switchConnectionChannel: async () => undefined,
    lanDiscoveryStatus: null,
    refreshLanDiscoveryStatus: async () => undefined,
    approveLanPairing: async () => undefined,
    rejectLanPairing: async () => undefined,
    revokePairedDevice: async () => undefined,
    ...overrides,
  };
}

function StudioHarness({
  children,
  initialPath = null,
}: {
  children: ReactNode;
  initialPath?: string | null;
}) {
  const [selectedKnowledgePath, setPath] = useState<string | null>(initialPath);
  const value = createBaseStudioValue({
    selectedKnowledgePath,
    setSelectedKnowledgePath: (next) => {
      mockSetSelectedKnowledgePath(next);
      setPath(next);
    },
  });
  return (
    <MockStudioContext.Provider value={value}>
      {children}
    </MockStudioContext.Provider>
  );
}

vi.mock("../src/lib/store", () => ({
  DEFAULT_LEFT_SIDEBAR_WIDTH: 252,
  DEFAULT_RIGHT_PANEL_WIDTH: 420,
  MIN_LEFT_SIDEBAR_WIDTH: 200,
  MAX_LEFT_SIDEBAR_WIDTH: 420,
  MIN_RIGHT_PANEL_WIDTH: 340,
  MAX_RIGHT_PANEL_WIDTH: 680,
  useOptionalStudio: () => useContext(MockStudioContext),
  useStudio: () => {
    const ctx = useContext(MockStudioContext);
    return ctx ?? createBaseStudioValue();
  },
}));

describe("1. Markdown Plugin Registry, Extensibility & Fault Isolation", () => {
  beforeEach(() => {
    window.localStorage.clear();
    defaultMarkdownPluginRegistry.resetEnabledState();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    defaultMarkdownPluginRegistry.resetEnabledState();
  });

  it("allows registering a custom content plugin without modifying MarkdownContent core", () => {
    const registry = createMarkdownPluginRegistry();
    const customPlugin: MarkdownRendererPlugin = {
      id: "custom.dialogue",
      name: "对话脚本预览",
      description: "渲染 dialogue 代码块",
      category: "diagram",
      priority: 300,
      codeBlock: {
        match: (lang) => lang === "dialogue",
        render: ({ code }) => (
          <div data-testid="custom-dialogue-plugin">
            <strong>DIALOGUE:</strong> {code}
          </div>
        ),
      },
    };
    registry.register(customPlugin);

    render(
      <MarkdownContent
        registry={registry}
        content={"```dialogue\nHero: Ready for battle!\n```"}
      />,
    );

    expect(screen.getByTestId("custom-dialogue-plugin")).toHaveTextContent(
      "Hero: Ready for battle!",
    );
  });

  it("toggles plugin enable/disable dynamically and isolates plugin crashes cleanly", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const registry = createMarkdownPluginRegistry();

    const crashingPlugin: MarkdownRendererPlugin = {
      id: "test.crasher",
      name: "故障测试插件",
      description: "测试异常隔离",
      category: "diagram",
      priority: 500,
      preprocessMarkdown: () => {
        // Also ensure normal plugins survive even if another plugin crashes later
        throw new Error("preprocess boom");
      },
      codeBlock: {
        match: (lang) => lang === "boom",
        render: () => {
          throw new Error("render boom");
        },
      },
    };
    registry.register(crashingPlugin);

    render(
      <MarkdownContent
        registry={registry}
        content={"正常前置段落\n\n```boom\nsecret payload\n```\n\n正常后置段落"}
      />,
    );

    expect(screen.getByText("正常前置段落")).toBeInTheDocument();
    expect(screen.getByText("正常后置段落")).toBeInTheDocument();
    const fallback = screen.getByTestId("markdown-plugin-error-fallback");
    expect(fallback).toHaveTextContent("故障测试插件");
    expect(fallback).toHaveTextContent("secret payload");
    errSpy.mockRestore();
  });

  it("supports disabling and re-enabling built-in diagram plugin on the default registry", () => {
    const md = "```mermaid\nflowchart LR\n  A --> B\n```";
    const { rerender } = render(<MarkdownContent content={md} />);
    expect(screen.getByTestId("markdown-diagram-svg")).toBeInTheDocument();

    defaultMarkdownPluginRegistry.setEnabled("gs.diagram", false);
    rerender(<MarkdownContent content={md} />);
    expect(screen.queryByTestId("markdown-diagram-svg")).toBeNull();
    expect(screen.getByTestId("markdown-code-block")).toHaveTextContent("A --> B");

    defaultMarkdownPluginRegistry.setEnabled("gs.diagram", true);
    rerender(<MarkdownContent content={md} />);
    expect(screen.getByTestId("markdown-diagram-svg")).toBeInTheDocument();
  });
});

describe("2. Architecture Diagrams Plugin (Mermaid Flowchart / State / Sequence / Class / Architecture JSON)", () => {
  it("renders Mermaid flowchart with subgraphs and multi-edges into inline SVG and toggles source view", async () => {
    const user = userEvent.setup();
    const md = [
      "```mermaid",
      "flowchart TB",
      '  subgraph Client["前端工作台"]',
      '    Wiki["Wiki 知识库"]',
      '    Chat["总控对话"]',
      "  end",
      '  subgraph Server["服务端"]',
      '    Raw["/knowledge/raw"]',
      "  end",
      "  Wiki & Chat --> Raw",
      "```",
    ].join("\n");

    render(<MarkdownContent content={md} />);

    const card = screen.getByTestId("markdown-diagram-card");
    const svg = within(card).getByTestId("markdown-diagram-svg");
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.textContent).toContain("前端工作台");
    expect(svg.textContent).toContain("Wiki 知识库");
    expect(svg.textContent).toContain("/knowledge/raw");

    // Toggle to source view and back (borderless segmented role="tab" control)
    const sourceTab = within(card).getByRole("tab", { name: "源码" });
    const diagramTab = within(card).getByRole("tab", { name: "图表" });
    expect(sourceTab).not.toHaveClass("gs-btn-primary");
    expect(diagramTab).not.toHaveClass("gs-btn-primary");
    await user.click(sourceTab);
    expect(sourceTab).toHaveAttribute("aria-selected", "true");
    expect(within(card).getByText(/flowchart TB/)).toBeInTheDocument();
    await user.click(diagramTab);
    expect(diagramTab).toHaveAttribute("aria-selected", "true");
    expect(within(card).getByTestId("markdown-diagram-svg")).toBeInTheDocument();
  });

  it("renders stateDiagram-v2, sequenceDiagram, classDiagram, and architecture JSON into SVGs", () => {
    const md = [
      "```mermaid",
      "stateDiagram-v2",
      "  [*] --> Idle",
      "  Idle --> Running: 启动",
      "  Running --> [*]",
      "```",
      "",
      "```mermaid",
      "sequenceDiagram",
      "  participant U as 制作人",
      "  participant S as 服务端",
      "  U->>S: 请求预览视频",
      "  S-->>U: 206 Partial Content",
      "```",
      "",
      "```mermaid",
      "classDiagram",
      "  class PluginRegistry {",
      "    +register()",
      "    +setEnabled()",
      "  }",
      "  class DiagramPlugin",
      "  PluginRegistry --> DiagramPlugin",
      "```",
      "",
      "```architecture",
      '{"nodes":[{"id":"web","label":"Web 工作台"},{"id":"srv","label":"控制面"}],"edges":[{"from":"web","to":"srv","label":"HTTP/WS"}]}',
      "```",
    ].join("\n");

    render(<MarkdownContent content={md} />);
    const svgs = screen.getAllByTestId("markdown-diagram-svg");
    expect(svgs.length).toBe(4);
    expect(svgs[0]?.textContent).toContain("Running");
    expect(svgs[1]?.textContent).toContain("206 Partial Content");
    expect(svgs[2]?.textContent).toContain("PluginRegistry");
    expect(svgs[3]?.textContent).toContain("Web 工作台");
  });

  it("parses sequenceDiagram lazy participant IDs before -->> without phantom trailing hyphen participants", () => {
    const md = [
      "```mermaid",
      "sequenceDiagram",
      "  Pool-->>Sim: 回收对象",
      "  game-pool-->>sim-core: 回传结果",
      "```",
    ].join("\n");

    render(<MarkdownContent content={md} />);
    const svg = screen.getByTestId("markdown-diagram-svg");
    expect(svg.textContent).toContain("Pool");
    expect(svg.textContent).toContain("Sim");
    expect(svg.textContent).toContain("回收对象");
    expect(svg.textContent).toContain("game-pool");
    expect(svg.textContent).toContain("sim-core");
    expect(svg.textContent).not.toContain("Pool-");
    expect(svg.textContent).not.toContain("game-pool-");
    expect(svg.querySelectorAll('line[stroke-dasharray]').length).toBeGreaterThanOrEqual(2);
  });

  it("degrades malformed diagram syntax gracefully with readable source fallback", () => {
    render(
      <MarkdownContent content={"```mermaid\nflowchart TB\n   \n```"} />,
    );
    const fallback = screen.getByTestId("markdown-diagram-fallback");
    expect(fallback).toHaveTextContent("flowchart TB");
  });
});

describe("3. Code & Script Blocks Plugin (Highlighting, Line Numbers, Diff, Collapse, Download & Copy)", () => {
  it("renders script blocks with syntax tokens, line numbers, wrap toggle, copy, and collapse for long blocks", async () => {
    const user = userEvent.setup();
    const longLines = Array.from({ length: 30 }, (_, idx) => `echo "line ${idx + 1}"`).join("\n");
    const md = [
      '```bash title="deploy.sh"',
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      'export TMPDIR="/Volumes/FData/MacStorage/Temporary/gamestudio"',
      longLines,
      "```",
    ].join("\n");

    render(<MarkdownContent content={md} />);
    const block = screen.getByTestId("markdown-code-block");
    expect(within(block).getByText("BASH")).toBeInTheDocument();
    expect(within(block).getByText("deploy.sh")).toBeInTheDocument();
    expect(block.querySelectorAll("[data-token-type]").length).toBeGreaterThan(0);
    expect(block.querySelectorAll("[data-line-number]").length).toBeGreaterThan(0);

    // Collapsed initially because > 24 lines
    const expandBtn = within(block).getByRole("button", { name: /展开全部/ });
    await user.click(expandBtn);
    expect(within(block).getByRole("button", { name: /收起/ })).toBeInTheDocument();

    // Copy action
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    await user.click(within(block).getByRole("button", { name: /复制/ }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(within(block).getByText("已复制")).toBeInTheDocument();
  });

  it("highlights diff additions and deletions distinctly", () => {
    const md = [
      "```diff",
      "@@ -1,2 +1,2 @@",
      "-const oldMode = false;",
      "+const pluginMode = true;",
      "```",
    ].join("\n");
    render(<MarkdownContent content={md} />);
    const block = screen.getByTestId("markdown-code-block");
    expect(block.querySelector('[data-diff-line="del"]')).not.toBeNull();
    expect(block.querySelector('[data-diff-line="add"]')).not.toBeNull();
    expect(block.querySelector('[data-diff-line="hunk"]')).not.toBeNull();
  });
});

describe("4. Media Player Plugin (Inline Video, Audio, Relative Wiki Resolution & Fallback)", () => {
  it("renders inline <video controls> & <audio controls> consistently in wiki and chat surfaces, and degrades on media error", async () => {
    const user = userEvent.setup();
    const md = [
      "![演示视频](./media/demo.mp4)",
      "",
      "[音效试听](./media/bgm.wav)",
      "",
      "```video",
      "src: ./media/clip.webm",
      "title: 剪辑预览",
      "```",
      "",
      "![相对图片](ui-reference/01-chat-clean-light.png)",
    ].join("\n");

    const { container, rerender } = render(
      <MarkdownContent
        content={md}
        context={{
          surface: "wiki",
          projectId: "p1",
          docPath: "docs/art/ui-design-system.md",
        }}
      />,
    );

    // No block elements nested inside <p>
    expect(container.querySelectorAll("p div, p figure").length).toBe(0);

    const videos = container.querySelectorAll("video");
    expect(videos.length).toBe(2);
    expect(videos[0]?.getAttribute("controls")).not.toBeNull();
    expect(videos[0]?.getAttribute("src")).toBe(
      `/api/projects/p1/knowledge/raw?path=${encodeURIComponent("docs/art/media/demo.mp4")}`,
    );
    expect(videos[1]?.getAttribute("src")).toBe(
      `/api/projects/p1/knowledge/raw?path=${encodeURIComponent("docs/art/media/clip.webm")}`,
    );

    const audios = container.querySelectorAll("audio");
    expect(audios.length).toBe(1);
    expect(audios[0]?.getAttribute("controls")).not.toBeNull();
    expect(audios[0]?.getAttribute("src")).toBe(
      `/api/projects/p1/knowledge/raw?path=${encodeURIComponent("docs/art/media/bgm.wav")}`,
    );

    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toBe(
      `/api/projects/p1/knowledge/raw?path=${encodeURIComponent("docs/art/ui-reference/01-chat-clean-light.png")}`,
    );

    // Simulate video playback failure -> readable degradation with retry
    fireEvent.error(videos[0]!);
    const videoFallback = await screen.findByTestId("markdown-video-fallback");
    expect(videoFallback).toHaveTextContent("demo.mp4");
    await user.click(within(videoFallback).getByRole("button", { name: /重试加载/ }));
    expect(container.querySelectorAll("video").length).toBe(2);

    // Simulate audio failure -> readable fallback
    fireEvent.error(container.querySelector("audio")!);
    expect(await screen.findByTestId("markdown-audio-fallback")).toBeInTheDocument();

    // Verify consistent playback behavior on chat surface too
    rerender(
      <MarkdownContent
        content={"![视频](docs/design/media/demo.mp4)"}
        context={{ surface: "chat", projectId: "p1" }}
      />,
    );
    const chatVideo = container.querySelector("video");
    expect(chatVideo?.getAttribute("src")).toBe(
      `/api/projects/p1/knowledge/raw?path=${encodeURIComponent("docs/design/media/demo.mp4")}`,
    );
  });
});

describe("5. Callouts, Details, Math, Footnotes, Attachments & XSS Safety", () => {
  it("renders GitHub alerts, collapsible details, inline/block math (without mangling currency), safe links, and footnotes", () => {
    const onOpenDoc = vi.fn();
    const md = [
      "> [!WARNING]",
      "> 注意检查并发锁边界。",
      "",
      "```details 查看诊断日志",
      "line 1",
      "line 2",
      "```",
      "",
      "价格是 $100 或 $50.00，但公式是 $\\kappa = 0.88$。",
      "",
      "$$\\frac{a^2 + b^2}{c}$$",
      "",
      "[架构规范](./arch.md) · [设计包](./bundle.zip) · [XSS](javascript:alert(1))",
      "",
      "引用脚注[^1]。",
      "",
      "[^1]: 脚注说明内容",
      "",
      "<script>window.__xss=1</script><img src=x onerror=alert(1)>",
    ].join("\n");

    const { container } = render(
      <MarkdownContent
        content={md}
        context={{
          surface: "wiki",
          projectId: "p1",
          docPath: "docs/design/spec.md",
          onOpenKnowledgeDoc: onOpenDoc,
        }}
      />,
    );

    expect(screen.getByTestId("markdown-callout")).toHaveAttribute(
      "data-callout-type",
      "warning",
    );
    expect(container.querySelector("details summary")).toHaveTextContent(
      "查看诊断日志",
    );
    expect(screen.getByTestId("markdown-math-inline")).toBeInTheDocument();
    expect(screen.getByTestId("markdown-math-block")).toBeInTheDocument();
    expect(container.textContent).toContain("$100");
    expect(container.textContent).toContain("$50.00");

    // Attachment card for .zip
    expect(screen.getByTestId("markdown-attachment-card")).toHaveTextContent(
      "bundle.zip",
    );

    // Internal Wiki .md link triggers callback
    const wikiBtn = screen.getByRole("button", { name: /架构规范/ });
    fireEvent.click(wikiBtn);
    expect(onOpenDoc).toHaveBeenCalledWith("docs/design/arch.md");

    // Footnote anchor stays in-page without target="_blank"
    const fnLink = container.querySelector('a[href^="#user-content-fn"]');
    expect(fnLink).not.toBeNull();
    expect(fnLink?.getAttribute("target")).toBeNull();

    // XSS prevention (raw HTML tags are entity-escaped, zero executable nodes/attributes)
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[onerror]")).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it("preserves safe data: media embeds with readable fallback while blocking unsafe data: SVG/HTML/href links", async () => {
    const md = [
      "![损坏视频](data:video/mp4;base64,AAAA)",
      "",
      "![损坏音频](data:audio/wav;base64,AAAA)",
      "",
      "![内联图](data:image/png;base64,iVBORw0KGgo=)",
      "",
      "![恶意SVG](data:image/svg+xml;base64,PHN2Zz4=)",
      "",
      "![恶意HTML](data:text/html;base64,PHNjcmlwdD4=)",
      "",
      "[数据链接](data:image/png;base64,iVBORw0KGgo=)",
    ].join("\n");

    const { container } = render(<MarkdownContent content={md} />);

    const video = container.querySelector("video");
    const audio = container.querySelector("audio");
    const imgs = Array.from(container.querySelectorAll("img"));

    expect(video?.getAttribute("src")).toBe("data:video/mp4;base64,AAAA");
    expect(audio?.getAttribute("src")).toBe("data:audio/wav;base64,AAAA");
    expect(imgs).toHaveLength(1);
    expect(imgs[0]?.getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");

    expect(container.querySelector('img[src^="data:image/svg"]')).toBeNull();
    expect(container.querySelector('img[src^="data:text/html"]')).toBeNull();
    expect(container.querySelector('a[href^="data:"]:not([download])')).toBeNull();
    expect(screen.getByText("数据链接").tagName.toLowerCase()).toBe("span");

    fireEvent.error(video!);
    fireEvent.error(audio!);

    const videoFallback = await screen.findByTestId("markdown-video-fallback");
    const audioFallback = await screen.findByTestId("markdown-audio-fallback");
    expect(videoFallback).toHaveTextContent("inline-media.mp4");
    expect(audioFallback).toHaveTextContent("inline-media.wav");
  });
});

describe("6. Wiki View & Settings Center Integration", () => {
  beforeEach(() => {
    window.localStorage.clear();
    defaultMarkdownPluginRegistry.resetEnabledState();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    defaultMarkdownPluginRegistry.resetEnabledState();
  });

  it("previews video & audio assets directly in ProjectKnowledgeBaseView and renders Wiki Markdown with relative media", async () => {
    const items: ProjectKnowledgeItem[] = [
      {
        path: "docs/design/showcase.md",
        name: "showcase.md",
        title: "媒体展示文档",
        category: "design",
        kind: "markdown",
        docStatus: "canonical",
        sourceGroup: "docs",
        sizeBytes: 1024,
        updatedAt: 1_700_000_900_000,
        excerpt: "架构图与视频",
      },
      {
        path: "docs/design/media/demo.mp4",
        name: "demo.mp4",
        title: "demo.mp4",
        category: "design",
        kind: "video",
        docStatus: "canonical",
        sourceGroup: "docs",
        rawUrl: "/api/projects/p1/knowledge/raw?path=docs%2Fdesign%2Fmedia%2Fdemo.mp4",
        sizeBytes: 20480,
        updatedAt: 1_700_000_800_000,
        excerpt: "docs/design/media/demo.mp4",
      },
      {
        path: "docs/design/media/bgm.wav",
        name: "bgm.wav",
        title: "bgm.wav",
        category: "design",
        kind: "audio",
        docStatus: "canonical",
        sourceGroup: "docs",
        rawUrl: "/api/projects/p1/knowledge/raw?path=docs%2Fdesign%2Fmedia%2Fbgm.wav",
        sizeBytes: 4096,
        updatedAt: 1_700_000_700_000,
        excerpt: "docs/design/media/bgm.wav",
      },
    ];

    vi.spyOn(api, "getProjectStandardization").mockResolvedValue({
      audit: {
        workspaceRoot: "/tmp/proj",
        exists: true,
        isDirectory: true,
        isGitRepo: false,
        detectedEngine: "web",
        hasManifest: false,
        complianceScore: 100,
        grade: "standard",
        summary: "项目结构规范",
        checks: [],
        protectedZones: [],
        legacyDocDirs: [],
        discoveredSkillsCount: 0,
        docStats: {
          total: 3,
          coreWikiCount: 3,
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
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue({
      workspaceRoot: "/tmp/proj",
      counts: { all: 3, design: 3, tech: 0, art: 0, qa: 0, general: 0 },
      lifecycleCounts: { canonical: 3, draft: 0, superseded: 0, archived: 0 },
      sourceCounts: { ledger: 0, docs: 3, superpowers: 0, root: 0 },
      kindCounts: { markdown: 1, json: 0, text: 0, image: 0, video: 1, audio: 1 },
      items,
    });
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: items[0]!,
      content: "# 媒体展示文档\n\n![视频](./media/demo.mp4)",
    });

    const user = userEvent.setup();
    render(
      <StudioHarness>
        <div className="flex">
          <DocsCol2Panel projectId="p1" project={null} onCollapse={() => {}} />
          <ProjectKnowledgeBaseView projectId="p1" projectName="Showcase" />
        </div>
      </StudioHarness>,
    );

    const view = await screen.findByTestId("project-knowledge-base-view");
    await waitFor(() => {
      const video = view.querySelector("video");
      expect(video).not.toBeNull();
      expect(video?.getAttribute("src")).toBe(
        `/api/projects/p1/knowledge/raw?path=${encodeURIComponent("docs/design/media/demo.mp4")}`,
      );
    });

    // Expand default-collapsed design bucket, then click direct audio item in unified Col 2 Docs panel
    const designToggle = await screen.findByTestId("col2-docs-group-design-toggle");
    if (designToggle.getAttribute("aria-expanded") !== "true") {
      await user.click(designToggle);
    }
    await user.click(await screen.findByText("bgm.wav"));
    await waitFor(() => {
      const audio = view.querySelector("audio");
      expect(audio).not.toBeNull();
      expect(audio?.getAttribute("src")).toBe(
        "/api/projects/p1/knowledge/raw?path=docs%2Fdesign%2Fmedia%2Fbgm.wav",
      );
    });
  });

  it("renders Markdown plugin toggles in StudioSettingsView general section and persists enable state", async () => {
    vi.spyOn(api, "getRuntimeProviders").mockResolvedValue({
      driverName: "acp",
      providers: [],
    });
    vi.spyOn(api, "getClientConnectInfo").mockResolvedValue({
      port: 3900,
      localUrl: "http://127.0.0.1:3900",
      lanUrls: [],
      recommendedMobileUrl: "http://127.0.0.1:3900",
    });
    vi.spyOn(api, "getRelayConfig").mockResolvedValue({
      config: {
        enabled: false,
        relayUrl: "",
        nodeId: "node-local",
        nodeName: "local",
        hasRelaySecret: false,
        allowInsecureLan: false,
        endpointUrl: null,
        updatedAt: 1_765_000_000_000,
        status: {
          state: "disabled",
          connectedAt: null,
          lastError: null,
          reconnectAttempts: 0,
          latencyMs: null,
          activeHttpRequests: 0,
          activeWsConnections: 0,
        },
      },
    });

    const patchSpy = vi
      .spyOn(api, "updateStudioPlugin")
      .mockImplementation(async (pluginId, body) => ({
        plugin: {
          manifest: {
            id: pluginId,
            name: "架构图与流程图",
            description: "渲染 Mermaid 与架构图",
            version: "1.0.0",
            author: "GameStudio",
            icon: "network",
            kind: "markdown_renderer",
            source: "builtin",
            engineTypes: [],
            capabilities: ["markdown_renderer"],
            tags: ["Mermaid"],
            priority: 180,
            defaultInstalled: true,
            defaultEnabled: true,
            removable: false,
            previewSubdirs: [],
            settingsSchema: [],
          },
          installed: true,
          enabled: Boolean(body.enabled),
          status: body.enabled ? "active" : "disabled",
          config: {},
          installedAt: 1_765_000_000_000,
          updatedAt: 1_765_000_000_000,
        },
      }));
    const user = userEvent.setup();
    render(
      <MockStudioContext.Provider
        value={createBaseStudioValue({ settingsSection: "plugins" })}
      >
        <StudioSettingsView />
      </MockStudioContext.Provider>,
    );

    const card = await screen.findByTestId("settings-plugin-store-card");
    expect(screen.queryByTestId("settings-markdown-plugins-card")).toBeNull();
    const diagramToggle = within(card).getByTestId(
      "plugin-store-toggle-gs.diagram",
    );
    expect(diagramToggle).toBeChecked();
    await user.click(diagramToggle);
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith("gs.diagram", { enabled: false });
      expect(defaultMarkdownPluginRegistry.isEnabled("gs.diagram")).toBe(false);
    });
  });

  it("safely preprocesses standard HTML <details>, <video>, and <audio> tags without rehype-raw and blocks unsafe attributes", () => {
    const md = [
      '<details><summary>展开详情<script>alert(1)</script></summary>安全折叠正文</details>',
      "",
      '<video src="./media/demo.mp4" poster="./media/cover.png"></video>',
      "",
      '<audio src="./media/bgm.wav"></audio>',
      "",
      '<video src="javascript:alert(1)" onerror="alert(1)"></video>',
    ].join("\n");

    const { container } = render(
      <MarkdownContent
        content={md}
        context={{ surface: "wiki", projectId: "p1", docPath: "docs/design/guide.md" }}
      />,
    );

    expect(container.querySelector("script")).toBeNull();
    const details = container.querySelector('[data-testid="markdown-details"]');
    expect(details).not.toBeNull();
    expect(details?.textContent).toContain("展开详情");
    expect(details?.textContent).toContain("安全折叠正文");

    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    expect(video?.getAttribute("src")).toContain("docs%2Fdesign%2Fmedia%2Fdemo.mp4");
    expect(video?.getAttribute("poster")).toContain("docs%2Fdesign%2Fmedia%2Fcover.png");

    const audio = container.querySelector("audio");
    expect(audio).not.toBeNull();
    expect(audio?.getAttribute("src")).toContain("docs%2Fdesign%2Fmedia%2Fbgm.wav");

    expect(container.querySelector('[data-testid="markdown-video-fallback"]')).not.toBeNull();
    expect(container.innerHTML).not.toContain("javascript:alert");
    expect(container.innerHTML).not.toContain("onerror=");
  });

  it("generates deterministic Unicode heading anchor ids and parses lang:filepath fence titles", () => {
    const md = [
      "# 章节标题",
      "",
      "## 章节标题",
      "",
      "[跳转本页](#章节标题)",
      "",
      "```csharp:Assets/Scripts/PlayerMotor.cs",
      "public sealed class PlayerMotor {}",
      "```",
    ].join("\n");

    const { container } = render(<MarkdownContent content={md} />);
    const h1 = container.querySelector("h1");
    const h2 = container.querySelector("h2");
    expect(h1?.getAttribute("id")).toBe("章节标题");
    expect(h2?.getAttribute("id")).toBe("章节标题-1");

    const codeCard = container.querySelector('[data-testid="markdown-code-block"]');
    expect(codeCard?.getAttribute("data-language")).toBe("csharp");
    expect(codeCard?.textContent).toContain("Assets/Scripts/PlayerMotor.cs");
    expect(codeCard?.querySelector(".gs-terminal-header")?.textContent).toContain("C#");
    expect(codeCard?.querySelector(".gs-terminal-header")?.textContent).not.toContain("CSHARP");
  });

  it("maps standalone PASS table cells to 通过 and preserves data-align attributes", () => {
    const md = [
      "| 模块 | 预算 (ms) | 当前实测 (ms) | 达标 |",
      "| :--- | ---: | ---: | :--- |",
      "| 敌兵 AI | 2.4 | 1.9 | PASS |",
    ].join("\n");

    const { container } = render(<MarkdownContent content={md} />);
    const tds = Array.from(container.querySelectorAll("td"));
    expect(tds[2]?.getAttribute("data-align")).toBe("right");
    expect(tds[3]?.getAttribute("data-align")).toBe("left");
    expect(tds[3]?.textContent?.trim()).toBe("通过");
  });

  it("validates plugin metadata via @gamestudio/protocol Zod schema on register and preserves DOM node identity on inline context re-renders", () => {
    const customRegistry = createMarkdownPluginRegistry();
    expect(() =>
      customRegistry.register({
        id: "Invalid Plugin ID!",
        name: "",
        description: "bad",
        category: "custom" as never,
      }),
    ).toThrow();

    const md = "稳定段落文本\n\n![演示](docs/art/demo.mp4)";
    const { container, rerender } = render(
      <MarkdownContent
        content={md}
        context={{
          surface: "chat",
          projectId: "p1",
          onOpenKnowledgeDoc: () => {},
        }}
      />,
    );

    const pBefore = container.querySelector("p");
    const videoBefore = container.querySelector("video");
    expect(pBefore).not.toBeNull();
    expect(videoBefore).not.toBeNull();

    rerender(
      <MarkdownContent
        content={md}
        context={{
          surface: "chat",
          projectId: "p1",
          onOpenKnowledgeDoc: () => {},
        }}
      />,
    );

    expect(container.querySelector("p")).toBe(pBefore);
    expect(container.querySelector("video")).toBe(videoBefore);
  });
});
