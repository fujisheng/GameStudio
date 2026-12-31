import { useMemo } from "react";
import { parseFidelityMandate, type MandateFidelityMetadata } from "@gamestudio/protocol";
import { extractHumanReadableMandate } from "../lib/mandate-sanitizer";
import { splitPlainProseParagraphs } from "../lib/worker-prose";
import { MarkdownContent } from "./MarkdownContent";

export interface FidelityMandateViewProps {
  rawText: string;
  producerVerbatim?: string | null;
  coordinatorSummary?: string | null;
  mandateFidelity?: MandateFidelityMetadata | null;
  variant?: "stream" | "inspector";
  projectId?: string | null;
  excludeText?: string | null;
}

export function FidelityMandateView({
  rawText,
  producerVerbatim,
  coordinatorSummary,
  mandateFidelity,
  variant = "stream",
  projectId,
  excludeText,
}: FidelityMandateViewProps) {
  const parsed = useMemo(() => parseFidelityMandate(rawText), [rawText]);

  const effectiveVerbatim =
    producerVerbatim?.trim() || parsed.producerVerbatim || null;
  const effectiveSummary =
    coordinatorSummary?.trim() || parsed.coordinatorSummary || null;
  const effectiveNotices = useMemo(() => {
    const fromMeta =
      mandateFidelity?.issues
        ?.filter((issue) => issue.severity === "warn")
        .map((issue) => issue.reason) ?? [];
    const combined = fromMeta.length > 0 ? fromMeta : parsed.fidelityNotices;
    return Array.from(new Set(combined.map((n) => n.trim()).filter(Boolean)));
  }, [mandateFidelity, parsed.fidelityNotices]);

  const sanitizedFallback = useMemo(
    () => extractHumanReadableMandate(rawText, { excludeText }),
    [excludeText, rawText],
  );

  const isStructured = Boolean(effectiveVerbatim);

  if (!isStructured) {
    if (!sanitizedFallback) {
      return null;
    }
    if (variant === "inspector") {
      return (
        <MarkdownContent
          content={sanitizedFallback}
          className="gs-wiki-prose text-xs"
          context={projectId ? { surface: "report", projectId } : undefined}
        />
      );
    }
    return (
      <div className="space-y-1.5">
        {splitPlainProseParagraphs(sanitizedFallback).map((para, idx) => (
          <p key={idx} className="whitespace-pre-wrap">
            {para}
          </p>
        ))}
      </div>
    );
  }

  const isAttach = parsed.kind === "attach";
  const verbatimTitle = isAttach ? "制作人补充原话" : "制作人原话";
  const summaryTitle = isAttach ? "总控调度备注" : "总控调度理解";

  return (
    <div className="space-y-2.5 text-[12px] leading-relaxed">
      <section data-testid="mandate-producer-verbatim" className="space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-[var(--foreground,var(--gs-text))]">
            {verbatimTitle}
          </span>
          <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
            · 权威原文
          </span>
        </div>
        <div className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))]/55 px-2.5 py-2 text-[var(--foreground,var(--gs-text))] whitespace-pre-wrap break-words">
          {effectiveVerbatim}
        </div>
      </section>

      {effectiveSummary && (
        <section
          data-testid="mandate-coordinator-summary"
          className="space-y-1 pt-1.5 gs-hairline-t"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
              {summaryTitle}
            </span>
            <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              辅助整理 · 冲突时以原话为准
            </span>
          </div>
          {variant === "inspector" ? (
            <MarkdownContent
              content={effectiveSummary}
              className="gs-wiki-prose text-xs text-[var(--muted-foreground,var(--gs-text-secondary))]"
              context={projectId ? { surface: "report", projectId } : undefined}
            />
          ) : (
            <div className="space-y-1 text-[var(--muted-foreground,var(--gs-text-secondary))]">
              {splitPlainProseParagraphs(effectiveSummary).map((para, idx) => (
                <p key={idx} className="whitespace-pre-wrap break-words">
                  {para}
                </p>
              ))}
            </div>
          )}
        </section>
      )}

      {effectiveNotices.length > 0 && (
        <section
          data-testid="mandate-fidelity-notice"
          className="rounded-[8px] bg-[var(--warning-soft,var(--gs-warning-soft))] px-2.5 py-1.5 text-[11px] text-[var(--warning,var(--gs-warning))] space-y-0.5"
        >
          {effectiveNotices.map((notice, idx) => (
            <p key={idx} className="whitespace-pre-wrap break-words">
              保真提醒：{notice}
            </p>
          ))}
        </section>
      )}
    </div>
  );
}
