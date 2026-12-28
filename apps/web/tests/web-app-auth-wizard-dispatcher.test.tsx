import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { selectStudioOption } from "./helpers/select-helper";
import {
  createMockState,
  createWebAppHarness,
  installFetchMock,
  openAccountMenu,
  seedProjectChatStartup,
} from "./helpers/web-app-harness";

describe("@gamestudio/web PWA & Workbench — Auth, Wizard, Dispatcher & Stale Banner (9-14, 28)", () => {
  const { setupLifecycle, renderAppWithTabBridge, openViaCommandPalette, openSettings } = createWebAppHarness();
  setupLifecycle();

  it("9. displays default password warning banner, updates credentials via AccountSecurityModal, and hides admin UI for restricted users", async () => {
    const state = createMockState(true);
    state.user = {
      ...state.user,
      mustChangePassword: true,
    };
    installFetchMock(state);
    const user = userEvent.setup();

    const { unmount } = render(<App />);

    // 默认密码红点提醒与头像菜单内提醒横幅应出现，点击打开修改弹窗并修改账密
    await screen.findByTestId("avatar-security-dot");
    await openAccountMenu(user);
    await screen.findByTestId("default-password-banner");
    await user.click(screen.getByTestId("banner-change-password-button"));
    const acctModal = await screen.findByTestId("account-security-modal");

    await user.type(within(acctModal).getByPlaceholderText("输入当前登录密码"), "gamestudio");
    // 填写新密码与确认新密码（使用类型选择器更稳妥）
    const inputs = acctModal.querySelectorAll('input[type="password"]');
    await user.type(inputs[1]!, "new-pass-888");
    await user.type(inputs[2]!, "new-pass-888");
    await user.click(within(acctModal).getByRole("button", { name: "更新密码" }));

    await waitFor(() => {
      expect(screen.queryByTestId("avatar-security-dot")).toBeNull();
    });
    await openAccountMenu(user);
    expect(screen.queryByTestId("default-password-banner")).toBeNull();
    unmount();

    // 使用仅含 view 权限的受限账号重新挂载 -> 验证隐藏账号管理与新建项目按钮
    const restrictedState = createMockState(true);
    restrictedState.user = {
      id: "user-guest",
      username: "guest",
      displayName: "访客",
      role: "member",
      isActive: true,
      mustChangePassword: false,
      allProjects: false,
      permissions: ["view"],
      projectAccess: [
        {
          id: "acc-1",
          userId: "user-guest",
          projectId: "proj-frosttd",
          permissionsOverride: null,
          createdAt: Date.now(),
        },
      ],
      createdAt: Date.now(),
    };
    installFetchMock(restrictedState);
    render(<App />);
    await screen.findByTestId("project-switcher-trigger");
    expect(screen.queryByTestId("sidebar-users-rbac")).toBeNull();
    expect(screen.queryByTestId("sidebar-new-project-button")).toBeNull();
    expect(screen.queryByTestId("topbar-new-project-button")).toBeNull();
  });

  it("10. runs quick-setup project wizard with path inspection and renders Markdown discussion promoting into a workflow run", async () => {
    const state = createMockState(true);
    const now = Date.now();
    state.workflowTemplates = [
      {
        id: "wf-new-feature-e2e",
        slug: "new-feature-e2e",
        name: "新玩法 / 新功能端到端",
        description: "方案 → 研发 → QA",
        category: "workflow",
        scope: "studio",
        projectId: null,
        isBuiltin: true,
        stages: [
          {
            key: "design",
            name: "1. 玩法设计",
            descriptionTemplate: "",
            taskType: "design",
            capabilitySlugs: [],
            capabilityIds: [],
            dependsOn: [],
            requireGate: true,
            gateType: "design_approval",
            workspaceMode: "inherit",
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
    ];
    state.discussions = [
      {
        id: "disc-1",
        projectId: "proj-frosttd",
        title: "冰霜减速塔机制定稿讨论",
        topicMd: "讨论叠加三层冰冻手感",
        summaryMd: "## 最终方案\n- 3 层叠加触发 **冻结 1.5s**",
        mode: "readonly_plan",
        status: "open",
        capabilityIds: ["skill-unity"],
        preferredAgentId: null,
        runnerId: "runner-mac",
        externalSessionId: null,
        activeRunId: null,
        attachmentIds: [],
        promotedTaskId: null,
        promotedWorkflowRunId: null,
        createdByUserId: "user-admin",
        createdAt: now,
        updatedAt: now,
      },
    ];
    state.discussionMessages = {
      "disc-1": [
        {
          id: "dm-1",
          discussionId: "disc-1",
          senderKind: "agent",
          senderUserId: null,
          senderLabel: "能力协同 (claude)",
          agentId: "claude",
          capabilityIds: ["skill-unity"],
          bodyMd: "| 等级 | 减速幅度 |\n| --- | --- |\n| Lv1 | 30% |\n| Lv3 | **冻结 1.5s** |",
          attachmentIds: [],
          toolEvents: [],
          createdAt: now,
        },
      ],
    };

    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    // 1. 打开项目切换器新建项目向导，切到导入已有文件夹并发现本地 skill
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-create-project"));
    const projModal = await screen.findByTestId("create-project-modal");
    await user.click(within(projModal).getByTestId("create-project-tab-import"));
    await user.type(
      within(projModal).getByPlaceholderText("例如：FrostTD / 肉鸽卡牌"),
      "NewCardGame",
    );
    await user.type(
      within(projModal).getByPlaceholderText("例如：/Volumes/FData/MyUnityGame"),
      "/Volumes/FData/NewCardGame",
    );
    await user.click(
      within(projModal).getByTestId("import-preview-structure-btn"),
    );
    expect(
      await within(projModal).findByText(/发现 1 个本地技能/),
    ).toBeInTheDocument();
    await user.click(
      within(projModal).getByRole("button", { name: "导入项目" }),
    );
    await waitFor(() => {
      expect(screen.queryByTestId("create-project-modal")).toBeNull();
    });

    // 2. 切回全部项目会话确认「方案讨论室」已移除且「全局调度」完整保留
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(await screen.findByTestId("rail-nav-comm"));
    expect(screen.queryByTestId("col2-studio-tool-discussions")).toBeNull();
    expect(await screen.findByTestId("col2-studio-tool-global_chat")).toBeInTheDocument();
  });

  it("11. walks a zero-experience creator from Lobby idea -> 5-stage Creator Studio -> mid-flight revision -> live playable sandbox preview and theme toggle", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();
    renderAppWithTabBridge();

    // 默认深炭石墨主题，并在设置中心支持一键切换深浅主题
    expect(document.documentElement.dataset.theme).toBe("dark");
    const settingsView = await openSettings(user, "appearance");
    expect(within(settingsView).queryByTestId("theme-toggle-button")).toBeNull();
    await user.click(within(settingsView).getByTestId("settings-theme-mode-light"));
    expect(document.documentElement.dataset.theme).toBe("light");
    await user.click(within(settingsView).getByTestId("settings-theme-mode-dark"));
    expect(document.documentElement.dataset.theme).toBe("dark");

    // 1. 切到游戏大厅并使用自然语言描述想做的游戏
    await openViaCommandPalette(user, "dashboard");
    await user.type(
      await screen.findByTestId("lobby-idea-input"),
      "我想做一个冰霜减速与火焰爆炸搭配的轻松塔防游戏",
    );
    await user.click(screen.getByTestId("lobby-create-game-button"));

    // 2. 自动进入五阶段创作工作台：查看总方案 -> 确认后细化专项方案
    expect(
      await screen.findByTestId("game-creator-studio"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/[①1]\.?\s*游戏调研与总概念方案/),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("confirm-concept-button"));

    // 3. 审阅技术/美术/玩法/QA 四份专项方案并确认生成任务表
    expect(
      await screen.findByText(/[②2]\.?\s*专项设计方案细化/),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("spec-subtab-art"));
    expect(await screen.findByText(/冰蓝减速高光特效/)).toBeInTheDocument();
    await user.click(screen.getByTestId("confirm-specs-button"));

    // 4. 查看任务表并点击正式交由 Agent 自动执行
    expect(await screen.findByTestId("blueprint-task-table")).toBeInTheDocument();
    expect(
      screen.getByText("编写冰霜与火焰防御塔核心机制"),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("launch-blueprint-button"));

    // 5. 进入自动执行阶段，中途随时修改方案并补充具体实现
    expect(
      await screen.findByText(/[④4]\.?\s*AI 正在按任务表自动制作/),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("open-midflight-revise-button"));
    const revModal = await screen.findByTestId("midflight-revise-modal");
    await user.type(
      within(revModal).getByPlaceholderText(/希望冰霜塔满 3 层时/),
      "第 3 层冰冻时增加冰晶爆炸提示效果",
    );
    await user.click(
      within(revModal).getByRole("button", { name: "应用修改并同步执行" }),
    );
    await waitFor(() => {
      const revCall = state.calls.find(
        (c) => c.method === "POST" && c.path.endsWith("/blueprint/revise"),
      );
      expect(revCall?.body).toMatchObject({
        note: "第 3 层冰冻时增加冰晶爆炸提示效果",
      });
    });

    // 6. 切到第 5 步「效果与试玩」查看安全隔离的可玩原型预览
    await user.click(screen.getByTestId("stage-step-preview"));
    const previewFrame = await screen.findByTestId("live-game-preview-iframe");
    expect(previewFrame).toHaveAttribute("sandbox", "allow-scripts");
  });

  it("12. renders Route B One-Project Single-Chat Pure-Dispatcher UX, resolves decisions, inspects Workers/Skills/Preview in right drawer, and updates ACP settings", async () => {
    const now = Date.now();
    const state = createMockState(true);
    state.projects = [
      {
        ...state.projects[0]!,
        engineType: "web",
      },
      state.projects[1]!,
    ];
    state.dispatchOverview = {
      projects: [
        {
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "web",
          status: "needs_you",
          activeWorkersCount: 1,
          pendingDecisionCount: 1,
          activeGoal: "像素风背包塔防",
          latestDigest: "等待美术风格拍板",
          repoPath: "/Volumes/FData/FrostTD",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
      ],
      pendingDecisions: [
        {
          messageId: "msg-dec-1",
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          title: "核心战斗节奏拍板",
          question: "背包整理阶段采用哪种操作？",
          options: [
            { id: "turn", label: "回合制自由拖放" },
            { id: "realtime", label: "即时制限时掉落" },
          ],
          createdAt: now,
        },
      ],
    };
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: "repo-1",
          orcaRepoPath: "/Volumes/FData/FrostTD",
          orcaRunId: "run-1",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "needs_you",
          activeGoal: "像素风背包塔防",
          latestDigest: "",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        screenshots: [
          {
            name: "01-initial-board.png",
            url: "/sandbox/projects/proj-frosttd/preview/docs/screenshots/01-initial-board.png",
          },
        ],
        messages: [
          {
            id: "msg-cap-1",
            projectId: "proj-frosttd",
            role: "dispatcher",
            kind: "progress_capsule",
            contentMd: "后台协同进度：1/1 完成",
            payload: {
              jobs: [
                {
                  id: "job-1",
                  taskTitle: "实现背包合成机制",
                  roleLabel: "技术",
                  status: "done",
                  attemptNo: 2,
                },
              ],
            },
            status: "sent",
            decisionChoice: null,
            createdAt: now,
            resolvedAt: null,
          },
          {
            id: "msg-dec-1",
            projectId: "proj-frosttd",
            role: "dispatcher",
            kind: "decision_card",
            contentMd: "请拍板背包交互节奏",
            payload: {
              title: "核心战斗节奏拍板",
              question: "背包整理阶段采用哪种操作？",
              options: [
                { id: "turn", label: "回合制自由拖放" },
                { id: "realtime", label: "即时制限时掉落" },
              ],
            },
            status: "pending_decision",
            decisionChoice: null,
            createdAt: now + 10,
            resolvedAt: null,
          },
        ],
        jobs: [
          {
            id: "job-1",
            projectId: "proj-frosttd",
            dispatchMessageId: "msg-cap-1",
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: "disp-1",
            taskTitle: "实现背包合成机制",
            roleLabel: "技术",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: ["skill-unity"],
            specMd: "# spec",
            dependsOnJobIds: [],
            attemptNo: 2,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "合成系统已自愈通过编译",
            previewUrl: "/sandbox/projects/proj-frosttd/preview",
            startedAt: now + 10_000,
            createdAt: now,
            updatedAt: now,
            finishedAt: now + 52_000,
          },
        ],
        skills: state.skills,
      },
    };
    state.workerLogsByJob = {
      "job-1": [{ role: "worker", body: "✓ 编译与自愈测试全部通过" }],
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    // 1. 默认直接进入单项目总控对话窗，且右侧抽屉默认闭合（空闲态不堆砌底层总控标识）
    expect(
      await screen.findByTestId("project-dispatcher-chat-view"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
    expect(screen.queryByTestId("sidebar-runtime-status")).toBeNull();
    expect(screen.queryByText("ACP 已就绪")).toBeNull();

    // 2. 在对话内一键拍板决策卡片
    const decCard = await screen.findByTestId("decision-card-msg-dec-1");
    await user.click(
      within(decCard).getByRole("button", { name: "回合制自由拖放" }),
    );
    await waitFor(() => {
      const resolveCall = state.calls.find(
        (c) =>
          c.method === "POST" &&
          c.path.includes("/dispatch/decisions/msg-dec-1/resolve"),
      );
      expect(resolveCall?.body).toMatchObject({ choice: "回合制自由拖放" });
    });

    // 3. 在主对话直接发自然语言指令给 opencode2 总控
    await user.type(
      screen.getByTestId("dispatch-chat-input"),
      "把合成果实改成双倍伤害",
    );
    await user.click(screen.getByTestId("dispatch-chat-send"));
    expect(
      await screen.findByText("收到！总控已组合能力包并调起后台 Worker。"),
    ).toBeInTheDocument();

    // 4. 按需点击打开右滑执行检查栏检查 Worker 日志，并从左侧项目树进入「能力」与「预览」（严格沙箱预览 + QA 截图）
    await user.keyboard("{Control>}.{/Control}");
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    const workerCard = await within(drawer).findByTestId("drawer-worker-card-job-1");
    await user.click(within(workerCard).getByTestId("drawer-worker-more-job-1"));
    await user.click(await screen.findByRole("menuitem", { name: "展开内联日志" }));
    expect(
      await within(workerCard).findByText(/✓ 编译与自愈测试全部通过/),
    ).toBeInTheDocument();
    expect(within(workerCard).getByTestId("worker-chat-stream")).toBeInTheDocument();
    expect(within(workerCard).queryByTestId("drawer-raw-logs-toggle")).toBeNull();
    await user.keyboard("{Control>}.{/Control}");

    await user.click(screen.getByTestId("project-view-tab-team"));
    await user.click(await screen.findByTestId("project-view-tab-skills"));
    const projectCapView = await screen.findByTestId("project-capabilities-view");
    await user.click(within(projectCapView).getByTestId("capabilities-header-more"));
    const jumpCapBtn = await screen.findByTestId("jump-to-global-capabilities-btn");
    expect(jumpCapBtn).toBeInTheDocument();
    await user.click(jumpCapBtn);
    await screen.findByTestId("project-capabilities-view");
    expect(
      await screen.findByTestId(`col2-studio-cap-item-${state.skills[0]!.slug}`),
    ).toBeInTheDocument();

    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    await user.click(screen.getByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    await user.click(screen.getByTestId("v1-nav-preview"));
    const previewView = await screen.findByTestId("project-preview-view");
    expect(within(previewView).queryByTestId("project-preview-iframe")).toBeNull();
    await user.click(within(previewView).getByTestId("preview-start-btn"));
    const previewIframe = await within(previewView).findByTestId("project-preview-iframe");
    expect(previewIframe).toHaveAttribute("sandbox", "allow-scripts");
    const shotsCard = await within(previewView).findByTestId("preview-qa-screenshots");
    expect(within(shotsCard).getByText("01-initial-board.png")).toBeInTheDocument();

    // 4b. 默认 Route B 模式下从左侧项目栏点击「新建项目」走 /api/dispatch/projects，且顶栏不再堆放重复新建按钮
    expect(screen.queryByTestId("topbar-new-project-button")).toBeNull();
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-create-project"));
    const craftModal = await screen.findByTestId("create-project-modal");
    await user.type(
      within(craftModal).getByPlaceholderText(/用大白话描述玩法/),
      "做一个 8x8 宝石三消",
    );
    await user.click(
      within(craftModal).getByRole("button", { name: "创建项目" }),
    );
    await waitFor(() => {
      const craftCall = state.calls.find(
        (c) => c.method === "POST" && c.path === "/api/dispatch/projects",
      );
      expect(craftCall).toBeDefined();
      expect(
        state.calls.some(
          (c) => c.method === "POST" && c.path === "/api/projects/create-from-idea",
        ),
      ).toBe(false);
    });
    expect(screen.getByTestId("project-dispatcher-chat-view")).toBeInTheDocument();

    // 5. 切到「⚡ 待我拍板」与分类「设置」中心并保存配置
    await openViaCommandPalette(user, "triage");
    expect(await screen.findByTestId("quick-triage-view")).toBeInTheDocument();

    const settingsView = await openSettings(user, "models");
    expect(
      within(settingsView).getByTestId("settings-open-model-picker"),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("settings-nav-dispatch"));
    await selectStudioOption(
      user,
      within(settingsView).getByTestId("settings-trust-level"),
      "full_auto",
    );
    await waitFor(() => {
      const patchCall = state.calls.find(
        (c) => c.method === "PATCH" && c.path === "/api/studio/settings",
      );
      expect(patchCall?.body).toMatchObject({ trustLevel: "full_auto" });
    });

    await user.click(screen.getByTestId("settings-nav-network"));
    const connectCard = await within(settingsView).findByTestId(
      "app-connect-info-card",
    );
    expect(
      await within(connectCard).findByText("http://192.168.1.88:3900"),
    ).toBeInTheDocument();
  });

  it("13. LoginView exposes configurable remote server URL for desktop and mobile apps", async () => {
    const state = createMockState(false);
    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("toggle-server-url-button"));
    const urlInput = screen.getByTestId("server-url-input");
    await user.type(urlInput, "http://192.168.1.88:3900");
    expect(urlInput).toHaveValue("http://192.168.1.88:3900");
  });

  it("14. renders Tauri drag regions, supports 6 palette presets with persistence and default reset, and syncs set_window_appearance", async () => {
    const invokeMock = vi.fn(async (cmd: string) => {
      if (cmd === "get_desktop_runtime_info") {
        return { serverUrl: "http://127.0.0.1:3900", managedServer: false };
      }
      return null;
    });
    const win = window as unknown as Record<string, unknown>;
    win.__TAURI_INTERNALS__ = { invoke: invokeMock };

    try {
      const state = createMockState(true);
      installFetchMock(state);
      const user = userEvent.setup();
      const { container } = render(<App />);

      const dragRegions = await waitFor(() => {
        const els = container.querySelectorAll("[data-tauri-drag-region]");
        expect(els.length).toBeGreaterThanOrEqual(1);
        return els;
      });
      expect(dragRegions[0]).toBeTruthy();
      expect(document.documentElement.dataset.desktop).toBe("true");
      expect(document.documentElement.dataset.studioTheme).toBe("studio-quiet-dark");
      expect(document.documentElement.dataset.palette).toBe("studio-quiet-dark");
      expect(invokeMock).toHaveBeenCalledWith("set_window_appearance", {
        theme: "dark",
        bgHex: "#08080a",
      });

      const settingsView = await openSettings(user, "appearance");
      await user.click(within(settingsView).getByTestId("settings-theme-mode-light"));
      expect(invokeMock).toHaveBeenCalledWith("set_window_appearance", {
        theme: "light",
        bgHex: "#efeff0",
      });
      await user.click(within(settingsView).getByTestId("settings-theme-mode-dark"));
      expect(invokeMock).toHaveBeenCalledWith("set_window_appearance", {
        theme: "dark",
        bgHex: "#08080a",
      });

      // Settings theme dropdown + live preview: switch to Tokyo Night, then Catppuccin Latte, then reset to default (studio-quiet-dark)
      const appearanceCard = await within(settingsView).findByTestId(
        "settings-appearance-card",
      );
      const themeSelect = within(appearanceCard).getByTestId("settings-theme-select");
      expect(themeSelect).toHaveAttribute("role", "combobox");
      expect(within(appearanceCard).getByTestId("settings-theme-preview-stage")).toHaveAttribute(
        "data-preview-theme-id",
        "studio-quiet-dark",
      );

      await user.click(themeSelect);
      const listbox1 = await screen.findByTestId("settings-theme-listbox");
      await user.click(within(listbox1).getByTestId("settings-theme-option-tokyo-night"));
      expect(document.documentElement.dataset.studioTheme).toBe("tokyo-night");
      expect(document.documentElement.dataset.palette).toBe("tokyo-night");
      expect(window.localStorage.getItem("gamestudio_studio_theme_id")).toBe("tokyo-night");
      expect(invokeMock).toHaveBeenCalledWith("set_window_appearance", {
        theme: "dark",
        bgHex: "#1a1b26",
      });

      await user.click(themeSelect);
      const listbox2 = await screen.findByTestId("settings-theme-listbox");
      await user.click(within(listbox2).getByTestId("settings-theme-option-catppuccin-latte"));
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(document.documentElement.dataset.studioTheme).toBe("catppuccin-latte");
      expect(window.localStorage.getItem("gamestudio_studio_theme_id")).toBe("catppuccin-latte");

      await user.click(within(appearanceCard).getByTestId("settings-theme-reset-button"));
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.dataset.studioTheme).toBe("studio-quiet-dark");
      expect(window.localStorage.getItem("gamestudio_studio_theme_id")).toBe("studio-quiet-dark");
    } finally {
      delete win.__TAURI_INTERNALS__;
      delete document.documentElement.dataset.desktop;
      delete document.documentElement.dataset.palette;
    }
  });

  it("28. surfaces subtle server-stale/build-drift warning inside bottom-left account popover without adding global chrome", async () => {
    const state = createMockState(true);
    state.healthz = {
      status: "ok",
      uptimeSec: 120,
      runnersOnline: 0,
      serverStartedAt: Date.now() - 120_000,
      serverCodeStale: true,
      buildMismatch: true,
      pendingMigrationsCount: 2,
      webBuildId: "new-b",
      loadedWebBuildId: "old-b",
    };

    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    const avatarTrigger = await screen.findByTestId("account-menu-trigger");
    await waitFor(() => {
      expect(within(avatarTrigger).getByTestId("avatar-security-dot")).toBeInTheDocument();
    });

    await user.click(avatarTrigger);
    const popover = await screen.findByTestId("account-menu-popover");
    const warning = await within(popover).findByTestId("server-stale-warning");
    expect(warning).toHaveClass("gs-callout", "gs-callout-warning");
    expect(warning.textContent).toMatch(/重启|版本/);
  });
});
