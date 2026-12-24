import type { CSSProperties, ReactNode } from "react";

/**
 * UI v3 骨架屏：`--gs-surface-subtle` 底色 + `motion-safe` 呼吸，全部 aria-hidden；
 * 用 `SkeletonGroup` 包裹以向读屏暴露「加载中」状态（aria-busy）。
 */
export type SkeletonVariant = "text" | "rect" | "circle";

export interface SkeletonProps {
  variant?: SkeletonVariant;
  width?: number | string;
  height?: number | string;
  className?: string;
  testId?: string;
}

function toCss(v: number | string | undefined): string | undefined {
  if (v === undefined) return undefined;
  return typeof v === "number" ? `${v}px` : v;
}

export function Skeleton({ variant = "text", width, height, className = "", testId }: SkeletonProps) {
  const style: CSSProperties = {
    width: toCss(width) ?? (variant === "circle" ? "28px" : "100%"),
    height: toCss(height) ?? (variant === "text" ? "10px" : variant === "circle" ? "28px" : "64px"),
  };
  const radius = variant === "circle" ? "rounded-full" : variant === "text" ? "rounded" : "rounded-[8px]";
  return (
    <span
      data-skeleton={variant}
      data-testid={testId}
      aria-hidden="true"
      className={`block shrink-0 bg-[var(--gs-surface-subtle)] motion-safe:animate-pulse ${radius} ${className}`.trim()}
      style={style}
    />
  );
}

export interface SkeletonTextProps {
  lines?: number;
  /** 末行宽度，默认 60%。 */
  lastLineWidth?: string;
  gap?: number;
  className?: string;
}

export function SkeletonText({ lines = 3, lastLineWidth = "60%", gap = 8, className = "" }: SkeletonTextProps) {
  const count = Math.max(1, Math.floor(lines));
  return (
    <div className={`flex min-w-0 flex-col ${className}`.trim()} style={{ gap: `${gap}px` }} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} variant="text" width={i === count - 1 && count > 1 ? lastLineWidth : "100%"} />
      ))}
    </div>
  );
}

export interface SkeletonGroupProps {
  label?: string;
  children: ReactNode;
  className?: string;
  testId?: string;
}

/** 加载区容器：role="status" + aria-busy，读屏播报 label。 */
export function SkeletonGroup({ label = "加载中", children, className = "", testId }: SkeletonGroupProps) {
  return (
    <div role="status" aria-busy="true" data-testid={testId} className={`relative ${className}`.trim()}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
