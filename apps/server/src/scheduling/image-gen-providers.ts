import type {
  DispatchActivityId,
  DispatchDecisionRecord,
  ImageGenSourceKind,
  ImageGenSourceSummary,
  ModelCapabilityId,
  ProviderCapabilityId,
} from "@gamestudio/protocol";
import {
  deriveProviderCapabilities,
  resolveProviderFailoverProfile,
} from "./acp-provider-registry.js";
import type { DiscoveredProviderInfo } from "./runtime-driver.js";

/** 一等生图能力源契约（支持 CLI 内置工具、插件 MCP、插件 CLI 或自定义生图源） */
export interface ImageGenCapabilityProvider {
  id: string;
  label: string;
  kind: ImageGenSourceKind;
  /** 若指定则仅增强这些 CLI provider；省略/空数组表示匹配满足宿主能力条件的任意可用 CLI */
  providerIds?: ReadonlyArray<string>;
  isAvailable: () => boolean;
  getExecutionHint?: (ctx: {
    providerId: string;
    modelId: string | null;
  }) => string | null;
}

function getBaseProviderCapabilities(
  prov: DiscoveredProviderInfo,
): ProviderCapabilityId[] {
  if (Array.isArray(prov.capabilities) && prov.capabilities.length > 0) {
    return prov.capabilities;
  }
  return deriveProviderCapabilities({
    id: prov.id,
    supportsHttpMcp: prov.supportsHttpMcp,
    supportsStdioMcp: prov.supportsStdioMcp,
    supportsImagePrompt: prov.supportsImagePrompt,
    supportsEffort: prov.supportsEffort,
    models: prov.models,
    failoverProfile: resolveProviderFailoverProfile(undefined, prov.id),
  });
}

function matchesProvider(
  source: Pick<ImageGenCapabilityProvider, "kind" | "providerIds">,
  prov: Pick<DiscoveredProviderInfo, "id" | "available">,
  baseCaps: ReadonlyArray<ProviderCapabilityId>,
): boolean {
  if (!prov.available) return false;
  if (source.providerIds && source.providerIds.length > 0) {
    return source.providerIds.includes(prov.id);
  }
  if (source.kind === "plugin_mcp") {
    return baseCaps.includes("mcp_tools");
  }
  if (source.kind === "plugin_cli") {
    return baseCaps.includes("workspace_edit");
  }
  return true;
}

function safeIsAvailable(provider: ImageGenCapabilityProvider): boolean {
  try {
    return Boolean(provider.isAvailable());
  } catch {
    return false;
  }
}

function safeExecutionHint(
  provider: ImageGenCapabilityProvider,
  providerId: string,
  modelId: string | null,
): string | null {
  if (!provider.getExecutionHint) return null;
  try {
    const raw = provider.getExecutionHint({ providerId, modelId });
    return typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 400) : null;
  } catch {
    return null;
  }
}

function buildBuiltinAcpImageGenLabel(
  prov: Pick<DiscoveredProviderInfo, "id" | "displayName">,
): string {
  if (prov.id === "antigravity") {
    return "Antigravity 内置生图工具";
  }
  return `${prov.displayName} 内置生图工具`;
}

/**
 * 生图能力源注册表：
 * - 统一管理动态注册的插件 MCP / 插件 CLI / 自定义生图能力源；
 * - 仅在真实可用时把 `native_image_gen` 并入对应可用 CLI Provider（非破坏性浅拷贝）；
 * - 动态汇总 ACP 自带 `native_image_gen` 能力源摘要，绝不伪造不存在的外部 API。
 */
export class ImageGenCapabilityRegistry {
  private readonly providers = new Map<string, ImageGenCapabilityProvider>();

  register(provider: ImageGenCapabilityProvider): () => void {
    const id = provider.id.trim();
    if (!id) {
      throw new Error("ImageGenCapabilityProvider.id must not be empty");
    }
    this.providers.set(id, { ...provider, id });
    return () => {
      this.unregister(id);
    };
  }

  unregister(id: string): boolean {
    return this.providers.delete(id.trim());
  }

  listAll(): ImageGenCapabilityProvider[] {
    return Array.from(this.providers.values());
  }

  augmentProviders(
    providers: ReadonlyArray<DiscoveredProviderInfo>,
  ): DiscoveredProviderInfo[] {
    if (this.providers.size === 0) {
      return [...providers];
    }
    const active = this.listAll().filter((p) => safeIsAvailable(p));
    if (active.length === 0) {
      return [...providers];
    }
    return providers.map((prov) => {
      if (!prov.available) return prov;
      const baseCaps = getBaseProviderCapabilities(prov);
      if (baseCaps.includes("native_image_gen")) {
        return prov;
      }
      const matched = active.some((src) => matchesProvider(src, prov, baseCaps));
      if (!matched) {
        return prov;
      }
      return {
        ...prov,
        capabilities: [...baseCaps, "native_image_gen"],
      };
    });
  }

  listSummaries(
    providers?: ReadonlyArray<DiscoveredProviderInfo>,
  ): ImageGenSourceSummary[] {
    const out: ImageGenSourceSummary[] = [];
    const registeredTargets = new Set<string>();

    for (const src of this.providers.values()) {
      const available = safeIsAvailable(src);
      const hint = safeExecutionHint(src, src.providerIds?.[0] ?? "", null);
      const summary: ImageGenSourceSummary = {
        id: src.id,
        label: src.label,
        kind: src.kind,
        ...(src.providerIds && src.providerIds.length > 0
          ? { providerIds: [...src.providerIds] }
          : {}),
        available,
        ...(hint ? { toolHint: hint } : {}),
      };
      out.push(summary);
      if (src.kind === "acp_builtin_tool") {
        for (const pid of src.providerIds ?? []) {
          registeredTargets.add(pid);
        }
      }
    }

    for (const prov of providers ?? []) {
      const baseCaps = getBaseProviderCapabilities(prov);
      if (!baseCaps.includes("native_image_gen")) continue;
      if (registeredTargets.has(prov.id)) continue;
      const id = `acp:${prov.id}:native_image_gen`;
      if (out.some((item) => item.id === id)) continue;
      out.push({
        id,
        label: buildBuiltinAcpImageGenLabel(prov),
        kind: "acp_builtin_tool",
        providerIds: [prov.id],
        available: prov.available,
      });
    }

    return out;
  }

  listActiveSourcesForProvider(
    providerId: string,
    provider?: Pick<
      DiscoveredProviderInfo,
      "id" | "displayName" | "available" | "capabilities"
    > &
      Partial<DiscoveredProviderInfo>,
  ): ImageGenSourceSummary[] {
    const out: ImageGenSourceSummary[] = [];
    const provObj: DiscoveredProviderInfo | null = provider
      ? {
          id: provider.id,
          displayName: provider.displayName,
          available: provider.available,
          resolvedPath: provider.resolvedPath ?? null,
          version: provider.version ?? null,
          supportsHttpMcp: provider.supportsHttpMcp ?? true,
          supportsStdioMcp: provider.supportsStdioMcp ?? true,
          supportsImagePrompt: provider.supportsImagePrompt,
          supportsEffort: provider.supportsEffort,
          capabilities: provider.capabilities,
          models: provider.models,
        }
      : null;
    const baseCaps = provObj
      ? getBaseProviderCapabilities(provObj)
      : (["mcp_tools", "workspace_edit"] as ProviderCapabilityId[]);

    let hasBuiltinRegistered = false;
    for (const src of this.providers.values()) {
      if (!safeIsAvailable(src)) continue;
      const syntheticProv = provObj ?? {
        id: providerId,
        displayName: providerId,
        available: true,
      };
      if (!matchesProvider(src, syntheticProv, baseCaps)) continue;
      if (src.kind === "acp_builtin_tool") {
        hasBuiltinRegistered = true;
      }
      const hint = safeExecutionHint(src, providerId, null);
      out.push({
        id: src.id,
        label: src.label,
        kind: src.kind,
        ...(src.providerIds && src.providerIds.length > 0
          ? { providerIds: [...src.providerIds] }
          : {}),
        available: true,
        ...(hint ? { toolHint: hint } : {}),
      });
    }

    if (
      !hasBuiltinRegistered &&
      provObj?.available &&
      baseCaps.includes("native_image_gen")
    ) {
      out.push({
        id: `acp:${provObj.id}:native_image_gen`,
        label: buildBuiltinAcpImageGenLabel(provObj),
        kind: "acp_builtin_tool",
        providerIds: [provObj.id],
        available: true,
      });
    }

    return out;
  }

  getExecutionHintsForProvider(
    providerId: string,
    modelId: string | null,
    provider?: DiscoveredProviderInfo,
  ): string[] {
    const out: string[] = [];
    const baseCaps = provider
      ? getBaseProviderCapabilities(provider)
      : (["mcp_tools", "workspace_edit"] as ProviderCapabilityId[]);
    const syntheticProv = provider ?? {
      id: providerId,
      available: true,
    };
    for (const src of this.providers.values()) {
      if (!safeIsAvailable(src)) continue;
      if (!matchesProvider(src, syntheticProv, baseCaps)) continue;
      const hint = safeExecutionHint(src, providerId, modelId);
      if (hint && !out.includes(hint)) {
        out.push(hint);
      }
    }
    return out;
  }
}

/** 仅用于 image_create 或要求 image_generation 能力的工单：向 Worker 注入明确的生图执行契约 */
export function buildImageGenExecutionContractPrompt(input: {
  activityId?: DispatchActivityId | null;
  requiredCapabilities?: ReadonlyArray<ModelCapabilityId>;
  providerId: string;
  providerDisplayName?: string;
  modelId: string | null;
  decision?: DispatchDecisionRecord | null;
  activeSources?: ReadonlyArray<ImageGenSourceSummary>;
  executionHints?: ReadonlyArray<string>;
}): string {
  const isImageTask =
    input.activityId === "image_create" ||
    Boolean(input.requiredCapabilities?.includes("image_generation")) ||
    Boolean(input.decision?.effectiveRequirement.requiredCapabilities.includes("image_generation"));
  if (!isImageTask) {
    return "";
  }

  const sources = (input.activeSources ?? []).filter((s) => s.available);
  const explicitVia =
    input.decision?.selected?.imageGenVia ??
    (input.decision?.selected?.viaImageTool !== undefined
      ? input.decision.selected.viaImageTool
        ? "cli_tool"
        : "native_model"
      : null);
  const via: "native_model" | "cli_tool" =
    explicitVia ?? (sources.length > 0 ? "cli_tool" : "native_model");

  const sourceLabel =
    input.decision?.selected?.imageGenSource?.trim() ||
    (via === "cli_tool"
      ? sources[0]?.label ||
        (input.providerId === "antigravity"
          ? "Antigravity 内置生图工具"
          : `${input.providerDisplayName || input.providerId} 生图工具`)
      : "原生生图模型");

  const lines = [
    "## 图像生成执行契约（image_create）",
    `- 已选执行通道：\`${input.providerId}\`${input.modelId ? ` / \`${input.modelId}\`` : ""}（via=\`${via}\` · ${via === "cli_tool" ? "CLI / 托管生图工具" : "原生生图模型"} · 来源：${sourceLabel}）`,
  ];

  if (sources.length > 0) {
    lines.push(
      `- 当前可用生图能力源：${sources.map((s) => `${s.label} (${s.kind})`).join("、")}`,
    );
  }

  const hints = (input.executionHints ?? []).map((h) => h.trim()).filter(Boolean);
  for (const hint of hints) {
    lines.push(`- 工具调用提示：${hint}`);
  }
  if (hints.length === 0 && via === "cli_tool") {
    if (input.providerId === "antigravity") {
      lines.push(
        "- 工具调用提示：请直接调用当前 CLI 会话内置的图像生成工具产出真实位图资产，并核对输出文件路径与透明通道/构图。",
      );
    } else {
      lines.push(
        "- 工具调用提示：请优先调用当前会话已挂载的生图 MCP / 插件 CLI 工具生成真实图像文件。",
      );
    }
  } else if (via === "native_model") {
    lines.push(
      "- 工具调用提示：当前模型具备原生 `image_generation` 能力，请直接输出目标位图资产并保存到项目约定资产目录。",
    );
  }

  lines.push(
    "- 交付与止损要求：生成后将 PNG/WebP 文件写入项目约定资产目录并校验尺寸、透明背景与画风一致性；若遇到额度耗尽、限流或工具不可用，请如实调用 `worker_report(state='failed', summary=...)` 触发冷却与容灾回退，**严禁**输出纯文本或 ASCII 字符画假装已完成生图；若全部生图通道均不可用，请在汇报中明确建议是否降级为程序化 SVG/Canvas 占位。",
  );

  return lines.join("\n");
}

/** 仅用于要求 video_generation 能力的工单：向 Worker 注入明确的视频生成执行契约（Decision #1 Option A） */
export function buildVideoGenExecutionContractPrompt(input: {
  requiredCapabilities?: ReadonlyArray<ModelCapabilityId>;
  providerId: string;
  providerDisplayName?: string;
  modelId: string | null;
  decision?: DispatchDecisionRecord | null;
  executionHints?: ReadonlyArray<string>;
}): string {
  const isVideoTask =
    Boolean(input.requiredCapabilities?.includes("video_generation")) ||
    Boolean(
      input.decision?.effectiveRequirement.requiredCapabilities.includes("video_generation"),
    );
  if (!isVideoTask) {
    return "";
  }

  const via: "native_model" | "cli_tool" =
    input.decision?.selected?.videoGenVia ?? "native_model";
  const sourceLabel =
    input.decision?.selected?.videoGenSource?.trim() ||
    (via === "cli_tool"
      ? `${input.providerDisplayName || input.providerId} 视频工具`
      : "原生生视频模型");

  const lines = [
    "## 视频生成执行契约（video_generation）",
    `- 已选执行通道：\`${input.providerId}\`${input.modelId ? ` / \`${input.modelId}\`` : ""}（via=\`${via}\` · ${via === "cli_tool" ? "CLI / 托管视频工具" : "原生生视频模型"} · 来源：${sourceLabel}）`,
  ];
  const hints = (input.executionHints ?? []).map((h) => h.trim()).filter(Boolean);
  for (const hint of hints) {
    lines.push(`- 工具调用提示：${hint}`);
  }
  if (hints.length === 0) {
    lines.push(
      via === "cli_tool"
        ? "- 工具调用提示：请调用当前 CLI 会话已挂载的视频生成工具产出真实视频文件（MP4/WebM），并核对时长、分辨率与输出路径。"
        : "- 工具调用提示：当前模型具备原生 `video_generation` 能力，请直接输出目标视频资产并保存到项目约定资产目录。",
    );
  }
  lines.push(
    "- 交付与止损要求：生成后将 MP4/WebM 文件写入项目约定资产目录并校验可播放性；若遇到额度耗尽、限流或工具不可用，请如实调用 `worker_report(state='failed', summary=...)` 触发冷却与容灾回退，**严禁**伪造占位文本假装已完成视频生成。",
  );
  return lines.join("\n");
}
