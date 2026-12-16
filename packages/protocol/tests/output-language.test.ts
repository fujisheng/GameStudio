import { describe, expect, it } from "vitest";
import {
  DEFAULT_OUTPUT_LANGUAGE,
  OUTPUT_LANGUAGES,
  OUTPUT_LANGUAGE_META,
  OutputLanguageSchema,
  buildOutputLanguageDirective,
  buildOutputLanguageReminder,
  getOutputLanguageMeta,
  normalizeOutputLanguage,
  type OutputLanguage,
  type OutputLanguagePromptRole,
} from "../src/index.js";

describe("@gamestudio/protocol output language contract (TDD)", () => {
  it("defines 6 supported output languages with zh-CN default and metadata", () => {
    expect(DEFAULT_OUTPUT_LANGUAGE).toBe("zh-CN");
    expect(OutputLanguageSchema.options).toEqual([
      "zh-CN",
      "zh-TW",
      "en",
      "ja",
      "ko",
      "auto",
    ]);
    expect(OUTPUT_LANGUAGES).toEqual([
      "zh-CN",
      "zh-TW",
      "en",
      "ja",
      "ko",
      "auto",
    ]);
    expect(OUTPUT_LANGUAGE_META).toHaveLength(6);
    expect(getOutputLanguageMeta("zh-CN")).toMatchObject({
      id: "zh-CN",
      label: "简体中文",
      nativeLabel: "简体中文",
    });
    expect(getOutputLanguageMeta("en")).toMatchObject({
      id: "en",
      label: "English",
      nativeLabel: "English",
    });
    expect(getOutputLanguageMeta("auto")).toMatchObject({
      id: "auto",
      label: "跟随用户输入",
    });
  });

  it("normalizes exact codes, locale aliases, and invalid/empty inputs deterministically", () => {
    expect(normalizeOutputLanguage("zh-CN")).toBe("zh-CN");
    expect(normalizeOutputLanguage("zh")).toBe("zh-CN");
    expect(normalizeOutputLanguage("zh_cn")).toBe("zh-CN");
    expect(normalizeOutputLanguage("zh-Hans")).toBe("zh-CN");

    expect(normalizeOutputLanguage("zh-TW")).toBe("zh-TW");
    expect(normalizeOutputLanguage("zh_tw")).toBe("zh-TW");
    expect(normalizeOutputLanguage("zh-Hant")).toBe("zh-TW");

    expect(normalizeOutputLanguage("en")).toBe("en");
    expect(normalizeOutputLanguage("en-US")).toBe("en");
    expect(normalizeOutputLanguage("en_GB")).toBe("en");

    expect(normalizeOutputLanguage("ja")).toBe("ja");
    expect(normalizeOutputLanguage("jp")).toBe("ja");
    expect(normalizeOutputLanguage("ja-JP")).toBe("ja");

    expect(normalizeOutputLanguage("ko")).toBe("ko");
    expect(normalizeOutputLanguage("kr")).toBe("ko");
    expect(normalizeOutputLanguage("ko-KR")).toBe("ko");

    expect(normalizeOutputLanguage("auto")).toBe("auto");
    expect(normalizeOutputLanguage("AUTO")).toBe("auto");

    expect(normalizeOutputLanguage("")).toBe("zh-CN");
    expect(normalizeOutputLanguage(null)).toBe("zh-CN");
    expect(normalizeOutputLanguage(undefined)).toBe("zh-CN");
    expect(normalizeOutputLanguage("klingon")).toBe("zh-CN");
    expect(normalizeOutputLanguage(123)).toBe("zh-CN");
  });

  it("builds strong anti-drift directives for all roles and explicit languages while preserving code identifiers", () => {
    const roles: OutputLanguagePromptRole[] = [
      "worker",
      "coordinator",
      "global_coordinator",
      "integrator",
      "peer_consult",
      "peer_review",
      "discussion",
      "task_runner",
    ];
    const langs: OutputLanguage[] = ["zh-CN", "zh-TW", "en", "ja", "ko", "auto"];

    for (const lang of langs) {
      for (const role of roles) {
        const directive = buildOutputLanguageDirective(lang, role);
        expect(directive).toContain(`Output Language Policy: ${lang}`);
        if (lang === "auto") {
          expect(directive).toContain("MATCH USER INPUT LANGUAGE");
        } else {
          expect(directive).toContain("[HARD LANGUAGE REQUIREMENT]");
          expect(directive).toContain("Do NOT drift or switch");
        }
        // Must explicitly keep code/path/command/identifiers verbatim
        expect(directive).toMatch(/identifier|file path|command|文件路径/i);
      }
    }

    // Worker role mentions MCP output fields
    const workerZh = buildOutputLanguageDirective("zh-CN", "worker");
    expect(workerZh).toContain("worker_report");
    expect(workerZh).toContain("worker_request_merge");
    expect(workerZh).toContain("简体中文");

    // Coordinator role mentions coordinator MCP reply fields
    const coordJa = buildOutputLanguageDirective("ja", "coordinator");
    expect(coordJa).toContain("coord_reply");
    expect(coordJa).toContain("mandate");
    expect(coordJa).toContain("日本語");

    const globalCoordKo = buildOutputLanguageDirective("ko", "global_coordinator");
    expect(globalCoordKo).toContain("global_coord_reply");
    expect(globalCoordKo).toContain("한국어");

    // Peer review keeps English JSON keys/enums verbatim while localizing summary/findings
    const reviewZh = buildOutputLanguageDirective("zh-CN", "peer_review");
    expect(reviewZh).toContain("approve");
    expect(reviewZh).toContain("request_changes");
    expect(reviewZh).toContain("block");
    expect(reviewZh).toContain("hard_fail");
    expect(reviewZh).toContain("summary");
    expect(reviewZh).toContain("findings");
  });

  it("builds concise single-paragraph reminders for follow-up/resume/MCP contexts", () => {
    for (const lang of OUTPUT_LANGUAGES) {
      const reminder = buildOutputLanguageReminder(lang);
      expect(reminder.length).toBeGreaterThan(20);
      expect(reminder).not.toContain("\n");
      expect(reminder).toContain(lang);
    }
    expect(buildOutputLanguageReminder("zh-CN")).toContain("简体中文");
    expect(buildOutputLanguageReminder("zh-TW")).toContain("繁體中文");
    expect(buildOutputLanguageReminder("en")).toContain("English");
    expect(buildOutputLanguageReminder("ja")).toContain("日本語");
    expect(buildOutputLanguageReminder("ko")).toContain("한국어");
  });
});
