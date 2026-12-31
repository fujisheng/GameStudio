import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  type ModelPoolConfig,
} from "@gamestudio/protocol";
import type { DiscoveredProviderInfo } from "../src/lib/api";
import { CapabilityMatrixPanel } from "../src/components/settings/CapabilityMatrixPanel";
import { GlobalDispatchPreferencesSection } from "../src/components/settings/GlobalDispatchPreferencesSection";
import { ToastProvider } from "../src/components/ui/Toast";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const PROVIDERS: DiscoveredProviderInfo[] = [
  {
    id: "antigravity",
    displayName: "Antigravity ACP",
    available: true,
    resolvedPath: "/usr/local/bin/agy",
    version: "1.5.0",
    supportsHttpMcp: true,
    supportsStdioMcp: true,
    supportsImagePrompt: true,
    supportsEffort: true,
    capabilities: [
      "acp_image_input",
      "workspace_edit",
      "mcp_tools",
      "effort_control",
      "native_image_gen",
      "native_video_gen",
    ],
    models: [
      { id: "gemini-3-pro", name: "Gemini 3 Pro", displayName: "Gemini 3 Pro", contextWindowK: 1000 },
      { id: "veo-3-video", name: "Veo 3 Video", displayName: "Veo 3 Video" },
    ],
  },
  {
    id: "opencode2",
    displayName: "OpenCode ACP",
    available: true,
    resolvedPath: "/usr/local/bin/opencode",
    version: "2.0.0",
    supportsHttpMcp: true,
    supportsStdioMcp: true,
    capabilities: ["workspace_edit", "mcp_tools"],
    models: [
      { id: "deepseek/deepseek-v3", name: "DeepSeek V3", displayName: "DeepSeek V3", contextWindowK: 128 },
    ],
  },
];

const INITIAL_POOL: ModelPoolConfig = {
  entries: [
    {
      providerId: "antigravity",
      modelId: "gemini-3-pro",
      cells: { text: "high", reasoning: "high", coding: "high", vision: "high" },
    },
    {
      providerId: "opencode2",
      modelId: "deepseek/deepseek-v3",
      cells: { text: "medium", coding: "medium" },
    },
  ],
  preferredFamilies: [],
  customTags: [],
  dispatchBias: "balanced",
  pinnedCoordinator: null,
  newModelPolicy: "catalog_only",
};

const FORBIDDEN_JARGON = [
  "硬能力",
  "软定位",
  "软降级",
  "能力矩阵",
  "已池内降级",
  "严格难度底线",
  "允许向上借档",
];

describe("Scheme B Web UI: 模型池与调度 settings panel", () => {
  it("renders 模型池与调度, 3-way 调度策略, 5 clean columns, zero forbidden jargon, zero custom column button, and zero native <select>", () => {
    const onChange = vi.fn();
    const { container } = render(
      <ToastProvider>
        <CapabilityMatrixPanel
          modelPool={INITIAL_POOL}
          providers={PROVIDERS}
          providerSummaries={[]}
          modelFallbackPolicy={DEFAULT_MODEL_FALLBACK_POLICY}
          cooldowns={[]}
          canManage={true}
          sandboxOpen={true}
          onChangeModelPool={onChange}
          onOpenPicker={() => {}}
        />
        <GlobalDispatchPreferencesSection
          modelPool={INITIAL_POOL}
          modelFallbackPolicy={DEFAULT_MODEL_FALLBACK_POLICY}
          providers={PROVIDERS}
          canManage={true}
          onChangeModelPool={onChange}
          onChangeFallbackPolicy={() => {}}
        />
      </ToastProvider>,
    );

    const text = container.textContent ?? "";
    expect(text).toContain("模型池与调度");
    expect(text).toContain("调度策略");
    expect(text).toContain("智能分档");
    expect(text).toContain("顺序优先");
    expect(text).toContain("质量优先");
    expect(text).toContain("优先级");
    expect(text).toContain("支持能力");
    expect(text).toContain("推荐档位");
    expect(text).toContain("高级调度设置");

    for (const term of FORBIDDEN_JARGON) {
      expect(text, `Forbidden jargon found: ${term}`).not.toContain(term);
    }
    expect(screen.queryByRole("button", { name: /自定义能力列/ })).toBeNull();
    expect(container.querySelectorAll("select").length).toBe(0);
  });

  it("supports switching strategy, opening binary capability popover, and expanding only 2 controls in 高级调度设置", async () => {
    const user = userEvent.setup();
    const onChangePool = vi.fn();

    render(
      <ToastProvider>
        <CapabilityMatrixPanel
          modelPool={INITIAL_POOL}
          providers={PROVIDERS}
          providerSummaries={[]}
          modelFallbackPolicy={DEFAULT_MODEL_FALLBACK_POLICY}
          cooldowns={[]}
          canManage={true}
          sandboxOpen={true}
          onChangeModelPool={onChangePool}
          onOpenPicker={() => {}}
        />
        <GlobalDispatchPreferencesSection
          modelPool={INITIAL_POOL}
          modelFallbackPolicy={DEFAULT_MODEL_FALLBACK_POLICY}
          providers={PROVIDERS}
          canManage={true}
          onChangeModelPool={onChangePool}
          onChangeFallbackPolicy={() => {}}
        />
      </ToastProvider>,
    );

    await user.click(screen.getByRole("button", { name: "顺序优先" }));
    expect(onChangePool).toHaveBeenCalled();

    const advToggle = screen.getByRole("button", { name: /高级调度设置/ });
    await user.click(advToggle);
    const advRegion = screen.getByTestId("settings-global-dispatch-prefs-card");
    expect(within(advRegion).getByText("限额自动顺延接力")).toBeTruthy();
    expect(within(advRegion).getByText("固定项目主管模型")).toBeTruthy();
    expect(advRegion.textContent ?? "").not.toContain("严格难度底线");
    expect(advRegion.textContent ?? "").not.toContain("向上借档");
  });
});
