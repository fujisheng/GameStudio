import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkerStreamEntry } from "@gamestudio/protocol";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import {
  DEFAULT_STUDIO_THEME_ID,
  STUDIO_THEMES,
} from "../src/lib/themes";
import {
  DEFAULT_STUDIO_THEME,
  readInitialStudioPalette,
  readInitialStudioTheme,
  resolveStudioTheme,
  STUDIO_THEME_VERSION,
  STUDIO_THEME_VERSION_KEY,
} from "../src/lib/theme-tokens";

const WEB_ROOT = path.resolve(__dirname, "..");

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
      if (depth === 0) {
        return css.slice(openIdx + 1, i);
      }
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

function makeMemoryStorage(initial: Record<string, string> = {}): Pick<Storage, "getItem"> {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
  };
}

function makeWorkerEntries(): WorkerStreamEntry[] {
  const now = 1_765_500_000_000;
  return [
    {
      id: "wse-origin-1",
      ticketId: "tkt-789cf6dd",
      assignmentId: "asg-1",
      seq: 1,
      role: "user",
      kind: "user_prompt",
      subject: "origin",
      body: "对齐制作人参考图配色与子 Worker 会话详情展示方式。",
      deliveryStatus: "delivered",
      streaming: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "wse-think-1",
      ticketId: "tkt-789cf6dd",
      assignmentId: "asg-1",
      seq: 2,
      role: "assistant",
      kind: "thinking",
      subject: "thought",
      body: "先核对 index.css 与 palettes.ts 中的基准色值。",
      streaming: false,
      createdAt: now + 1000,
      updatedAt: now + 1500,
    },
    {
      id: "wse-tool-1",
      ticketId: "tkt-789cf6dd",
      assignmentId: "asg-1",
      seq: 3,
      role: "assistant",
      kind: "tool_call",
      subject: "tool_call_update",
      body: "[tool_call_update:completed] read_file apps/web/src/index.css",
      toolCallId: "tc-1",
      toolTitle: "read_file",
      toolKind: "read",
      toolStatus: "completed",
      toolInputSummary: "apps/web/src/index.css",
      toolDurationMs: 320,
      toolOutputPreview: "Read 120 lines",
      streaming: false,
      createdAt: now + 2000,
      updatedAt: now + 2320,
    },
    {
      id: "wse-tool-2",
      ticketId: "tkt-789cf6dd",
      assignmentId: "asg-1",
      seq: 4,
      role: "assistant",
      kind: "tool_call",
      subject: "tool_call_update",
      body: "[tool_call_update:completed] edit_file apps/web/src/lib/palettes.ts",
      toolCallId: "tc-2",
      toolTitle: "edit_file",
      toolKind: "edit",
      toolStatus: "completed",
      toolInputSummary: "apps/web/src/lib/palettes.ts",
      toolDurationMs: 480,
      streaming: false,
      createdAt: now + 2500,
      updatedAt: now + 2980,
    },
    {
      id: "wse-msg-1",
      ticketId: "tkt-789cf6dd",
      assignmentId: "asg-1",
      seq: 5,
      role: "assistant",
      kind: "assistant_message",
      subject: "message",
      body: "已完成 `apps/web/src/index.css` 与 `apps/web/src/lib/palettes.ts` 的基准石墨深炭色板对齐。",
      streaming: false,
      createdAt: now + 3500,
      updatedAt: now + 3600,
    },
  ];
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("1. Reference Graphite Palette, Default Dark Theme & One-Time Storage Migration", () => {
  it("defaults studio theme to dark and migrates legacy unversioned preferences cleanly", () => {
    expect(DEFAULT_STUDIO_THEME).toBe("dark");
    expect(STUDIO_THEME_VERSION_KEY).toBe("gamestudio_theme_version");
    expect(STUDIO_THEME_VERSION).toBe("4");

    expect(resolveStudioTheme(null)).toBe("dark");
    expect(resolveStudioTheme(undefined)).toBe("dark");
    expect(resolveStudioTheme("invalid")).toBe("dark");
    expect(resolveStudioTheme("dark")).toBe("dark");
    expect(resolveStudioTheme("light")).toBe("light");

    // Empty storage defaults to dark / studio-quiet-dark
    const emptyStorage = makeMemoryStorage();
    expect(readInitialStudioTheme(emptyStorage)).toBe("dark");
    expect(readInitialStudioPalette(emptyStorage)).toBe(DEFAULT_STUDIO_THEME_ID);

    // Legacy unversioned light + warm migrates once to dark / studio-quiet-dark
    const legacyStorage = makeMemoryStorage({
      gamestudio_theme: "light",
      gamestudio_palette: "warm",
    });
    expect(readInitialStudioTheme(legacyStorage)).toBe("dark");
    expect(readInitialStudioPalette(legacyStorage)).toBe("studio-quiet-dark");

    // v2 versioned choice migrates cleanly to nearest v3 theme
    const v2Storage = makeMemoryStorage({
      gamestudio_theme_version: "2",
      gamestudio_theme: "light",
      gamestudio_palette: "warm",
    });
    expect(readInitialStudioTheme(v2Storage)).toBe("light");
    expect(readInitialStudioPalette(v2Storage)).toBe("rose-pine-dawn");

    // v4 versioned user choice is preserved faithfully
    const v4Storage = makeMemoryStorage({
      gamestudio_theme_version: "4",
      gamestudio_studio_theme_id: "tokyo-night",
    });
    expect(readInitialStudioTheme(v4Storage)).toBe("dark");
    expect(readInitialStudioPalette(v4Storage)).toBe("tokyo-night");
  });

  it("matches Studio Quiet default color tokens in index.css and themes.ts", () => {
    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    const darkVars = extractCssVars(extractCssBlock(indexCss, 'html[data-theme="dark"]'));
    const lightVars = extractCssVars(extractCssBlock(indexCss, 'html[data-theme="light"]'));

    expect(darkVars["--gs-bg"]).toBe("#08080a");
    expect(darkVars["--gs-rail"]).toBe("#08080a");
    expect(darkVars["--gs-sidebar"]).toBe("#0c0c0e");
    expect(darkVars["--gs-topbar-bg"]).toBe("var(--gs-bg)");
    expect(darkVars["--gs-surface"]).toBe("#0f0f11");
    expect(darkVars["--gs-card"]).toBe("#17171a");
    expect(darkVars["--gs-surface-subtle"]).toBe("#17171a");
    expect(darkVars["--gs-surface-hover"]).toBe("#2a2a2d");
    expect(darkVars["--gs-surface-elevated"]).toBe("#212124");
    expect(darkVars["--gs-composer"]).toBe("#17171a");
    expect(darkVars["--gs-input"]).toBe("#17171a");
    expect(darkVars["--gs-text"]).toBe("#ececef");
    expect(darkVars["--gs-text-secondary"]).toBe("#c4c4cc");
    expect(darkVars["--gs-text-muted"]).toBe("#9f9fa9");
    expect(darkVars["--gs-accent"]).toBe("#e4e4e7");
    expect(darkVars["--gs-accent-text"]).toBe("#4390ee");
    expect(darkVars["--gs-accent-fg"]).toBe("#18181b");
    expect(darkVars["--gs-code-text"]).toBe("#4390ee");
    expect(darkVars["--gs-terminal-bg"]).toBe("#08080a");
    expect(darkVars["--gs-terminal-header"]).toBe("#0c0c0e");

    expect(lightVars["--gs-bg"]).toBe("#efeff0");
    expect(lightVars["--gs-rail"]).toBe("#efeff0");
    expect(lightVars["--gs-sidebar"]).toBe("#f8f8f8");
    expect(lightVars["--gs-topbar-bg"]).toBe("var(--gs-bg)");
    expect(lightVars["--gs-surface"]).toBe("#fcfcfc");
    expect(lightVars["--gs-accent"]).toBe("#18181b");
    expect(lightVars["--gs-code-text"]).toBe("#0070e3");

    const defaultTheme = STUDIO_THEMES[0]!;
    expect(defaultTheme.id).toBe("studio-quiet-dark");
    expect(defaultTheme.swatches).toEqual({
      bg: "#08080a",
      sidebar: "#0c0c0e",
      surface: "#0f0f11",
      accent: "#e4e4e7",
    });

    const desktopDockBlock = extractCssBlock(indexCss, ".gs-desktop-dock");
    expect(desktopDockBlock).toContain("background-color: var(--gs-surface)");
    expect(indexCss).toContain(".gs-worker-disclosure");
  });
});

describe("2. Worker Session Detail Stream Presentation Alignment", () => {
  it("renders inline quiet disclosures with trailing chevron, unboxed assistant prose without repetitive speaker headers, steel-blue tool targets, and circular scroll-to-bottom control", async () => {
    const user = userEvent.setup();
    const initialEntries = makeWorkerEntries();

    const { rerender } = render(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        variant="canvas"
        hideHeaderContext
        taskTitle="全站配色替换"
        roleLabel="UI Palette & Theme Consistency Engineer"
        jobStatus="running"
        runtimeMetaLabel="opencode2 · Gemini 4 Neon"
        elapsedLabel="12s"
        entries={initialEntries}
        rawLogs={[]}
        loading={false}
        showRawLogs={false}
        onToggleRawLogs={vi.fn()}
        onRefresh={vi.fn()}
        liveActivity={{
          phase: "thinking",
          currentToolTitle: null,
          lastEventAt: 1_765_500_004_000,
          phaseStartedAt: 1_765_500_003_800,
          toolCallCount: 2,
          consecutiveFailureStreak: 0,
        }}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        interruptMode={true}
        onInterruptModeChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    // 1. Top canvas meta strip is removed; quiet session metadata sits in slim top status strip
    expect(screen.queryByTestId("worker-canvas-meta-strip")).toBeNull();
    const statusStrip = screen.getByTestId("worker-session-status-strip");
    expect(statusStrip).toHaveTextContent("opencode2 · Gemini 4 Neon");
    expect(statusStrip).toHaveTextContent("已用 12s");

    // 2. Origin prompt & collapsed process_run use quiet inline .gs-worker-disclosure without far-right "展开" text or decorative layers icon
    const originPrompt = screen.getByTestId("worker-origin-prompt");
    expect(originPrompt.className).not.toContain("border-b");
    const originToggle = within(originPrompt).getByRole("button");
    expect(originToggle.className).toContain("gs-worker-disclosure");
    expect(originToggle).not.toHaveTextContent("展开");

    const processRun = screen.getByTestId("worker-process-run-pr-wse-think-1");
    const processToggle = within(processRun).getByTestId(
      "worker-process-toggle-pr-wse-think-1",
    );
    expect(processToggle.className).toContain("gs-worker-disclosure");
    expect(processToggle.className).toContain("inline-flex");
    expect(processToggle).not.toHaveTextContent("展开");
    expect(processToggle.querySelector('svg[data-studio-icon="layers"]')).toBeNull();
    expect(processToggle.querySelector('svg[data-studio-icon="chevron-right"]')).toBeTruthy();

    // 3. Expand process run -> tool targets use --gs-code-text steel-blue accent
    await user.click(processToggle);
    const toolRow = within(processRun).getByTestId("worker-tool-call-tc-1");
    const targetSpan = within(toolRow).getByText("apps/web/src/index.css");
    expect(targetSpan.className).toContain("text-[var(--gs-code-text)]");

    // 4. Non-streaming assistant message renders unboxed prose without avatar or repetitive speaker header
    const assistantMsg = screen.getByTestId("worker-assistant-msg-wse-msg-1");
    expect(assistantMsg.querySelector("[data-chat-stream-avatar='true']")).toBeNull();
    expect(assistantMsg).not.toHaveTextContent("执行代理");
    expect(assistantMsg).not.toHaveTextContent("UI Palette & Theme Consistency Engineer Worker");
    expect(assistantMsg).toHaveTextContent("基准石墨深炭色板对齐");

    // 5. Scroll away from bottom and append a streaming assistant message -> shows circular scroll button & live streaming badge
    const stream = screen.getByTestId("worker-chat-stream");
    Object.defineProperty(stream, "scrollHeight", { value: 1200, configurable: true });
    Object.defineProperty(stream, "clientHeight", { value: 400, configurable: true });
    Object.defineProperty(stream, "scrollTop", { value: 100, writable: true, configurable: true });
    fireEvent.scroll(stream);

    const streamingEntry: WorkerStreamEntry = {
      id: "wse-msg-streaming",
      ticketId: "tkt-789cf6dd",
      assignmentId: "asg-1",
      seq: 6,
      role: "assistant",
      kind: "assistant_message",
      subject: "message",
      body: "正在持续输出流式校验结果…",
      streaming: true,
      createdAt: 1_765_500_005_000,
      updatedAt: 1_765_500_005_100,
    };

    rerender(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        variant="canvas"
        hideHeaderContext
        taskTitle="全站配色替换"
        roleLabel="UI Palette & Theme Consistency Engineer"
        jobStatus="running"
        runtimeMetaLabel="opencode2 · Gemini 4 Neon"
        elapsedLabel="14s"
        entries={[...initialEntries, streamingEntry]}
        rawLogs={[]}
        loading={false}
        showRawLogs={false}
        onToggleRawLogs={vi.fn()}
        onRefresh={vi.fn()}
        liveActivity={{
          phase: "responding",
          currentToolTitle: null,
          lastEventAt: 1_765_500_005_100,
          phaseStartedAt: 1_765_500_005_000,
          toolCallCount: 2,
          consecutiveFailureStreak: 0,
        }}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        interruptMode={true}
        onInterruptModeChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const streamingMsg = screen.getByTestId("worker-assistant-msg-wse-msg-streaming");
    expect(streamingMsg).toHaveTextContent("实时输出中");

    const scrollBtn = screen.getByTestId("worker-scroll-to-bottom");
    expect(scrollBtn).toHaveAttribute("aria-label", "有新消息，回到底部");
    expect(scrollBtn.querySelector('[data-chat-scroll-new-dot="true"]')).toBeTruthy();
    expect(scrollBtn.className).toContain("rounded-full");
    expect(scrollBtn.textContent?.trim() ?? "").toBe("");
  });

  it("keeps Worker 实时输出 header in drawer variant while unifying inline disclosures and borderless prose", () => {
    render(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        variant="drawer"
        hideHeaderContext
        taskTitle="全站配色替换"
        roleLabel="UI"
        jobStatus="completed"
        entries={makeWorkerEntries()}
        rawLogs={[]}
        loading={false}
        showRawLogs={false}
        onToggleRawLogs={vi.fn()}
        onRefresh={vi.fn()}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason="会话已结束"
        showComposer={false}
        draftText=""
        onDraftChange={vi.fn()}
        interruptMode={true}
        onInterruptModeChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const panel = screen.getByTestId("worker-live-chat-panel");
    expect(panel).toHaveTextContent("Worker 实时输出");
    expect(
      within(panel).getByTestId("worker-process-toggle-pr-wse-think-1").className,
    ).toContain("gs-worker-disclosure");
    expect(within(panel).getByTestId("worker-assistant-msg-wse-msg-1")).not.toHaveTextContent(
      "UI Worker",
    );
  });

  it("hides redundant initial Worker #1 session_started rule when status strip is present while keeping hot-resume and retry events", () => {
    const now = 1_765_500_000_000;
    const lifecycleEntries: WorkerStreamEntry[] = [
      {
        id: "wse-start-1",
        ticketId: "tkt-lifecycle",
        assignmentId: "asg-1",
        seq: 1,
        role: "system",
        kind: "system_event",
        subject: "session_started",
        body: "Worker #1 (antigravity · gemini-pro) 已启动会话",
        streaming: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "wse-start-2",
        ticketId: "tkt-lifecycle",
        assignmentId: "asg-2",
        seq: 2,
        role: "system",
        kind: "system_event",
        subject: "session_started",
        body: "Worker #2 (antigravity · gemini-pro) 已启动会话",
        streaming: false,
        createdAt: now + 1000,
        updatedAt: now + 1000,
      },
      {
        id: "wse-resume-1",
        ticketId: "tkt-lifecycle",
        assignmentId: "asg-1",
        seq: 3,
        role: "system",
        kind: "system_event",
        subject: "session_started",
        body: "Worker #1 (antigravity · gemini-pro) 已热恢复原会话",
        streaming: false,
        createdAt: now + 2000,
        updatedAt: now + 2000,
      },
    ];
    render(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        ticketId="tkt-lifecycle"
        variant="canvas"
        hideHeaderContext
        taskTitle="精简启动横杠"
        roleLabel="开发"
        jobStatus="done"
        runtimeMetaLabel="antigravity · gemini-pro"
        entries={lifecycleEntries}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason="已完成"
        showComposer={false}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );
    const stream = screen.getByTestId("worker-chat-stream");
    expect(stream).not.toHaveTextContent("Worker #1 (antigravity · gemini-pro) 已启动会话");
    expect(stream).toHaveTextContent("Worker #2 (antigravity · gemini-pro) 已启动会话");
    expect(stream).toHaveTextContent("已热恢复原会话");
  });
});
