import { useEffect, useMemo, useState } from "react";
import {
  CAPABILITY_OWNER_ROLE_META,
  type CapabilityRunResult,
  type ProjectEngineType,
  type Skill,
} from "@gamestudio/protocol";
import { api } from "../lib/api";
import { StudioIcon } from "./icons";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { StudioSelect } from "./ui/StudioSelect";
import { UI_HELP_COPY } from "../lib/ui-help-copy";

const ROLE_LABEL_MAP = Object.fromEntries(
  CAPABILITY_OWNER_ROLE_META.map((r) => [r.id, r.shortLabel]),
) as Record<string, string>;

export interface CapabilityCuiPaletteProps {
  skills: ReadonlyArray<Skill>;
  query: string;
  projectId?: string | null;
  projectEngine?: ProjectEngineType | null;
  onClose: () => void;
  onInsertPrompt: (text: string) => void;
  onRunResult: (result: CapabilityRunResult) => void;
}

export function CapabilityCuiPalette({
  skills,
  query,
  projectId,
  projectEngine,
  onClose,
  onInsertPrompt,
  onRunResult,
}: CapabilityCuiPaletteProps) {
  const [selectedSkill, setSelectedSkill] = useState<Skill | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paramValues, setParamValues] = useState<Record<string, string | number | boolean>>({});
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const slashSkills = useMemo(() => {
    const cleanQ = query.trim().toLowerCase().replace(/^\/+/, "");
    return skills
      .filter((s) => (!s.status || s.status === "active") && Boolean(s.cuiSpec?.slashCommand))
      .filter((s) => {
        if (projectEngine === "web" && s.engineRole === "unity_primary") return false;
        if (!cleanQ) return true;
        const slash = (s.cuiSpec?.slashCommand ?? "").toLowerCase();
        const aliases = (s.cuiSpec?.aliases ?? []).join(" ").toLowerCase();
        return (
          slash.includes(cleanQ) ||
          aliases.includes(cleanQ) ||
          s.name.toLowerCase().includes(cleanQ) ||
          s.slug.toLowerCase().includes(cleanQ)
        );
      })
      .sort((a, b) =>
        (a.cuiSpec?.slashCommand ?? "").localeCompare(b.cuiSpec?.slashCommand ?? ""),
      );
  }, [skills, query, projectEngine]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (selectedSkill) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        onClose();
        return;
      }
      if (slashSkills.length === 0) return;
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        setActiveIndex((idx) => (idx + 1) % slashSkills.length);
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        setActiveIndex((idx) => (idx - 1 + slashSkills.length) % slashSkills.length);
      } else if (ev.key === "Enter" && slashSkills[activeIndex]) {
        ev.preventDefault();
        handleSelectSkill(slashSkills[activeIndex]!);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, onClose, selectedSkill, slashSkills]);

  const handleSelectSkill = (sk: Skill) => {
    setSelectedSkill(sk);
    setErrorMsg(null);
    const defaults: Record<string, string | number | boolean> = {};
    const fields = sk.cuiSpec?.intakeCard?.fields ?? sk.cliSpec?.actions?.[0]?.params ?? [];
    for (const f of fields) {
      if (f.defaultValue !== undefined && f.defaultValue !== null) {
        defaults[f.name] = f.defaultValue;
      }
    }
    setParamValues(defaults);
  };

  const handleRunDirectly = async () => {
    if (!selectedSkill) return;
    const action = selectedSkill.cliSpec?.actions?.[0];
    if (!action) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      const res = await api.runCapabilityAction(selectedSkill.slug, {
        actionId: action.id,
        params: paramValues,
        projectId: projectId ?? undefined,
        approvedCost: false,
      });
      onRunResult(res.result);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "运行能力工具失败");
    } finally {
      setRunning(false);
    }
  };

  const handleInsertStructuredTurn = () => {
    if (!selectedSkill) return;
    const slash = selectedSkill.cuiSpec?.slashCommand ?? "";
    const pairs = Object.entries(paramValues)
      .filter(([, v]) => v !== "" && v !== undefined && v !== null)
      .map(([k, v]) => `${k}=${String(v)}`)
      .join(", ");
    onInsertPrompt(
      `${slash} 使用能力包「${selectedSkill.name}」执行任务${pairs ? ` [locked: ${pairs}]` : ""}`,
    );
    onClose();
  };

  if (selectedSkill) {
    const fields =
      selectedSkill.cuiSpec?.intakeCard?.fields ??
      selectedSkill.cliSpec?.actions?.[0]?.params ??
      [];
    const hasExecutableAction = Boolean(selectedSkill.cliSpec?.actions?.[0]);

    return (
      <div
        data-testid="cui-intake-card"
        className="mb-2.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3 space-y-2.5 text-xs"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 font-mono text-[10px]">
                {selectedSkill.cuiSpec?.slashCommand}
              </span>
              <span className="font-semibold text-[var(--gs-text)]">
                {selectedSkill.cuiSpec?.intakeCard?.title ?? selectedSkill.name}
              </span>
            </div>
            {selectedSkill.cuiSpec?.intakeCard?.description && (
              <p className="text-[11px] gs-text-muted mt-0.5">
                {selectedSkill.cuiSpec.intakeCard.description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSelectedSkill(null)}
            className="gs-icon-btn rounded-md p-1 gs-text-muted hover:text-[var(--gs-text)]"
            aria-label="返回指令列表"
          >
            <StudioIcon name="close" size="xs" />
          </button>
        </div>

        {fields.length > 0 && (
          <div className="grid gap-2 sm:grid-cols-2">
            {fields.map((f) => (
              <div key={f.name} className="space-y-1 text-[11px]">
                <span className="block gs-text-muted">{f.label}</span>
                {f.type === "enum" && f.options ? (
                  <StudioSelect
                    ariaLabel={f.label}
                    size="sm"
                    value={String(paramValues[f.name] ?? f.defaultValue ?? f.options[0] ?? "")}
                    onChange={(next) =>
                      setParamValues((prev) => ({ ...prev, [f.name]: next }))
                    }
                    className="w-full"
                    options={f.options.map((opt) => ({
                      value: opt,
                      label: opt,
                    }))}
                  />
                ) : f.type === "boolean" ? (
                  <input
                    type="checkbox"
                    aria-label={f.label}
                    checked={Boolean(paramValues[f.name] ?? f.defaultValue ?? false)}
                    onChange={(e) =>
                      setParamValues((prev) => ({ ...prev, [f.name]: e.target.checked }))
                    }
                    className="gs-checkbox"
                  />
                ) : (
                  <input
                    type={f.type === "number" ? "number" : "text"}
                    aria-label={f.label}
                    value={String(paramValues[f.name] ?? "")}
                    placeholder={f.placeholder ?? ""}
                    onChange={(e) =>
                      setParamValues((prev) => ({
                        ...prev,
                        [f.name]: f.type === "number" ? Number(e.target.value) : e.target.value,
                      }))
                    }
                    className="gs-input w-full rounded-lg border px-2 py-1 text-xs"
                  />
                )}
              </div>
            ))}
          </div>
        )}

        {errorMsg && (
          <div className="gs-callout gs-callout-danger rounded-lg px-2.5 py-1.5 text-[11px]">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={handleInsertStructuredTurn}
            className="gs-btn-ghost rounded-lg border border-[var(--gs-border)] px-2.5 py-1 text-[11px] font-medium"
          >
            填入对话指令
          </button>
          {hasExecutableAction && (
            <button
              type="button"
              data-testid="cui-intake-run-btn"
              disabled={running}
              onClick={() => void handleRunDirectly()}
              className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-semibold disabled:opacity-50"
            >
              <StudioIcon name={running ? "loader" : "play"} size="xs" spin={running} />
              <span>{running ? "执行工具中…" : "立即运行工具并预览"}</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="cui-slash-palette"
      className="gs-v3-slash-palette mb-2.5 rounded-xl p-2 space-y-1.5 text-xs"
    >
      <div className="flex items-center justify-between px-1.5">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--gs-text-strong)]">
          <span>能力指令 ({slashSkills.length})</span>
          <StudioHelpTip
            title={UI_HELP_COPY.cuiCommand.title}
            content={UI_HELP_COPY.cuiCommand.body}
          />
        </span>
        <button
          type="button"
          onClick={onClose}
          className="gs-icon-btn rounded p-0.5 gs-text-muted hover:text-[var(--gs-text)]"
          aria-label="关闭斜杠指令面板"
        >
          <StudioIcon name="close" size="xs" />
        </button>
      </div>
      {slashSkills.length === 0 ? (
        <div
          data-testid="cui-slash-empty"
          className="rounded-lg border border-dashed border-[var(--gs-border)] px-3 py-3 text-center text-[11px] gs-text-muted"
        >
          未匹配到对应斜杠能力指令
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 max-h-52 overflow-y-auto gs-scroll-pane">
          {slashSkills.map((sk, idx) => {
            const isActive = idx === activeIndex;
            return (
            <button
              key={sk.id}
              type="button"
              data-testid={`cui-slash-item-${sk.slug}`}
              data-active={isActive ? "true" : "false"}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => handleSelectSkill(sk)}
              className={`flex min-h-[44px] sm:min-h-0 items-start justify-between gap-2 rounded-lg border px-2.5 py-2 sm:py-1.5 text-left transition ${
                isActive
                  ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-hover)]"
                  : "border-[var(--gs-hairline)] bg-[var(--gs-surface)] hover:border-[var(--gs-border-strong)]"
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-mono font-semibold text-[11px] text-[var(--gs-text-strong)] shrink-0 whitespace-nowrap">
                    {sk.cuiSpec?.slashCommand}
                  </span>
                  <span className="text-[11px] font-medium text-[var(--gs-text)] truncate">
                    {sk.name}
                  </span>
                </div>
                <div className="text-[10px] gs-text-muted truncate mt-0.5">
                  {sk.promptLayers?.l0Summary || sk.description}
                </div>
              </div>
              {sk.ownerRole && (
                <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[9.5px] shrink-0">
                  {ROLE_LABEL_MAP[sk.ownerRole] ?? sk.ownerRole}
                </span>
              )}
            </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
