import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Skill, User } from "@gamestudio/protocol";
import { ComposerModeSwitch } from "../src/components/composer/ComposerModeSwitch";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { StudioGlobalDispatcherChatView } from "../src/components/StudioGlobalDispatcherChatView";
import type {
  DispatchMessage,
  ProjectDispatchState,
  ProjectDispatchThread,
  StudioGlobalDispatchState,
  StudioGlobalThread,
} from "../src/lib/api";
import {
  COMPOSER_TEXTAREA_MAX_HEIGHT_PX,
  COMPOSER_TEXTAREA_MIN_HEIGHT_PX,
  composeMessageTextWithLinks,
  computeComposerTextareaLayout,
  normalizeComposerLinkInput,
  resolveComposerMaxHeightPx,
} from "../src/lib/composer-controls";
import { StudioProvider } from "../src/lib/store";

class MockWebSocket {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    queueMicrotask(() => this.onopen?.(new Event("open")));
  }

  send(): void {}
  close(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close"));
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeUser(): User {
  const now = 1_765_000_000_000;
  return {
    id: "user-producer",
    username: "producer",
    displayName: "制作人",
    role: "producer",
    isActive: true,
    mustChangePassword: false,
    allProjects: true,
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "review_approve",
      "capability_manage",
      "project_manage",
      "governance_manage",
      "user_manage",
    ],
    projectAccess: [],
    createdAt: now,
  };
}

function makeProject(): Project {
  const now = 1_765_000_000_000;
  return {
    id: "proj-composer",
    slug: "composer-demo",
    name: "ComposerDemo",
    description: "极简输入框验收项目",
    engineType: "web",
    priority: 90,
    status: "active",
    defaultWorkspaceMode: "shared_locked",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: now,
    updatedAt: now,
  };
}

function setupHarness() {
  const now = 1_765_000_000_000;
  const user = makeUser();
  const project = makeProject();
  const projectMessages: DispatchMessage[] = [];
  const projectSentBodies: Array<{
    text: string;
    mode?: string;
    attachmentIds?: string[];
  }> = [];
  const globalSentBodies: Array<{
    text: string;
    targetProjectIds?: string[];
    attachmentIds?: string[];
  }> = [];

  const thread: ProjectDispatchThread = {
    projectId: project.id,
    orcaEnvironment: "local",
    orcaRepoId: "repo-1",
    orcaRepoPath: "/Volumes/FData/ComposerDemo",
    orcaRunId: "run-1",
    dispatcherAgent: "opencode2",
    dispatcherModel: "",
    effectiveDispatcherAgent: "opencode2",
    effectiveDispatcherModelLabel: "默认模型",
    status: "idle",
    activeGoal: "",
    latestDigest: "",
    lastError: null,
    interruptedTurn: null,
    compactionCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  const globalThread: StudioGlobalThread = {
    id: "global",
    dispatcherAgent: "opencode2",
    dispatcherModel: "",
    effectiveDispatcherAgent: "opencode2",
    effectiveDispatcherModel: null,
    effectiveDispatcherModelLabel: "默认模型",
    status: "idle",
    activeGoal: "",
    latestDigest: "",
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };

  const sampleSkill: Skill = {
    id: "sk-proto",
    slug: "gs-web-rapid-prototype",
    scope: "studio",
    projectId: null,
    name: "Web 极速原型",
    description: "生成可玩 Web 原型",
    version: 1,
    contentMd: "# proto",
    bundlePath: null,
    contentHash: "h1",
    requiredTools: [],
    requiredLocks: [],
    category: "engineering",
    preferredAgentId: null,
    status: "active",
    cuiSpec: {
      slashCommand: "/proto-web",
      aliases: [],
      approvalCards: [],
    },
    createdAt: now,
    updatedAt: now,
  };

  const dispatchState = (): ProjectDispatchState => ({
    thread,
    messages: [...projectMessages],
    jobs: [],
    skills: [sampleSkill],
    userMessageOutline: [],
    messagePagination: {
      totalCount: projectMessages.length,
      hasMoreOlder: false,
      hasMoreNewer: false,
      oldestCursor: null,
      newestCursor: null,
    },
  });

  const globalState = (): StudioGlobalDispatchState => ({
    thread: globalThread,
    messages: [],
    messagePagination: {
      totalCount: 0,
      hasMoreOlder: false,
      hasMoreNewer: false,
      oldestCursor: null,
      newestCursor: null,
    },
    userMessageOutline: [],
    activeTickets: [],
  });

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://127.0.0.1:3900");
    const method = (init?.method ?? "GET").toUpperCase();
    const pathname = url.pathname;

    if (pathname === "/api/auth/me") {
      return jsonResponse({ authenticated: true, user, producerMemberId: "mem-1" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [project] });
    }
    if (pathname === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "opencode2",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          sendShortcut: "enter",
        },
      });
    }
    if (pathname === "/api/runtime/status") {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "acp-local",
          appVersion: "1.0.0",
          hosts: [],
          agents: [{ id: "opencode2", name: "OpenCode", default: true }],
          providers: [],
          error: null,
        },
      });
    }
    if (pathname === "/api/runtime/usage") {
      return jsonResponse({
        usage: { overallLevel: "comfortable", providers: [], updatedAt: now },
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [],
        threads: [thread],
        activeJobsCount: 0,
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
      });
    }
    if (pathname === "/api/skills") {
      return jsonResponse({ skills: [sampleSkill] });
    }
    if (pathname === "/api/dispatch/global/messages" && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        text?: string;
        targetProjectIds?: string[];
        attachmentIds?: string[];
      };
      globalSentBodies.push({
        text: body.text ?? "",
        targetProjectIds: body.targetProjectIds,
        attachmentIds: body.attachmentIds,
      });
      return jsonResponse(
        {
          thread: globalThread,
          userMessage: {
            id: `gm-${globalSentBodies.length}`,
            role: "user",
            kind: "text",
            contentMd: body.text ?? "",
            targetProjectIds: body.targetProjectIds ?? [],
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: Date.now(),
            resolvedAt: null,
          },
        },
        202,
      );
    }
    if (pathname === "/api/dispatch/global") {
      return jsonResponse(globalState());
    }
    if (pathname === `/api/projects/${project.id}/dispatch/messages` && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        text?: string;
        mode?: string;
        attachmentIds?: string[];
      };
      projectSentBodies.push({
        text: body.text ?? "",
        mode: body.mode,
        attachmentIds: body.attachmentIds,
      });
      const userMessage: DispatchMessage = {
        id: `msg-${projectMessages.length + 1}`,
        projectId: project.id,
        role: "user",
        kind: "text",
        contentMd: body.text ?? "",
        payload: {},
        status: "sent",
        decisionChoice: null,
        createdAt: Date.now(),
        resolvedAt: null,
      };
      projectMessages.push(userMessage);
      return jsonResponse({ userMessage, thread }, 202);
    }
    if (pathname === `/api/projects/${project.id}/dispatch`) {
      return jsonResponse(dispatchState());
    }
    return jsonResponse({
      items: [],
      discussions: [],
      workflows: [],
      roles: [],
      runners: [],
      chats: [],
      tasks: [],
      locks: [],
      templates: [],
      runs: [],
      blockers: [],
      gates: [],
    });
  });

  vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
  return { projectSentBodies, globalSentBodies };
}

describe("总控对话输入框极简改造（TDD）", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("1. 纯逻辑：输入框自适应增高、上限与链接附件规范化", () => {
    it("未达高度上限时随 scrollHeight 增高且禁用内部滚动，超限后锁定上限并开启内部滚动", () => {
      expect(COMPOSER_TEXTAREA_MIN_HEIGHT_PX).toBe(36);
      expect(COMPOSER_TEXTAREA_MAX_HEIGHT_PX).toBe(220);

      expect(
        computeComposerTextareaLayout({
          scrollHeight: 24,
          minHeight: 36,
          maxHeight: 220,
        }),
      ).toEqual({
        heightPx: 36,
        overflowY: "hidden",
        capped: false,
      });

      expect(
        computeComposerTextareaLayout({
          scrollHeight: 112,
          minHeight: 36,
          maxHeight: 220,
        }),
      ).toEqual({
        heightPx: 112,
        overflowY: "hidden",
        capped: false,
      });

      expect(
        computeComposerTextareaLayout({
          scrollHeight: 340,
          minHeight: 36,
          maxHeight: 220,
        }),
      ).toEqual({
        heightPx: 220,
        overflowY: "auto",
        capped: true,
      });
    });

    it("按视口高度安全钳制输入框最大高度", () => {
      expect(resolveComposerMaxHeightPx(860)).toBe(220);
      expect(resolveComposerMaxHeightPx(500)).toBe(160);
      expect(resolveComposerMaxHeightPx(300)).toBe(120);
    });

    it("规范化参考链接输入：支持自动补全 https://、自定义标题，拒绝非法协议或空输入", () => {
      const bare = normalizeComposerLinkInput("docs.gamestudio.dev/spec");
      expect(bare.ok).toBe(true);
      if (bare.ok) {
        expect(bare.link.url).toBe("https://docs.gamestudio.dev/spec");
        expect(bare.link.label).toBe("docs.gamestudio.dev/spec");
      }

      const titled = normalizeComposerLinkInput("https://example.com/ref?id=1", "参考关卡");
      expect(titled.ok).toBe(true);
      if (titled.ok) {
        expect(titled.link.url).toBe("https://example.com/ref?id=1");
        expect(titled.link.label).toBe("参考关卡");
      }

      expect(normalizeComposerLinkInput("   ").ok).toBe(false);
      expect(normalizeComposerLinkInput("javascript:alert(1)").ok).toBe(false);
      expect(normalizeComposerLinkInput("ftp://files.local/a").ok).toBe(false);
    });

    it("正确拼接正文与附加链接，并支持纯链接无正文发送", () => {
      const links = [
        { id: "lnk-1", url: "https://example.com/ui", label: "UI 参考" },
        { id: "lnk-2", url: "https://example.com/audio", label: "https://example.com/audio" },
      ];
      expect(composeMessageTextWithLinks("请参考下面链接", links)).toBe(
        "请参考下面链接\n\n参考链接：\n- [UI 参考](https://example.com/ui)\n- https://example.com/audio",
      );
      expect(composeMessageTextWithLinks("   ", [links[0]!])).toBe(
        "参考链接：\n- [UI 参考](https://example.com/ui)",
      );
      expect(composeMessageTextWithLinks("纯文本", [])).toBe("纯文本");
    });
  });

  describe("2. 项目总控输入区集成契约（ProjectDispatcherChatView）", () => {
    it("移除左侧独立图片按钮，将上传图片、添加链接与能力指令收进加号菜单", async () => {
      const { projectSentBodies } = setupHarness();
      const user = userEvent.setup();

      render(
        <StudioProvider>
          <ProjectDispatcherChatView />
        </StudioProvider>,
      );

      const shell = await screen.findByTestId("dispatch-composer-shell");
      expect(within(shell).queryByTestId("dispatch-image-upload-btn")).toBeNull();

      const plusBtn = within(shell).getByTestId("dispatch-attach-trigger-btn");
      await user.click(plusBtn);

      const menu = await screen.findByTestId("dispatch-attach-menu");
      const imageItem = within(menu).getByTestId("dispatch-attach-image-item");
      const linkItem = within(menu).getByTestId("dispatch-attach-link-item");
      const slashItem = within(menu).getByTestId("cui-slash-trigger-btn");
      expect(imageItem).toHaveTextContent("上传图片");
      expect(linkItem).toHaveTextContent("添加链接");
      expect(slashItem).toHaveTextContent("能力指令");

      // 点上传图片会触发隐藏 file input 点击
      const hiddenFileInput = within(shell).getByTestId("dispatch-image-input") as HTMLInputElement;
      const inputClickSpy = vi.spyOn(hiddenFileInput, "click").mockImplementation(() => {});
      await user.click(imageItem);
      expect(inputClickSpy).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("dispatch-attach-menu")).toBeNull();

      // 再次打开加号菜单 -> 添加链接 -> 生成胶囊并允许纯链接发送
      await user.click(plusBtn);
      await user.click(await screen.findByTestId("dispatch-attach-link-item"));
      const linkForm = await screen.findByTestId("dispatch-link-form");
      await user.type(within(linkForm).getByTestId("dispatch-link-url-input"), "example.com/design");
      await user.type(within(linkForm).getByTestId("dispatch-link-title-input"), "设计参考");
      await user.click(within(linkForm).getByTestId("dispatch-link-submit-btn"));

      const pendingLinks = await screen.findByTestId("dispatch-pending-links");
      expect(pendingLinks).toHaveTextContent("设计参考");

      const sendBtn = within(shell).getByTestId("dispatch-chat-send");
      await waitFor(() => expect(sendBtn).not.toBeDisabled());
      await user.click(sendBtn);

      await waitFor(() => expect(projectSentBodies).toHaveLength(1));
      expect(projectSentBodies[0]!.text).toContain("https://example.com/design");
      expect(screen.queryByTestId("dispatch-pending-links")).toBeNull();

      // 再次添加后支持点击移除
      await user.click(plusBtn);
      await user.click(await screen.findByTestId("dispatch-attach-link-item"));
      await user.type(
        await screen.findByTestId("dispatch-link-url-input"),
        "https://example.com/remove-me",
      );
      await user.click(screen.getByTestId("dispatch-link-submit-btn"));
      expect(await screen.findByTestId("dispatch-pending-links")).toBeInTheDocument();
      await user.click(screen.getByTestId("remove-pending-link"));
      expect(screen.queryByTestId("dispatch-pending-links")).toBeNull();

      // 加号菜单内能力指令可正常打开斜杠面板
      await user.click(plusBtn);
      await user.click(await screen.findByTestId("cui-slash-trigger-btn"));
      expect(await screen.findByTestId("cui-slash-palette")).toBeInTheDocument();

      // Escape 可关闭加号菜单
      await user.click(plusBtn);
      expect(await screen.findByTestId("dispatch-attach-menu")).toBeInTheDocument();
      await user.keyboard("{Escape}");
      expect(screen.queryByTestId("dispatch-attach-menu")).toBeNull();
    });

    it("纯符号模式开关位于发送按钮旁、切换附带轻量提示且同步输入框双态边缘特效", async () => {
      const { projectSentBodies } = setupHarness();
      const user = userEvent.setup();

      render(
        <StudioProvider>
          <ProjectDispatcherChatView />
        </StudioProvider>,
      );

      const shell = await screen.findByTestId("dispatch-composer-shell");
      const sendBtn = within(shell).getByTestId("dispatch-chat-send");
      const modeControl = within(shell).getByTestId("dispatch-chat-mode-control");
      const modeToggle = within(modeControl).getByTestId("dispatch-chat-mode-toggle");

      // 纯符号开关容器与发送按钮处于同一右侧动作容器且紧邻发送按钮之前
      expect(modeControl.parentElement).toBe(sendBtn.parentElement);
      expect(modeControl.nextElementSibling).toBe(sendBtn);

      // 移除旧的分段胶囊与文字按钮，保持等高圆形纯符号形态
      expect(within(shell).queryByTestId("dispatch-chat-mode-auto")).toBeNull();
      expect(within(shell).queryByTestId("dispatch-chat-mode-explore")).toBeNull();
      expect(within(shell).queryByTestId("dispatch-chat-mode-thumb")).toBeNull();
      expect(within(shell).queryByTestId("dispatch-chat-mode-switch")).toBeNull();

      expect(modeToggle.tagName).toBe("BUTTON");
      expect(modeToggle).toHaveAttribute("role", "switch");
      expect(modeToggle.className.split(/\s+/)).toContain("h-8");
      expect(modeToggle.className.split(/\s+/)).toContain("w-8");
      expect(modeToggle.className.split(/\s+/)).toContain("rounded-full");
      expect(sendBtn.className.split(/\s+/)).toContain("h-8");
      expect(sendBtn.className.split(/\s+/)).toContain("rounded-full");

      // 开关按钮与发送按钮均无常驻文字
      expect(modeToggle.textContent?.trim()).toBe("");
      expect(sendBtn.textContent?.trim()).toBe("");
      expect(sendBtn.querySelector('svg[data-studio-icon="arrow-up"]')).not.toBeNull();
      expect(sendBtn.getAttribute("aria-label")).toBeTruthy();

      // 初始为 auto 状态：闪电符号、不显示提示胶囊、输入框边缘处于 auto 态且无脉冲
      expect(modeToggle).toHaveAttribute("data-mode", "auto");
      expect(modeToggle).toHaveAttribute("aria-checked", "false");
      expect(modeToggle.querySelector('svg[data-studio-icon="zap"]')).not.toBeNull();
      expect(within(modeControl).queryByTestId("dispatch-chat-mode-hint")).toBeNull();
      expect(shell).toHaveAttribute("data-composer-mode", "auto");
      expect(shell).not.toHaveAttribute("data-composer-mode-pulse");

      // 点击切换至 explore：灯泡符号、轻提示出现「探索」、输入框切换 explore 边缘与脉冲态，发送携带 mode="explore"
      await user.click(modeToggle);
      expect(modeToggle).toHaveAttribute("data-mode", "explore");
      expect(modeToggle).toHaveAttribute("aria-checked", "true");
      expect(modeToggle.textContent?.trim()).toBe("");
      expect(modeToggle.querySelector('svg[data-studio-icon="lightbulb"]')).not.toBeNull();

      const exploreHint = within(modeControl).getByTestId("dispatch-chat-mode-hint");
      expect(exploreHint).toHaveAttribute("data-mode", "explore");
      expect(exploreHint).toHaveTextContent("探索");

      expect(shell).toHaveAttribute("data-composer-mode", "explore");
      expect(shell).toHaveAttribute("data-composer-mode-pulse", "explore");

      const textarea = within(shell).getByTestId("dispatch-chat-input");
      await user.type(textarea, "测试探索模式发送");
      await user.click(sendBtn);

      await waitFor(() => expect(projectSentBodies).toHaveLength(1));
      expect(projectSentBodies[0]!.mode).toBe("explore");

      // 再次点击切回 auto：恢复闪电符号、轻提示「自动」、输入框恢复 auto 并触发 auto 脉冲
      await user.click(modeToggle);
      expect(modeToggle).toHaveAttribute("data-mode", "auto");
      expect(modeToggle).toHaveAttribute("aria-checked", "false");
      expect(modeToggle.querySelector('svg[data-studio-icon="zap"]')).not.toBeNull();

      const autoHint = within(modeControl).getByTestId("dispatch-chat-mode-hint");
      expect(autoHint).toHaveAttribute("data-mode", "auto");
      expect(autoHint).toHaveTextContent("自动");

      expect(shell).toHaveAttribute("data-composer-mode", "auto");
      expect(shell).toHaveAttribute("data-composer-mode-pulse", "auto");

      // 在输入框按 Shift+Tab 同样同步开关符号、微提示与输入框边缘态
      textarea.focus();
      await user.keyboard("{Shift>}{Tab}{/Shift}");
      expect(modeToggle).toHaveAttribute("data-mode", "explore");
      expect(modeToggle).toHaveAttribute("aria-checked", "true");
      expect(within(modeControl).getByTestId("dispatch-chat-mode-hint")).toHaveTextContent("探索");
      expect(shell).toHaveAttribute("data-composer-mode", "explore");
    });

    it("输入多行时自动增高，达到上限锁定并开启内部滚动，清空后回缩初始高度", async () => {
      setupHarness();
      const user = userEvent.setup();

      render(
        <StudioProvider>
          <ProjectDispatcherChatView />
        </StudioProvider>,
      );

      const textarea = (await screen.findByTestId(
        "dispatch-chat-input",
      )) as HTMLTextAreaElement;

      let mockScrollHeight = 36;
      Object.defineProperty(textarea, "scrollHeight", {
        configurable: true,
        get: () => mockScrollHeight,
      });

      // 输入 3 行未超限：增高且 overflowY 为 hidden
      mockScrollHeight = 96;
      fireEvent.change(textarea, { target: { value: "第一行\n第二行\n第三行" } });
      await waitFor(() => {
        expect(textarea.style.height).toBe("96px");
        expect(textarea.style.overflowY).toBe("hidden");
        expect(textarea.dataset.autosizeCapped).toBe("false");
      });

      // 输入超长文本超过上限：锁定 220px 且切换为 auto
      mockScrollHeight = 340;
      fireEvent.change(textarea, {
        target: { value: Array.from({ length: 16 }, (_, i) => `第 ${i + 1} 行`).join("\n") },
      });
      await waitFor(() => {
        expect(textarea.style.height).toBe("220px");
        expect(textarea.style.overflowY).toBe("auto");
        expect(textarea.dataset.autosizeCapped).toBe("true");
      });

      // 发送清空后回缩至最小高度
      mockScrollHeight = 36;
      await user.click(screen.getByTestId("dispatch-chat-send"));
      await waitFor(() => {
        expect(textarea.value).toBe("");
        expect(textarea.style.height).toBe("36px");
        expect(textarea.style.overflowY).toBe("hidden");
        expect(textarea.dataset.autosizeCapped).toBe("false");
      });
    });
  });

  describe("3. 全局总控输入区集成契约（StudioGlobalDispatcherChatView）", () => {
    it("聚合图片与链接入口进加号菜单、纯图标发送按钮且支持自适应增高", async () => {
      const { globalSentBodies } = setupHarness();
      const user = userEvent.setup();

      render(
        <StudioProvider>
          <StudioGlobalDispatcherChatView />
        </StudioProvider>,
      );

      const shell = await screen.findByTestId("global-composer-shell");
      expect(within(shell).queryByLabelText("上传图片")).toBeNull();

      const plusBtn = within(shell).getByTestId("global-attach-trigger-btn");
      await user.click(plusBtn);
      const menu = await screen.findByTestId("global-attach-menu");
      expect(within(menu).getByTestId("global-attach-image-item")).toHaveTextContent("上传图片");
      expect(within(menu).getByTestId("global-attach-link-item")).toHaveTextContent("添加链接");

      // 添加链接并仅链接发送
      await user.click(within(menu).getByTestId("global-attach-link-item"));
      const linkForm = await screen.findByTestId("global-link-form");
      await user.type(within(linkForm).getByTestId("dispatch-link-url-input"), "https://global.example.com");
      await user.click(within(linkForm).getByTestId("dispatch-link-submit-btn"));

      const sendBtn = within(shell).getByTestId("global-dispatch-send-btn");
      expect(sendBtn.textContent?.trim()).toBe("");
      expect(sendBtn.querySelector('svg[data-studio-icon="arrow-up"]')).not.toBeNull();

      await user.click(sendBtn);
      await waitFor(() => expect(globalSentBodies).toHaveLength(1));
      expect(globalSentBodies[0]!.text).toContain("https://global.example.com");

      // 全局输入框自适应增高
      const textarea = within(shell).getByTestId(
        "global-dispatch-chat-input",
      ) as HTMLTextAreaElement;
      let mockScrollHeight = 40;
      Object.defineProperty(textarea, "scrollHeight", {
        configurable: true,
        get: () => mockScrollHeight,
      });

      mockScrollHeight = 148;
      fireEvent.change(textarea, { target: { value: "跨项目长指令\n第二行\n第三行" } });
      await waitFor(() => {
        expect(textarea.style.height).toBe("148px");
        expect(textarea.style.overflowY).toBe("hidden");
      });

      mockScrollHeight = 320;
      fireEvent.change(textarea, { target: { value: "超长全局指令".repeat(20) } });
      await waitFor(() => {
        expect(textarea.style.height).toBe("220px");
        expect(textarea.style.overflowY).toBe("auto");
      });
    });
  });

  describe("4. ComposerModeSwitch 纯符号开关与轻量微提示组件契约", () => {
    it("单颗按钮仅以符号切换 auto/explore，按钮自身不包含任何可见文本", async () => {
      const onChange = vi.fn();
      const user = userEvent.setup();

      const { rerender } = render(
        <ComposerModeSwitch mode="auto" onChange={onChange} />,
      );

      const toggle = screen.getByTestId("dispatch-chat-mode-toggle");
      expect(toggle).toHaveAttribute("role", "switch");
      expect(toggle).toHaveAttribute("aria-checked", "false");
      expect(toggle.textContent?.trim()).toBe("");
      expect(toggle.querySelector('svg[data-studio-icon="zap"]')).not.toBeNull();

      await user.click(toggle);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith("explore");

      rerender(<ComposerModeSwitch mode="explore" onChange={onChange} />);
      expect(toggle).toHaveAttribute("aria-checked", "true");
      expect(toggle.textContent?.trim()).toBe("");
      expect(toggle.querySelector('svg[data-studio-icon="lightbulb"]')).not.toBeNull();

      await user.click(toggle);
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange).toHaveBeenCalledWith("auto");
    });

    it("初始挂载不显示提示，仅在模式切换时弹出微提示并在超时后自动隐藏（连点重置计时器）", () => {
      vi.useFakeTimers();
      try {
        const onChange = vi.fn();
        const { rerender } = render(
          <ComposerModeSwitch mode="auto" hintDurationMs={1200} onChange={onChange} />,
        );

        expect(screen.queryByTestId("dispatch-chat-mode-hint")).toBeNull();

        // 外部 prop 变化至 explore -> 立即弹出「探索」微提示
        rerender(
          <ComposerModeSwitch mode="explore" hintDurationMs={1200} onChange={onChange} />,
        );
        const hint1 = screen.getByTestId("dispatch-chat-mode-hint");
        expect(hint1).toHaveAttribute("data-mode", "explore");
        expect(hint1).toHaveTextContent("探索");

        // 800ms 时仍可见，此时切回 auto 应刷新计时器
        act(() => {
          vi.advanceTimersByTime(800);
        });
        expect(screen.getByTestId("dispatch-chat-mode-hint")).toBeInTheDocument();

        rerender(
          <ComposerModeSwitch mode="auto" hintDurationMs={1200} onChange={onChange} />,
        );
        const hint2 = screen.getByTestId("dispatch-chat-mode-hint");
        expect(hint2).toHaveAttribute("data-mode", "auto");
        expect(hint2).toHaveTextContent("自动");

        // 再过 800ms（累计自上次切换 800ms < 1200ms）依然保留
        act(() => {
          vi.advanceTimersByTime(800);
        });
        expect(screen.getByTestId("dispatch-chat-mode-hint")).toHaveTextContent("自动");

        // 满 1200ms 后自动消失
        act(() => {
          vi.advanceTimersByTime(450);
        });
        expect(screen.queryByTestId("dispatch-chat-mode-hint")).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("disabled=true 时点击与方向键均不触发切换并标示 data-disabled", async () => {
      const onChange = vi.fn();
      const user = userEvent.setup();

      render(<ComposerModeSwitch mode="auto" disabled onChange={onChange} />);

      const toggle = screen.getByTestId("dispatch-chat-mode-toggle");
      expect(toggle).toHaveAttribute("data-disabled", "true");
      expect(toggle).toBeDisabled();

      await user.click(toggle);
      fireEvent.keyDown(toggle, { key: "ArrowRight" });
      fireEvent.keyDown(toggle, { key: "End" });
      expect(onChange).not.toHaveBeenCalled();
    });

    it("支持 ArrowLeft / ArrowRight / Home / End 键盘语义且同态按键不触发冗余回调", () => {
      const onChange = vi.fn();
      const { rerender } = render(
        <ComposerModeSwitch mode="auto" onChange={onChange} />,
      );

      const toggle = screen.getByTestId("dispatch-chat-mode-toggle");
      toggle.focus();
      expect(document.activeElement).toBe(toggle);

      // 已在 auto 态按 ArrowLeft/Home 不触发冗余回调
      fireEvent.keyDown(toggle, { key: "ArrowLeft" });
      fireEvent.keyDown(toggle, { key: "Home" });
      expect(onChange).not.toHaveBeenCalled();

      fireEvent.keyDown(toggle, { key: "ArrowRight" });
      expect(onChange).toHaveBeenNthCalledWith(1, "explore");

      rerender(<ComposerModeSwitch mode="explore" onChange={onChange} />);
      // 已在 explore 态按 ArrowRight/End 不触发冗余回调
      fireEvent.keyDown(toggle, { key: "ArrowRight" });
      fireEvent.keyDown(toggle, { key: "End" });
      expect(onChange).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(toggle, { key: "ArrowLeft" });
      expect(onChange).toHaveBeenNthCalledWith(2, "auto");

      rerender(<ComposerModeSwitch mode="auto" onChange={onChange} />);
      fireEvent.keyDown(toggle, { key: "End" });
      expect(onChange).toHaveBeenNthCalledWith(3, "explore");

      rerender(<ComposerModeSwitch mode="explore" onChange={onChange} />);
      fireEvent.keyDown(toggle, { key: "Home" });
      expect(onChange).toHaveBeenNthCalledWith(4, "auto");
    });

    it("CSS 与组件源码契约：使用 --gs-* 变量实现符号开关与输入框双态边缘特效，无旧分段类名或硬编码色值", () => {
      const webRoot = path.resolve(__dirname, "..");
      const indexCss = fs.readFileSync(path.join(webRoot, "src/index.css"), "utf8");
      const mobileCss = fs.readFileSync(path.join(webRoot, "src/styles/mobile-app.css"), "utf8");
      const switchSource = fs.readFileSync(
        path.join(webRoot, "src/components/composer/ComposerModeSwitch.tsx"),
        "utf8",
      );

      expect(indexCss).toContain(".gs-composer-mode-btn");
      expect(indexCss).toContain(".gs-composer-mode-glyph");
      expect(indexCss).toContain(".gs-composer-mode-hint");
      expect(indexCss).toContain('.gs-composer[data-composer-mode="explore"]');
      expect(indexCss).toContain('.gs-composer[data-composer-mode-pulse="explore"]');
      expect(indexCss).toContain('.gs-composer[data-composer-mode-pulse="auto"]');
      expect(indexCss).toContain(".gs-composer[data-composer-mode-pulse]");

      expect(indexCss).not.toContain(".gs-composer-mode-segmented");
      expect(indexCss).not.toContain(".gs-composer-mode-thumb");
      expect(indexCss).not.toContain(".gs-composer-mode-option");
      expect(indexCss).not.toContain(".gs-composer-switch-track");

      const composerEdgeStart = indexCss.indexOf(".gs-composer[data-composer-mode=\"explore\"]");
      const composerEdgeEnd = indexCss.indexOf(".gs-terminal", composerEdgeStart);
      const composerEdgeCss =
        composerEdgeStart >= 0 && composerEdgeEnd > composerEdgeStart
          ? indexCss.slice(composerEdgeStart, composerEdgeEnd)
          : "";
      expect(composerEdgeCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);

      const modeSectionStart = indexCss.indexOf(".gs-composer-mode-btn");
      const modeSectionEnd = indexCss.indexOf("Report & Document Annotations", modeSectionStart);
      const modeCssSlice =
        modeSectionStart >= 0 && modeSectionEnd > modeSectionStart
          ? indexCss.slice(modeSectionStart, modeSectionEnd)
          : "";
      expect(modeCssSlice).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);

      expect(mobileCss).toContain(':not([data-composer-mode="explore"])');
      expect(switchSource).not.toContain("gs-badge-warning");
      expect(switchSource).not.toContain("gs-callout-warning");
      expect(switchSource).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    });

    it("探索模式特效契约：采用克制 1px 边框半流光与极浅顶缘柔晕，无强外发光、无 overflow 裁切、无硬编码色值且遵循减动效", () => {
      const webRoot = path.resolve(__dirname, "..");
      const indexCss = fs.readFileSync(path.join(webRoot, "src/index.css"), "utf8");

      const extractRuleBlock = (css: string, selectorPrefix: string, fromIndex = 0): string => {
        const start = css.indexOf(selectorPrefix, fromIndex);
        if (start < 0) return "";
        const openBrace = css.indexOf("{", start);
        if (openBrace < 0) return "";
        let depth = 0;
        for (let i = openBrace; i < css.length; i += 1) {
          const ch = css[i];
          if (ch === "{") depth += 1;
          else if (ch === "}") {
            depth -= 1;
            if (depth === 0) {
              return css.slice(start, i + 1);
            }
          }
        }
        return "";
      };

      const composerBaseBlock = extractRuleBlock(indexCss, ".gs-composer {");
      expect(composerBaseBlock).toBeTruthy();
      expect(composerBaseBlock).not.toMatch(/overflow\s*:\s*hidden/i);

      const composerEdgeStart = indexCss.indexOf('.gs-composer[data-composer-mode="explore"]');
      const composerEdgeEnd = indexCss.indexOf(".gs-terminal", composerEdgeStart);
      expect(composerEdgeStart).toBeGreaterThan(-1);
      expect(composerEdgeEnd).toBeGreaterThan(composerEdgeStart);
      const composerEdgeCss = indexCss.slice(composerEdgeStart, composerEdgeEnd);

      expect(composerEdgeCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(composerEdgeCss).not.toContain("0 0 20px");
      expect(composerEdgeCss).not.toContain("0 0 24px");

      const sheenKeyframesBlock = extractRuleBlock(indexCss, "@keyframes gsComposerExploreSheen");
      expect(sheenKeyframesBlock).toContain("background-position");
      expect(sheenKeyframesBlock).not.toContain("rotate(360deg)");

      const beforeBlock = extractRuleBlock(
        indexCss,
        '.gs-composer[data-composer-mode="explore"]::before',
      );
      expect(beforeBlock).toContain("inset: -1px");
      expect(beforeBlock).toContain("border-radius: inherit");
      expect(beforeBlock).toContain("padding: 1px");
      expect(beforeBlock).toContain("mask-composite: exclude");
      expect(beforeBlock).toContain("-webkit-mask-composite: xor");
      expect(beforeBlock).toContain("radial-gradient");
      expect(beforeBlock).toContain("background-size");
      const beforeAnimMatch = /animation:\s*gsComposerExploreSheen\s+([0-9]+(?:\.[0-9]+)?)s/.exec(
        beforeBlock,
      );
      expect(beforeAnimMatch).not.toBeNull();
      expect(Number(beforeAnimMatch![1])).toBeGreaterThanOrEqual(6);

      const afterBlock = extractRuleBlock(
        indexCss,
        '.gs-composer[data-composer-mode="explore"]::after',
      );
      expect(afterBlock).toContain("pointer-events: none");
      expect(afterBlock).toMatch(/filter:\s*blur\(/);
      expect(afterBlock).toContain("gsComposerExploreSheen");
      const afterOpacityMatches = Array.from(
        composerEdgeCss.matchAll(
          /\.gs-composer\[data-composer-mode="explore"\]::after\s*\{[^}]*?opacity:\s*([0-9]+(?:\.[0-9]+)?)/gs,
        ),
      );
      expect(afterOpacityMatches.length).toBeGreaterThan(0);
      for (const m of afterOpacityMatches) {
        expect(Number(m[1])).toBeLessThanOrEqual(0.45);
      }

      const reducedMotionMediaBlock = extractRuleBlock(
        indexCss,
        "@media (prefers-reduced-motion: reduce)",
      );
      expect(reducedMotionMediaBlock).toContain(
        '.gs-composer[data-composer-mode="explore"]::before',
      );
      expect(reducedMotionMediaBlock).toContain(
        '.gs-composer[data-composer-mode="explore"]::after',
      );
      expect(reducedMotionMediaBlock).toContain("background-position: 50% 0%");

      const reducedAttrStart = indexCss.indexOf('html[data-reduced-motion="true"]');
      const reducedAttrEnd = indexCss.indexOf("@keyframes gsJumpHighlight", reducedAttrStart);
      expect(reducedAttrStart).toBeGreaterThan(-1);
      expect(reducedAttrEnd).toBeGreaterThan(reducedAttrStart);
      const reducedAttrSlice = indexCss.slice(reducedAttrStart, reducedAttrEnd);
      const reducedExploreBlock = extractRuleBlock(
        reducedAttrSlice,
        'html[data-reduced-motion="true"] .gs-composer[data-composer-mode="explore"]::before',
      );
      expect(reducedExploreBlock).toContain(
        'html[data-reduced-motion="true"] .gs-composer[data-composer-mode="explore"]::after',
      );
      expect(reducedExploreBlock).toContain("animation: none !important");
      expect(reducedExploreBlock).toContain("background-position: 50% 0%");
    });
  });
});
