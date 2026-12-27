import { describe, expect, it } from "vitest";
import {
  BUILTIN_MARKDOWN_RENDERER_PLUGIN_IDS,
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID,
  MARKDOWN_CALLOUT_PLUGIN_ID,
  MARKDOWN_CODE_SCRIPT_PLUGIN_ID,
  MARKDOWN_DIAGRAM_PLUGIN_ID,
  MARKDOWN_MATH_PLUGIN_ID,
  MARKDOWN_MEDIA_PLAYER_PLUGIN_ID,
  StudioPluginManifestSchema,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  WEB_GAME_PREVIEW_PLUGIN_ID,
} from "../src/index.js";

describe("BUILTIN_STUDIO_PLUGIN_MANIFESTS & markdown_renderer plugins", () => {
  it("exports all 6 MARKDOWN_*_PLUGIN_ID constants and ordered ID tuple", () => {
    expect(MARKDOWN_DIAGRAM_PLUGIN_ID).toBe("gs.diagram");
    expect(MARKDOWN_MEDIA_PLAYER_PLUGIN_ID).toBe("gs.media-player");
    expect(MARKDOWN_CALLOUT_PLUGIN_ID).toBe("gs.callout");
    expect(MARKDOWN_MATH_PLUGIN_ID).toBe("gs.math");
    expect(MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID).toBe("gs.attachment-links");
    expect(MARKDOWN_CODE_SCRIPT_PLUGIN_ID).toBe("gs.code-script");

    expect(BUILTIN_MARKDOWN_RENDERER_PLUGIN_IDS).toEqual([
      "gs.diagram",
      "gs.media-player",
      "gs.callout",
      "gs.math",
      "gs.attachment-links",
      "gs.code-script",
    ]);
  });

  it("registers 8 built-in manifests (2 game_preview + 6 markdown_renderer) with valid schemas and ordered priorities", () => {
    expect(BUILTIN_STUDIO_PLUGIN_MANIFESTS).toHaveLength(8);
    for (const manifest of BUILTIN_STUDIO_PLUGIN_MANIFESTS) {
      expect(() => StudioPluginManifestSchema.parse(manifest)).not.toThrow();
    }

    const previewIds = BUILTIN_STUDIO_PLUGIN_MANIFESTS.filter(
      (m) => m.kind === "game_preview",
    ).map((m) => m.id);
    expect(previewIds).toEqual([
      UNITY_GAME_PREVIEW_PLUGIN_ID,
      WEB_GAME_PREVIEW_PLUGIN_ID,
    ]);

    const renderers = BUILTIN_STUDIO_PLUGIN_MANIFESTS.filter(
      (m) => m.kind === "markdown_renderer",
    );
    expect(renderers).toHaveLength(6);
    expect(renderers.map((m) => [m.id, m.priority])).toEqual([
      ["gs.diagram", 180],
      ["gs.media-player", 170],
      ["gs.callout", 160],
      ["gs.math", 150],
      ["gs.attachment-links", 140],
      ["gs.code-script", 100],
    ]);

    for (const renderer of renderers) {
      expect(renderer.source).toBe("builtin");
      expect(renderer.kind).toBe("markdown_renderer");
      expect(renderer.defaultInstalled).toBe(true);
      expect(renderer.defaultEnabled).toBe(true);
      expect(renderer.removable).toBe(false);
      expect(renderer.tags.length).toBeLessThanOrEqual(3);
      expect(renderer.priority).toBeLessThan(200);
    }
  });
});
