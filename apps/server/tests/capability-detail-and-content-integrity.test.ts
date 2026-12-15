import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Skill, SkillDetailResponse } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { seedBuiltInCapabilitiesAndWorkflows } from "../src/services/seed-presets.js";

const TMP_BASE =
  process.env.TMPDIR?.trim() || "/Volumes/FData/MacStorage/Temporary/gamestudio";

const cleanupDirs: string[] = [];
const activeApps: Array<{ close: () => Promise<void> }> = [];

async function startTestServer() {
  fs.mkdirSync(TMP_BASE, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(TMP_BASE, "gs-cap-detail-"));
  cleanupDirs.push(dataDir);

  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "TestPassword123!",
    STUDIO_TOKEN_SECRET: "cap-detail-test-hmac-secret-0123456789abcdef",
    STUDIO_TRANSCRIPT_FLUSH_MS: "100",
  });
  const server = await buildServer(config);
  const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
  activeApps.push({ close: () => server.close() });

  const loginRes = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "TestPassword123!" }),
  });
  const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0];
  return { httpBase, cookie, db: server.db };
}

afterEach(async () => {
  while (activeApps.length > 0) {
    const a = activeApps.pop()!;
    await a.close().catch(() => undefined);
  }
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Capability full content integrity, safe builtin backfill, and /api/skills/:id/detail L2 references", () => {
  it("1. seeds all 6 P0 packs with full .agents/skills/*/SKILL.md markdown and enriches 6 legacy built-in packs", async () => {
    const { httpBase, cookie } = await startTestServer();
    const res = await fetch(`${httpBase}/api/skills`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const { skills } = (await res.json()) as { skills: Skill[] };
    const bySlug = new Map(skills.map((s) => [s.slug, s]));

    // All 6 P0 packs should load their full SKILL.md (> 1400 chars), not the old ~400-char stub
    const p0Checks: Array<{ slug: string; expectedPhrase: string }> = [
      { slug: "gs-game-brief-and-gdd", expectedPhrase: "三态需求" },
      { slug: "gs-gameplay-systems-and-balance", expectedPhrase: "九大品类正宗性锚点" },
      { slug: "gs-product-research-and-ref-contract", expectedPhrase: "证据账本" },
      { slug: "gs-web-game-ui-and-anti-slop", expectedPhrase: "Anti-AI-Slop" },
      { slug: "gs-web-asset-pipeline-starter", expectedPhrase: "四级资产采购铁律" },
      { slug: "gs-game-qa-blind-review-and-gate", expectedPhrase: "Hard Fail" },
    ];
    for (const check of p0Checks) {
      const sk = bySlug.get(check.slug);
      expect(sk, `Missing P0 pack ${check.slug}`).toBeDefined();
      expect(
        sk!.contentMd.length,
        `${check.slug} contentMd is too short (${sk!.contentMd.length} chars) — expected full SKILL.md`,
      ).toBeGreaterThanOrEqual(1400);
      expect(sk!.contentMd).toContain(check.expectedPhrase);
    }

    // Legacy 6 built-in packs should also contain thorough actionable content (>= 500 chars)
    const legacySlugs = [
      "game-design-spec",
      "game-config-balance",
      "gameplay-code-impl",
      "unity-compile-verify",
      "ui-prototype-assets",
      "automated-qa-smoke",
    ];
    for (const slug of legacySlugs) {
      const sk = bySlug.get(slug);
      expect(sk, `Missing legacy pack ${slug}`).toBeDefined();
      expect(
        sk!.contentMd.length,
        `${slug} contentMd should be enriched (>= 500 chars), got ${sk!.contentMd.length}`,
      ).toBeGreaterThanOrEqual(500);
    }
  });

  it("2. safely backfills unmodified v1 built-in content_md while never overwriting user-edited (version > 1) built-ins", async () => {
    const { httpBase, cookie, db } = await startTestServer();

    // Simulate an older DB where a v1 built-in still holds a short 4-line stub
    db.prepare(
      "UPDATE skills SET content_md = '# 旧版简短摘要', version = 1 WHERE slug = 'gs-gameplay-systems-and-balance' AND scope = 'studio'",
    ).run();

    // Simulate another built-in that the producer explicitly customized (version = 2)
    db.prepare(
      "UPDATE skills SET content_md = '# 制作人自定义规范\n\n保留我的改动', version = 2 WHERE slug = 'game-design-spec' AND scope = 'studio'",
    ).run();

    // Re-run idempotent seed (as happens on server restart)
    seedBuiltInCapabilitiesAndWorkflows(db);

    const res = await fetch(`${httpBase}/api/skills`, {
      headers: { Cookie: cookie },
    });
    const { skills } = (await res.json()) as { skills: Skill[] };

    const refreshed = skills.find((s) => s.slug === "gs-gameplay-systems-and-balance");
    expect(refreshed).toBeDefined();
    expect(refreshed!.contentMd.length).toBeGreaterThanOrEqual(1400);
    expect(refreshed!.contentMd).toContain("九大品类正宗性锚点");

    const customized = skills.find((s) => s.slug === "game-design-spec");
    expect(customized).toBeDefined();
    expect(customized!.version).toBe(2);
    expect(customized!.contentMd).toContain("制作人自定义规范");
  });

  it("3. exposes GET /api/skills/:id/detail with full skill, live readiness, and loaded L2 reference markdown docs", async () => {
    const { httpBase, cookie } = await startTestServer();
    const listRes = await fetch(`${httpBase}/api/skills`, {
      headers: { Cookie: cookie },
    });
    const { skills } = (await listRes.json()) as { skills: Skill[] };
    const vfxSkill = skills.find((s) => s.slug === "gs-vfx-unity-authoring");
    expect(vfxSkill).toBeDefined();

    const detailRes = await fetch(
      `${httpBase}/api/skills/${encodeURIComponent(vfxSkill!.id)}/detail`,
      {
        headers: { Cookie: cookie },
      },
    );
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as SkillDetailResponse;

    expect(detail.skill.id).toBe(vfxSkill!.id);
    expect(detail.readiness.skillId).toBe(vfxSkill!.id);
    expect(detail.references.length).toBeGreaterThanOrEqual(1);
    const urpRef = detail.references.find((r) =>
      r.path.includes("urp-vfx-recipes.md"),
    );
    expect(urpRef).toBeDefined();
    expect(urpRef!.title).toContain("VFX");
    expect(urpRef!.contentMd).toContain("01_CoreBurst");
    expect(urpRef!.charCount).toBeGreaterThan(100);
  });
});
