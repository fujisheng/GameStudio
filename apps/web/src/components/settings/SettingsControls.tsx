import { useMemo, type ReactNode, type Ref } from "react";
import {
  isModelFreeTier,
  parseModelDisplayMeta,
  type DiscoveredModelEffortOption,
} from "@gamestudio/protocol";
import type { DiscoveredProviderModel } from "../../lib/api";
import type { StudioSelectOptionOrGroup } from "../../lib/select-controls";
import type { HelpTipContent } from "../../lib/ui-help-copy";
import { StudioHelpTip } from "../ui/StudioHelpTip";
import { StudioSelect } from "../ui/StudioSelect";

const VARIANT_EFFORT_SUFFIX_RE = /(?:^|[-_:])(none|off|minimal|low|medium|med|balanced|high|xhigh|extra|max)$/i;

/**
 * 洁净化基础模型列表（前端二次防御）：
 * 若第三方或旧缓存仍混入 `gemini-4-neon-high` / `Gemini Neon (High)` 等档位笛卡尔积条目
 * 且列表内已存在对应的基础模型 `gemini-4-neon`，则自动剔除重复变体，保证模型栏只呈现原本模型名。
 */
export function sanitizeCleanBaseModels(
  models: ReadonlyArray<DiscoveredProviderModel>,
): DiscoveredProviderModel[] {
  if (models.length <= 1) return [...models];
  const byLowerId = new Map<string, DiscoveredProviderModel>();
  for (const m of models) {
    byLowerId.set(m.id.toLowerCase(), m);
  }

  const out: DiscoveredProviderModel[] = [];
  for (const m of models) {
    const rawName = (m.name || "").trim();
    const parenMatch = /\((none|off|minimal|low|medium|med|balanced|high|xhigh|extra|max)\)\s*$/i.exec(
      rawName,
    );
    const idSuffixMatch = VARIANT_EFFORT_SUFFIX_RE.exec(m.id);
    if (parenMatch || idSuffixMatch) {
      const candidateBaseId = idSuffixMatch
        ? m.id.slice(0, m.id.length - idSuffixMatch[0].length).trim()
        : "";
      const baseMatched = candidateBaseId
        ? byLowerId.get(candidateBaseId.toLowerCase())
        : undefined;
      if (baseMatched && baseMatched.id !== m.id) {
        continue;
      }
    }
    out.push(m);
  }
  return out;
}

function resolveModelCleanMeta(model: DiscoveredProviderModel): {
  displayName: string;
  group: string | null;
} {
  const parsed = parseModelDisplayMeta(model.id, model.name);
  return {
    displayName: model.displayName?.trim() || parsed.displayName,
    group: model.group !== undefined ? model.group : parsed.group,
  };
}

function renderInlineHelp(help?: HelpTipContent | string, testId?: string) {
  if (!help) return null;
  const resolved = typeof help === "string" ? { body: help } : help;
  return (
    <StudioHelpTip
      title={resolved.title}
      content={resolved.body}
      placement="right"
      testId={testId}
    />
  );
}

export function SettingsSection({
  id,
  sectionRef,
  testId,
  title,
  help,
  helpTestId,
  right,
  bare = false,
  highlighted = false,
  children,
}: {
  id?: string;
  sectionRef?: Ref<HTMLElement>;
  testId?: string;
  title: ReactNode;
  help?: HelpTipContent | string;
  helpTestId?: string;
  right?: ReactNode;
  bare?: boolean;
  highlighted?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      ref={sectionRef}
      id={id}
      data-testid={testId}
      className="space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-0.5 min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="min-w-0 truncate text-[13px] font-semibold tracking-[-0.01em] text-[var(--foreground,var(--gs-text-strong))]">
            {title}
          </h2>
          {renderInlineHelp(help, helpTestId)}
        </div>
        {right && <div className="flex flex-wrap items-center justify-end gap-2 shrink-0 max-w-full ml-auto">{right}</div>}
      </div>
      {bare ? (
        children
      ) : (
        <div
          data-highlighted={highlighted ? "true" : undefined}
          className={`gs-settings-list gs-squircle transition ${
            highlighted ? "!border-[var(--brand,var(--gs-accent))]" : ""
          }`}
        >
          {children}
        </div>
      )}
    </section>
  );
}

export function SettingsRow({
  label,
  hint,
  help,
  helpTestId,
  testId,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  help?: HelpTipContent | string;
  helpTestId?: string;
  testId?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-testid={testId}
      className={`${className ?? "flex"} flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3.5 py-2.5 sm:px-4 sm:py-3 text-xs min-w-0`}
    >
      <div className="min-w-0 flex-1">
        <div className="inline-flex flex-wrap items-center gap-1.5 text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text))] break-words">
          <span>{label}</span>
          {renderInlineHelp(help, helpTestId)}
        </div>
        {hint && (
          <div className="mt-0.5 text-[12px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))] break-words">
            {hint}
          </div>
        )}
      </div>
      <span className="flex flex-wrap items-center justify-end gap-2 min-w-0 max-w-full">
        {children}
      </span>
    </div>
  );
}

export function SettingsSwitch({
  checked,
  disabled = false,
  onChange,
  testId,
  ariaLabel,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  testId?: string;
  ariaLabel?: string;
  label?: string;
}) {
  return (
    <label
      className={`gs-switch-control relative inline-flex items-center gap-2 select-none ${
        disabled ? "opacity-55 cursor-not-allowed" : "cursor-pointer"
      }`}
    >
      <input
        type="checkbox"
        data-testid={testId}
        aria-label={ariaLabel}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only top-0 left-0"
      />
      {label && <span className="text-[11px] gs-text-muted">{label}</span>}
      <span
        className="gs-switch-track"
        data-checked={checked ? "true" : "false"}
        aria-hidden="true"
      >
        <span className="gs-switch-thumb" />
      </span>
    </label>
  );
}

export function ModelSelect({
  value,
  onChange,
  models,
  emptyLabel,
  defaultModelHint,
  disabled = false,
  testId,
  ariaLabel,
  className = "",
  size = "md",
}: {
  value: string;
  onChange: (nextModelId: string) => void;
  models: DiscoveredProviderModel[];
  emptyLabel: string;
  defaultModelHint?: string | null;
  disabled?: boolean;
  testId?: string;
  ariaLabel?: string;
  className?: string;
  size?: "sm" | "md";
}) {
  const trimmedValue = value.trim();

  const cleanModels = useMemo(() => sanitizeCleanBaseModels(models), [models]);

  const selectOptions = useMemo<StudioSelectOptionOrGroup[]>(() => {
    const grouped = new Map<string, Array<{ model: DiscoveredProviderModel; displayName: string; group: string }>>();
    const flat: Array<{ model: DiscoveredProviderModel; displayName: string }> = [];

    for (const model of cleanModels) {
      const meta = resolveModelCleanMeta(model);
      if (meta.group) {
        const list = grouped.get(meta.group) ?? [];
        list.push({ model, displayName: meta.displayName, group: meta.group });
        grouped.set(meta.group, list);
      } else {
        flat.push({ model, displayName: meta.displayName });
      }
    }

    const toOption = (model: DiscoveredProviderModel, displayName: string, groupLabel: string | null) => {
      const isFree = isModelFreeTier(model.id);
      const effortCount = model.supportedEfforts?.length ?? 0;
      const nameAlreadyMarksFree = /\bfree\b/i.test(displayName);
      const badge =
        isFree && !nameAlreadyMarksFree
          ? "Free"
          : effortCount > 0
            ? `${effortCount} 级强度`
            : undefined;
      return {
        value: model.id,
        label: displayName,
        badge,
        keywords: `${model.id} ${model.name} ${groupLabel ?? ""}`.trim(),
      };
    };

    const items: StudioSelectOptionOrGroup[] = [
      {
        value: "",
        label: emptyLabel,
        hint: defaultModelHint?.trim() || undefined,
      },
      ...flat.map((item) => toOption(item.model, item.displayName, null)),
    ];

    for (const [groupLabel, list] of grouped.entries()) {
      items.push({
        label: list.length >= 2 ? `${groupLabel} · ${list.length}` : groupLabel,
        options: list.map((item) =>
          toOption(item.model, item.displayName, groupLabel),
        ),
      });
    }

    return items;
  }, [cleanModels, emptyLabel, defaultModelHint]);

  return (
    <StudioSelect
      testId={testId}
      ariaLabel={ariaLabel}
      value={trimmedValue}
      disabled={disabled}
      onChange={onChange}
      options={selectOptions}
      preserveUnknownValue
      searchable={cleanModels.length >= 8}
      searchPlaceholder="搜索模型名称或渠道…"
      preferredMenuWidth={300}
      size={size}
      className={className}
    />
  );
}

function resolveRawEffortLabel(value: string, name?: string | null): string {
  const cleanName = typeof name === "string" ? name.trim() : "";
  return cleanName || value.trim();
}

/** 独立推理强度（effort / thought_level）选择器：随当前 CLI 与模型实时联动 */
export function ModelEffortSelect({
  value,
  onChange,
  supportedEfforts,
  defaultEffort,
  emptyLabel = "默认",
  unsupportedLabel = "无强度",
  isModelExplicitlyUnsupported = false,
  disabled = false,
  testId,
  ariaLabel,
  className = "",
  size = "md",
}: {
  value: string;
  onChange: (nextEffort: string) => void;
  supportedEfforts?: ReadonlyArray<DiscoveredModelEffortOption>;
  defaultEffort?: string | null;
  emptyLabel?: string;
  unsupportedLabel?: string;
  isModelExplicitlyUnsupported?: boolean;
  disabled?: boolean;
  testId?: string;
  ariaLabel?: string;
  className?: string;
  size?: "sm" | "md";
}) {
  const trimmedValue = value.trim();
  const hasEfforts = Boolean(supportedEfforts && supportedEfforts.length > 0);
  const effectiveDisabled =
    disabled || (isModelExplicitlyUnsupported && !hasEfforts && !trimmedValue);

  const defaultEffortLabel = useMemo(() => {
    const cleanDefault = defaultEffort?.trim();
    if (!cleanDefault || !hasEfforts) return null;
    const matched = supportedEfforts?.find(
      (opt) => opt.value.toLowerCase() === cleanDefault.toLowerCase(),
    );
    return resolveRawEffortLabel(cleanDefault, matched?.name);
  }, [defaultEffort, hasEfforts, supportedEfforts]);

  const selectOptions = useMemo<StudioSelectOptionOrGroup[]>(() => {
    if (isModelExplicitlyUnsupported && !hasEfforts && !trimmedValue) {
      return [{ value: "", label: unsupportedLabel, disabled: true }];
    }
    const items: StudioSelectOptionOrGroup[] = [
      {
        value: "",
        label: emptyLabel,
        hint: defaultEffortLabel || undefined,
      },
    ];
    for (const opt of supportedEfforts ?? []) {
      const label = resolveRawEffortLabel(opt.value, opt.name);
      items.push({
        value: opt.value,
        label,
        keywords: `${opt.value} ${opt.name}`.trim(),
      });
    }
    return items;
  }, [
    defaultEffortLabel,
    emptyLabel,
    hasEfforts,
    isModelExplicitlyUnsupported,
    supportedEfforts,
    trimmedValue,
    unsupportedLabel,
  ]);

  return (
    <StudioSelect
      testId={testId}
      ariaLabel={ariaLabel}
      value={trimmedValue}
      disabled={effectiveDisabled}
      onChange={onChange}
      options={selectOptions}
      preserveUnknownValue
      triggerMeta={
        !trimmedValue && defaultEffortLabel ? `· ${defaultEffortLabel}` : undefined
      }
      title={
        isModelExplicitlyUnsupported && !hasEfforts
          ? "当前模型不支持推理强度调节"
          : undefined
      }
      preferredMenuWidth={148}
      size={size}
      className={className}
    />
  );
}

export function NumberOptionSelect({
  value,
  onChange,
  options,
  disabled = false,
  testId,
  ariaLabel,
  className = "",
  size = "md",
}: {
  value: number;
  onChange: (nextValue: number) => void;
  options: ReadonlyArray<{ value: number; label: string }>;
  disabled?: boolean;
  testId?: string;
  ariaLabel?: string;
  className?: string;
  size?: "sm" | "md";
}) {
  const selectOptions = useMemo<StudioSelectOptionOrGroup[]>(
    () =>
      options.map((opt) => ({
        value: String(opt.value),
        label: opt.label,
      })),
    [options],
  );

  return (
    <StudioSelect
      testId={testId}
      ariaLabel={ariaLabel}
      value={String(value)}
      disabled={disabled}
      onChange={(next) => onChange(Number(next))}
      options={selectOptions}
      preserveUnknownValue
      tabularNums
      size={size}
      className={className}
    />
  );
}
