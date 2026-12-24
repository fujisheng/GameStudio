/**
 * UI v3 · 224 屏覆盖率门禁（plan §3.2 P0-C / §4.3）
 *
 * - docs/qa/ui-v3/screen-coverage.json 必须完整包含 224 个设计屏（Core 62 + Extended 162）。
 * - `currentPhase` 指示当前推进到的阶段；`phaseStatus` 为 `closed` 时当前阶段也纳入强制。
 *   规则：phase < currentPhase（以及 phaseStatus=closed 时 phase == currentPhase）的屏，
 *   status 必须 ∈ {implemented, degraded, merged}；P7 时等价于 224 屏全量强制。
 * - 任意屏若标记 degraded / merged，必须给出 gaps（api-gaps 编号）与 notes（原因 / 新入口）。
 * - implemented 必须带 evidence（截图路径或测试名）。
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const COVERAGE_PATH = path.join(REPO_ROOT, "docs/qa/ui-v3/screen-coverage.json");

const PHASES = ["P0", "P1", "P2", "P3", "P4", "P5", "P6", "P7"] as const;
type Phase = (typeof PHASES)[number];
const SCREEN_PHASES: ReadonlyArray<Phase> = ["P0", "P1", "P2", "P3", "P4", "P5", "P6"];
const STATUSES = ["planned", "in_progress", "implemented", "degraded", "merged"] as const;
type ScreenStatus = (typeof STATUSES)[number];
const DONE_STATUSES: ReadonlySet<ScreenStatus> = new Set(["implemented", "degraded", "merged"]);
const EXPECTED_PHASE_COUNTS: Record<string, number> = {
  P0: 1,
  P1: 7,
  P2: 11,
  P3: 12,
  P4: 35,
  P5: 61,
  P6: 97,
};
const REQUIRED_FIELDS = [
  "id",
  "title",
  "source",
  "category",
  "platform",
  "theme",
  "file",
  "phase",
  "type",
  "target",
  "gaps",
  "notes",
  "status",
  "evidence",
] as const;

interface CoverageScreen {
  id: string;
  title: string;
  source: "core" | "extended";
  category: string;
  platform: "desktop" | "mobile" | "flow" | string;
  theme: "dark" | "light" | string;
  file: string;
  phase: Phase;
  type: string;
  baseType?: string;
  target: string;
  gaps: string;
  notes: string;
  status: ScreenStatus;
  evidence: string | null;
}

interface CoverageDoc {
  schemaVersion: number;
  currentPhase: Phase;
  phaseStatus: "in_progress" | "closed";
  screens: CoverageScreen[];
}

function phaseIndex(phase: string): number {
  return PHASES.indexOf(phase as Phase);
}

/** 返回当前门禁下被强制要求完成的阶段集合。 */
export function enforcedPhases(currentPhase: Phase, phaseStatus: CoverageDoc["phaseStatus"]): Phase[] {
  const cur = phaseIndex(currentPhase);
  return SCREEN_PHASES.filter((p) => {
    const idx = phaseIndex(p);
    return idx < cur || (idx === cur && phaseStatus === "closed");
  });
}

/** 覆盖率门禁纯函数：返回违规说明列表（空数组 = 通过）。 */
export function collectCoverageViolations(doc: CoverageDoc): string[] {
  const violations: string[] = [];
  const enforced = new Set(enforcedPhases(doc.currentPhase, doc.phaseStatus));
  for (const s of doc.screens) {
    if ((s.status === "degraded" || s.status === "merged") && (!s.gaps?.trim() || !s.notes?.trim())) {
      violations.push(`${s.id}: ${s.status} requires non-empty gaps and notes`);
    }
    if (s.status === "implemented" && !(typeof s.evidence === "string" && s.evidence.trim())) {
      violations.push(`${s.id}: implemented requires evidence`);
    }
    if (enforced.has(s.phase) && !DONE_STATUSES.has(s.status)) {
      violations.push(`${s.id}: phase ${s.phase} <= gate ${doc.currentPhase} but status=${s.status}`);
    }
  }
  return violations;
}

function loadCoverage(): CoverageDoc {
  return JSON.parse(fs.readFileSync(COVERAGE_PATH, "utf8")) as CoverageDoc;
}

function findDesignDir(): string | null {
  const candidates = [
    process.env.GS_UI_V3_DESIGN_DIR,
    path.join(REPO_ROOT, "artifacts/ui-full-review-v3"),
    "/Volumes/FData/GameStudio/artifacts/ui-full-review-v3",
  ].filter((v): v is string => Boolean(v));
  return candidates.find((dir) => fs.existsSync(path.join(dir, "core"))) ?? null;
}

describe("UI v3 screen coverage manifest", () => {
  const doc = loadCoverage();

  it("declares schemaVersion, a valid currentPhase and phaseStatus", () => {
    expect(doc.schemaVersion).toBe(1);
    expect(PHASES).toContain(doc.currentPhase);
    expect(["in_progress", "closed"]).toContain(doc.phaseStatus);
    expect(doc.currentPhase).toBe("P7");
    expect(doc.phaseStatus).toBe("closed");
  });

  it("contains all 224 unique screen ids (core 62 + extended 162)", () => {
    expect(doc.screens).toHaveLength(224);
    const ids = doc.screens.map((s) => s.id);
    expect(new Set(ids).size).toBe(224);
    expect(doc.screens.filter((s) => s.source === "core")).toHaveLength(62);
    expect(doc.screens.filter((s) => s.source === "extended")).toHaveLength(162);
  });

  it("gives every screen the full field set, a consistent SVG path and valid enums", () => {
    for (const s of doc.screens) {
      for (const field of REQUIRED_FIELDS) {
        expect(s, `${s.id} missing ${field}`).toHaveProperty(field);
      }
      expect(s.id).toMatch(/^(core|ext)-[a-z0-9-]+$/);
      expect(s.file).toBe(`${s.source}/${s.id}.svg`);
      expect(SCREEN_PHASES, `${s.id} phase`).toContain(s.phase);
      expect(STATUSES, `${s.id} status`).toContain(s.status);
      // flow = IA 导航流图（参考屏，type D）
      expect(["desktop", "mobile", "flow"], `${s.id} platform`).toContain(s.platform);
      expect(["N", "S", "T", "R", "E", "D"], `${s.id} type`).toContain(s.type);
      expect(["dark", "light"], `${s.id} theme`).toContain(s.theme);
      expect(s.title.trim().length, `${s.id} title`).toBeGreaterThan(0);
    }
  });

  it("keeps the per-phase screen allocation from the implementation plan", () => {
    const counts: Record<string, number> = {};
    for (const s of doc.screens) counts[s.phase] = (counts[s.phase] ?? 0) + 1;
    expect(counts).toEqual(EXPECTED_PHASE_COUNTS);
  });

  it("passes the phase gate: screens at or below the gate are implemented / degraded / merged", () => {
    expect(collectCoverageViolations(doc)).toEqual([]);
  });

  it("matches the source screen-map.json id list when the design artifacts are available", () => {
    const designDir = findDesignDir();
    const screenMapPath = designDir
      ? path.join(path.dirname(designDir), "ui-v3-implementation/screen-map.json")
      : null;
    if (!screenMapPath || !fs.existsSync(screenMapPath)) {
      return; // 设计包不入库：CI/其他机器上跳过对照，仅做结构校验
    }
    const source = JSON.parse(fs.readFileSync(screenMapPath, "utf8")) as Array<{ id: string }>;
    expect(doc.screens.map((s) => s.id).sort()).toEqual(source.map((s) => s.id).sort());
    for (const s of doc.screens) {
      expect(fs.existsSync(path.join(designDir!, s.file)), `${s.file} exists`).toBe(true);
    }
  });
});

describe("coverage gate rules (pure function)", () => {
  const base: CoverageScreen = {
    id: "core-x",
    title: "x",
    source: "core",
    category: "c",
    platform: "desktop",
    theme: "dark",
    file: "core/core-x.svg",
    phase: "P1",
    type: "N",
    target: "t",
    gaps: "",
    notes: "",
    status: "planned",
    evidence: null,
  };

  it("does not enforce the current phase while it is in progress", () => {
    expect(enforcedPhases("P0", "in_progress")).toEqual([]);
    expect(enforcedPhases("P0", "closed")).toEqual(["P0"]);
    expect(enforcedPhases("P2", "in_progress")).toEqual(["P0", "P1"]);
    expect(enforcedPhases("P7", "in_progress")).toEqual(SCREEN_PHASES);
  });

  it("flags planned screens in an enforced phase", () => {
    const v = collectCoverageViolations({
      schemaVersion: 1,
      currentPhase: "P2",
      phaseStatus: "in_progress",
      screens: [base],
    });
    expect(v).toEqual(["core-x: phase P1 <= gate P2 but status=planned"]);
  });

  it("requires gaps + notes for degraded/merged and evidence for implemented", () => {
    const v = collectCoverageViolations({
      schemaVersion: 1,
      currentPhase: "P0",
      phaseStatus: "in_progress",
      screens: [
        { ...base, id: "a", status: "degraded", gaps: "G-15", notes: "" },
        { ...base, id: "b", status: "merged", gaps: "", notes: "并入待我拍板" },
        { ...base, id: "c", status: "implemented", evidence: null },
        { ...base, id: "d", status: "implemented", evidence: "artifacts/ui-v3-qa/P1/d.png" },
        { ...base, id: "e", status: "degraded", gaps: "G-15", notes: "扫码后置" },
      ],
    });
    expect(v).toEqual([
      "a: degraded requires non-empty gaps and notes",
      "b: merged requires non-empty gaps and notes",
      "c: implemented requires evidence",
    ]);
  });
});
