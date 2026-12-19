import { useMemo, type ReactNode, type Ref } from "react";
import type { DiscoveredProviderModel } from "../../lib/api";
import type { StudioSelectOptionOrGroup } from "../../lib/select-controls";
import type { HelpTipContent } from "../../lib/ui-help-copy";
import { StudioHelpTip } from "../ui/StudioHelpTip";
import { StudioSelect } from "../ui/StudioSelect";

const POOL_GROUP_LABELS: Record<string, string> = {
  "google-ai-plan": "Google AI Plan",
  "opencode-go": "OpenCode Go",
  opencode: "OpenCode",
};

function formatPoolGroupLabel(prefix: string): string {
  const mapped = POOL_GROUP_LABELS[prefix.toLowerCase()];
  if (mapped) return mapped;
  return prefix
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatOptionName(
  model: DiscoveredProviderModel,
  groupPrefix: string | null,
): string {
  const rawName = (model.name || model.id).trim();
  if (!groupPrefix) return rawName;
  const slashIdx = rawName.indexOf(" / ");
  if (slashIdx > 0) {
    return rawName.slice(slashIdx + 3).trim() || rawName;
  }
  return rawName;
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
      <div className="flex items-center justify-between gap-3 px-0.5 min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="min-w-0 truncate text-[13px] font-semibold tracking-[-0.01em] text-[var(--gs-text-strong)]">
            {title}
          </h2>
          {renderInlineHelp(help, helpTestId)}
        </div>
        {right && <div className="flex items-center gap-2 shrink-0 max-w-full">{right}</div>}
      </div>
      {bare ? (
        children
      ) : (
        <div
          className={`gs-settings-list transition ${
            highlighted ? "!border-[var(--gs-accent)]" : ""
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
        <div className="inline-flex flex-wrap items-center gap-1.5 font-medium text-[var(--gs-text)] break-words">
          <span>{label}</span>
          {renderInlineHelp(help, helpTestId)}
        </div>
        {hint && (
          <div className="mt-0.5 text-[11px] gs-text-muted leading-snug break-words">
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
      className={`gs-switch-control inline-flex items-center gap-2 select-none ${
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
        className="sr-only"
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
  disabled?: boolean;
  testId?: string;
  ariaLabel?: string;
  className?: string;
  size?: "sm" | "md";
}) {
  const trimmedValue = value.trim();

  const selectOptions = useMemo<StudioSelectOptionOrGroup[]>(() => {
    const grouped = new Map<string, DiscoveredProviderModel[]>();
    const flat: DiscoveredProviderModel[] = [];

    for (const model of models) {
      const slashIdx = model.id.indexOf("/");
      if (slashIdx > 0) {
        const prefix = model.id.slice(0, slashIdx);
        const list = grouped.get(prefix) ?? [];
        list.push(model);
        grouped.set(prefix, list);
      } else {
        flat.push(model);
      }
    }

    const items: StudioSelectOptionOrGroup[] = [
      { value: "", label: emptyLabel },
      ...flat.map((m) => ({
        value: m.id,
        label: formatOptionName(m, null),
      })),
    ];

    for (const [prefix, list] of grouped.entries()) {
      items.push({
        label: formatPoolGroupLabel(prefix),
        options: list.map((m) => ({
          value: m.id,
          label: formatOptionName(m, prefix),
        })),
      });
    }

    return items;
  }, [models, emptyLabel]);

  return (
    <StudioSelect
      testId={testId}
      ariaLabel={ariaLabel}
      value={trimmedValue}
      disabled={disabled}
      onChange={onChange}
      options={selectOptions}
      preserveUnknownValue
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
