import type {
  BuiltinModelCapability,
  ModelCapabilityId,
  ModelTier,
} from "@gamestudio/protocol";

export const MODEL_CAPABILITY_SHORT_LABELS: Readonly<
  Record<BuiltinModelCapability, string>
> = {
  text: "文本",
  reasoning: "推理",
  coding: "编码",
  vision: "视觉",
  image_generation: "生图",
  video_generation: "生视频",
  tool_calling: "工具",
  long_context: "长文本",
  fast_low_cost: "轻量",
};

export const MODEL_TIER_LABELS: Readonly<Record<ModelTier, string>> = {
  high: "高阶",
  medium: "主力",
  low: "轻量",
  free: "免费",
};

export function getModelCapabilityShortLabel(cap: ModelCapabilityId): string {
  if (cap in MODEL_CAPABILITY_SHORT_LABELS) {
    return MODEL_CAPABILITY_SHORT_LABELS[cap as BuiltinModelCapability];
  }
  return cap.replace(/^(?:ext|custom):/i, "");
}

export function hasVisionModelHint(
  modelId: string,
  probedCapabilities?: ReadonlyArray<string>,
): boolean {
  if (probedCapabilities?.includes("vision")) return true;
  if (/deepseek|free|big-pickle/i.test(modelId)) return false;
  return /gemini|claude|gpt-4o|gpt-4\.1|gpt-5|o[134]|codex|qwen.*(?:vl|vision)|qvq|glm[-_.]?\d+(?:\.\d+)?v\b|glm.*vision|imagen|gpt-image/i.test(
    modelId,
  );
}
