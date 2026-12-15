/**
 * Art Style Prompt Bible (7 Style DNA Presets + Unity URP Post-Processing Compiler)
 * and Single-Image Sprite Slicing (Alpha-Island / Grid / BBox / Auto 9-Slice + Unity ISpriteEditorDataProvider + Atlas Packer).
 */
import fs from "node:fs";
import path from "node:path";
import { decodePngRgba, encodePngRgba } from "./png-codec.mjs";

export const STYLE_DNA_PRESETS = {
  pixel_art: {
    id: "pixel_art",
    label: "像素风 (Pixel Art / HD-2D)",
    positiveTokens: [
      "crisp pixel art",
      "clean 1px dark silhouette outline",
      "limited 32-color cohesive palette",
      "readable sprite proportions",
      "controlled Bayer dithering",
      "no anti-aliasing blur",
    ],
    negativeTokens: ["blurry", "mixels", "photorealistic", "3d render", "smooth airbrush", "text watermark"],
    palette: ["#1b1c33", "#3e4e7a", "#e69f54", "#f4e7c8", "#c94a58"],
    unityUrp: {
      ppu: 16,
      filterMode: "Point (no filter)",
      compression: "None",
      tonemapping: "Neutral",
      bloomThreshold: 1.05,
      bloomIntensity: 0.22,
      shadowTint: "#232542",
    },
  },
  anime_cel: {
    id: "anime_cel",
    label: "日系二次元 / 赛璐璐 (Anime / Cel-Shaded)",
    positiveTokens: [
      "high-craft anime cel shading",
      "2-step crisp shadow bands",
      "luminous rim light silhouette",
      "cool shadow tint with warm key light",
      "clean expressive lineart",
      "game character key art",
    ],
    negativeTokens: ["muddy shadows", "western realism", "noisy grain", "extra limbs", "text watermark", "generic purple neon slop"],
    palette: ["#1f2438", "#4d78cc", "#f2b866", "#f7f5f0", "#e35d70"],
    unityUrp: {
      ppu: 100,
      filterMode: "Bilinear",
      compression: "HighQuality",
      tonemapping: "ACES",
      bloomThreshold: 0.95,
      bloomIntensity: 0.32,
      shadowTint: "#3c4b75",
    },
  },
  stylized_handpainted: {
    id: "stylized_handpainted",
    label: "风格化手绘 (Stylized Hand-Painted)",
    positiveTokens: [
      "stylized hand-painted game art",
      "sculpted painterly brushwork",
      "strong value hierarchy and readable silhouette",
      "warm-to-cool color gradient",
      "crafted matte bevel edges",
    ],
    negativeTokens: ["photobash", "noisy photoreal pores", "flat vector clip-art", "over-bloomed neon"],
    palette: ["#251f2b", "#4f6b58", "#d89c4a", "#f2dfbd", "#a8443c"],
    unityUrp: {
      ppu: 100,
      filterMode: "Trilinear",
      compression: "NormalQuality",
      tonemapping: "ACES",
      bloomThreshold: 1.0,
      bloomIntensity: 0.25,
      shadowTint: "#342a40",
    },
  },
  low_poly: {
    id: "low_poly",
    label: "低多边形 (Low-Poly / Flat-Shaded)",
    positiveTokens: [
      "clean low-poly faceted geometry",
      "crisp flat-shaded planar normals",
      "harmonious atmospheric fog depth",
      "curated pastel-to-earth palette",
      "minimalist game diorama aesthetic",
    ],
    negativeTokens: ["high-frequency grunge", "muddy normal maps", "photorealistic skin", "cluttered micro-detail"],
    palette: ["#233240", "#558c8c", "#e8b468", "#f4efe6", "#d96b52"],
    unityUrp: {
      ppu: 100,
      filterMode: "Bilinear",
      compression: "NormalQuality",
      tonemapping: "Neutral",
      bloomThreshold: 1.1,
      bloomIntensity: 0.18,
      shadowTint: "#364b5e",
    },
  },
  dark_fantasy: {
    id: "dark_fantasy",
    label: "暗黑奇幻 (Dark Fantasy / Souls-like)",
    positiveTokens: [
      "atmospheric dark fantasy game art",
      "weathered iron and carved stone textures",
      "low-key chiaroscuro lighting with warm ember focal point",
      "ornate gothic silhouette",
      "restrained desaturated environment palette",
    ],
    negativeTokens: ["cartoon pastel", "candy neon glow", "plastic specular", "flat full-bright lighting"],
    palette: ["#121114", "#2e2b30", "#7a6d5e", "#d97a32", "#cfc5b4"],
    unityUrp: {
      ppu: 100,
      filterMode: "Trilinear",
      compression: "HighQuality",
      tonemapping: "ACES",
      bloomThreshold: 0.9,
      bloomIntensity: 0.35,
      shadowTint: "#18151d",
    },
  },
  photoreal_pbr: {
    id: "photoreal_pbr",
    label: "写实 PBR (Photorealistic PBR)",
    positiveTokens: [
      "physically accurate PBR materials",
      "calibrated sRGB albedo 30-240",
      "micro-surface roughness variation",
      "grounded contact ambient occlusion",
      "cinematic natural daylight",
    ],
    negativeTokens: ["cel shading", "cartoon outline", "over-saturated neon", "pure black albedo"],
    palette: ["#1f2224", "#5a635e", "#9e8e78", "#d4cfc5", "#b05338"],
    unityUrp: {
      ppu: 100,
      filterMode: "Trilinear",
      compression: "HighQuality",
      tonemapping: "ACES",
      bloomThreshold: 1.15,
      bloomIntensity: 0.2,
      shadowTint: "#252b30",
    },
  },
  scifi_vector: {
    id: "scifi_vector",
    label: "科幻极简几何 (Sci-Fi / Clean Vector)",
    positiveTokens: [
      "hard-surface industrial sci-fi design",
      "functional panel seams and chamfered edges",
      "high-legibility restrained accent telemetry",
      "clean matte ceramic and brushed titanium surfaces",
    ],
    negativeTokens: ["generic purple-blue cyberpunk gradient", "noisy lens flare spam", "unreadable cluttered HUD"],
    palette: ["#12161c", "#2d3744", "#d9e1e8", "#38a3a5", "#e07a3b"],
    unityUrp: {
      ppu: 100,
      filterMode: "Bilinear",
      compression: "HighQuality",
      tonemapping: "Neutral",
      bloomThreshold: 1.0,
      bloomIntensity: 0.28,
      shadowTint: "#1a2430",
    },
  },
};

export function runCompileStylePrompt(params, outDir) {
  const styleKey = String(params.style || "anime_cel");
  const preset = STYLE_DNA_PRESETS[styleKey] || STYLE_DNA_PRESETS.anime_cel;
  const subject = String(params.subject || "主角立绘与场景道具");
  const target = String(params.target || "unity-urp");

  const targetSuffix =
    target === "midjourney"
      ? "--stylize 180 --no " + preset.negativeTokens.slice(0, 4).join(", ")
      : target === "flux" || target === "comfyui"
        ? "game-ready isolated composition, consistent directional top-left key light"
        : target === "video"
          ? "steady camera, dark neutral studio backdrop, loopable motion continuity"
          : "Unity 6 URP production ready, matching Tonemapping and calibrated lighting";

  const positivePrompt = `${subject}, ${preset.positiveTokens.join(", ")}, palette anchors (${preset.palette.join(" / ")}), ${targetSuffix}`;
  const negativePrompt = preset.negativeTokens.join(", ");

  fs.mkdirSync(outDir, { recursive: true });
  const dnaFile = "STYLE_DNA.compiled.json";
  const htmlFile = "style-sample.html";

  const compiled = {
    styleId: preset.id,
    styleLabel: preset.label,
    subject,
    target,
    positivePrompt,
    negativePrompt,
    palette: preset.palette,
    unityUrp: preset.unityUrp,
    availableStyles: Object.keys(STYLE_DNA_PRESETS),
  };

  fs.writeFileSync(path.join(outDir, dnaFile), JSON.stringify(compiled, null, 2), "utf8");
  fs.writeFileSync(
    path.join(outDir, htmlFile),
    `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${preset.label}</title>
<style>body{font-family:system-ui,sans-serif;background:#111317;color:#f3f4f6;padding:24px;margin:0}
.swatches{display:flex;gap:10px;margin:16px 0}.sw{width:56px;height:56px;border-radius:10px;border:1px solid rgba(255,255,255,.15)}
pre{background:#1b1f27;padding:12px;border-radius:10px;white-space:pre-wrap;font-size:12px;line-height:1.5}</style></head>
<body><h2>${preset.label} · ${subject}</h2><div class="swatches">${preset.palette.map((c) => `<div class="sw" style="background:${c}" title="${c}"></div>`).join("")}</div>
<h3>Positive Prompt</h3><pre>${positivePrompt}</pre><h3>Negative Prompt</h3><pre>${negativePrompt}</pre>
<h3>Unity URP Config</h3><pre>${JSON.stringify(preset.unityUrp, null, 2)}</pre></body></html>`,
    "utf8",
  );

  return {
    ok: true,
    exitCode: 0,
    summary: `已编译「${preset.label}」风格提示词与 Unity URP 光照参数 (${dnaFile})`,
    viewerHint: "decision_room",
    data: compiled,
    artifacts: [
      { name: dnaFile, kind: "json", mimeType: "application/json", relPath: dnaFile },
      { name: htmlFile, kind: "html", mimeType: "text/html", relPath: htmlFile },
    ],
  };
}

/** Generate a clean synthetic 256x128 RGBA demo UI sprite sheet with 4 distinct items for instant slicing testing */
function generateDemoSpriteSheet() {
  const width = 256;
  const height = 128;
  const rgba = new Uint8Array(width * height * 4); // transparent background

  const fillRoundedRect = (x0, y0, w, h, r, g, b, borderR, borderG, borderB) => {
    for (let y = y0; y < y0 + h; y += 1) {
      for (let x = x0; x < x0 + w; x += 1) {
        const isEdge = x < x0 + 4 || x >= x0 + w - 4 || y < y0 + 4 || y >= y0 + h - 4;
        const idx = (y * width + x) * 4;
        rgba[idx] = isEdge ? borderR : r;
        rgba[idx + 1] = isEdge ? borderG : g;
        rgba[idx + 2] = isEdge ? borderB : b;
        rgba[idx + 3] = 255;
      }
    }
  };

  // 1. Primary 9-slice button panel
  fillRoundedRect(10, 12, 96, 40, 48, 86, 138, 198, 218, 245);
  // 2. Gold badge icon
  fillRoundedRect(124, 14, 42, 42, 224, 166, 58, 252, 232, 162);
  // 3. Health bar frame
  fillRoundedRect(184, 18, 60, 28, 178, 52, 64, 242, 162, 168);
  // 4. Dialogue box 9-slice frame
  fillRoundedRect(16, 70, 118, 46, 32, 38, 48, 136, 156, 184);
  // 5. Skill slot icon
  fillRoundedRect(156, 68, 48, 48, 58, 152, 124, 178, 238, 214);

  return { width, height, rgba };
}

function detectNineSliceBorder(rgba, imgW, rect) {
  const { x, y, w, h } = rect;
  if (w < 12 || h < 12) return [0, 0, 0, 0];

  const colDiff = (cx1, cx2) => {
    let diff = 0;
    for (let py = y + 2; py < y + h - 2; py += 1) {
      const i1 = (py * imgW + cx1) * 4;
      const i2 = (py * imgW + cx2) * 4;
      diff +=
        Math.abs(rgba[i1] - rgba[i2]) +
        Math.abs(rgba[i1 + 1] - rgba[i2 + 1]) +
        Math.abs(rgba[i1 + 2] - rgba[i2 + 2]) +
        Math.abs(rgba[i1 + 3] - rgba[i2 + 3]);
    }
    return diff / Math.max(1, h - 4);
  };

  const rowDiff = (ry1, ry2) => {
    let diff = 0;
    for (let px = x + 2; px < x + w - 2; px += 1) {
      const i1 = (ry1 * imgW + px) * 4;
      const i2 = (ry2 * imgW + px) * 4;
      diff +=
        Math.abs(rgba[i1] - rgba[i2]) +
        Math.abs(rgba[i1 + 1] - rgba[i2 + 1]) +
        Math.abs(rgba[i1 + 2] - rgba[i2 + 2]) +
        Math.abs(rgba[i1 + 3] - rgba[i2 + 3]);
    }
    return diff / Math.max(1, w - 4);
  };

  const midX = x + Math.floor(w / 2);
  const midY = y + Math.floor(h / 2);
  let left = 0;
  let right = 0;
  let top = 0;
  let bottom = 0;

  for (let cx = x + 1; cx < midX; cx += 1) {
    if (colDiff(cx, midX) > 12) left = cx - x + 1;
  }
  for (let cx = x + w - 2; cx > midX; cx -= 1) {
    if (colDiff(cx, midX) > 12) right = x + w - cx;
  }
  for (let ry = y + 1; ry < midY; ry += 1) {
    if (rowDiff(ry, midY) > 12) top = ry - y + 1;
  }
  for (let ry = y + h - 2; ry > midY; ry -= 1) {
    if (rowDiff(ry, midY) > 12) bottom = y + h - ry;
  }

  // Clamp borders so center remains stretchable
  left = Math.min(left, Math.floor(w * 0.35));
  right = Math.min(right, Math.floor(w * 0.35));
  top = Math.min(top, Math.floor(h * 0.35));
  bottom = Math.min(bottom, Math.floor(h * 0.35));
  return [left, bottom, right, top]; // Unity Vector4(left, bottom, right, top)
}

function findAlphaIslands(width, height, rgba, alphaThreshold = 16, minArea = 16) {
  const visited = new Uint8Array(width * height);
  const rects = [];
  const queueX = new Int32Array(width * height);
  const queueY = new Int32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      if (visited[p] || rgba[p * 4 + 3] < alphaThreshold) continue;
      visited[p] = 1;
      let head = 0;
      let tail = 0;
      queueX[tail] = x;
      queueY[tail] = y;
      tail += 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let count = 0;

      while (head < tail) {
        const cx = queueX[head];
        const cy = queueY[head];
        head += 1;
        count += 1;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
            const np = ny * width + nx;
            if (!visited[np] && rgba[np * 4 + 3] >= alphaThreshold) {
              visited[np] = 1;
              queueX[tail] = nx;
              queueY[tail] = ny;
              tail += 1;
            }
          }
        }
      }

      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      if (count >= minArea && w >= 4 && h >= 4) {
        rects.push({ x: minX, y: minY, w, h });
      }
    }
  }

  rects.sort((a, b) => Math.floor(a.y / 24) - Math.floor(b.y / 24) || a.x - b.x);
  return rects;
}

function cropRgba(rgba, srcW, rect) {
  const out = new Uint8Array(rect.w * rect.h * 4);
  for (let py = 0; py < rect.h; py += 1) {
    const srcStart = ((rect.y + py) * srcW + rect.x) * 4;
    const dstStart = py * rect.w * 4;
    out.set(rgba.subarray(srcStart, srcStart + rect.w * 4), dstStart);
  }
  return out;
}

function buildUnitySpriteMetaCs(textureRelPath, imgHeight, slices) {
  const entries = slices
    .map((s) => {
      // Unity Sprite Rect origin is bottom-left!
      const unityY = imgHeight - (s.rect.y + s.rect.h);
      const [bl, bb, br, bt] = s.nineSlice;
      return `            new SpriteRect {
                name = "${s.id}",
                rect = new Rect(${s.rect.x}, ${unityY}, ${s.rect.w}, ${s.rect.h}),
                pivot = new Vector2(${s.pivot[0]}f, ${s.pivot[1]}f),
                alignment = SpriteAlignment.Custom,
                border = new Vector4(${bl}, ${bb}, ${br}, ${bt})
            }`;
    })
    .join(",\n");

  return `// Auto-generated by GameStudio Capability Pack v2 (gs-art-image-slicing-and-2d-pipeline)
#if UNITY_EDITOR
using UnityEditor;
using UnityEditor.U2D.Sprites;
using UnityEngine;

namespace GameStudio.Art.Editor
{
    public static class ApplySpriteSlices
    {
        [MenuItem("GameStudio/Art/Apply Sprite Slices")]
        public static void Apply()
        {
            const string assetPath = "${textureRelPath}";
            var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            if (importer == null)
            {
                Debug.LogError($"[GameStudio Slicer] TextureImporter not found at {assetPath}");
                return;
            }
            importer.textureType = TextureImporterType.Sprite;
            importer.spriteImportMode = SpriteImportMode.Multiple;
            importer.alphaIsTransparency = true;

            var factory = new SpriteDataProviderFactories();
            factory.Init();
            ISpriteEditorDataProvider dataProvider = factory.GetSpriteEditorDataProviderFromObject(importer);
            dataProvider.InitSpriteEditorDataProvider();

            var rects = new[]
            {
${entries}
            };
            dataProvider.SetSpriteRects(rects);
            dataProvider.Apply();
            importer.SaveAndReimport();
            Debug.Log($"[GameStudio Slicer] Applied {rects.Length} sprite slices + 9-slice borders to {assetPath}");
        }
    }
}
#endif
`;
}

export function runSliceImage(params, outDir) {
  const mode = String(params.mode || "island");
  const rows = Math.max(1, Number(params.rows || 2));
  const cols = Math.max(1, Number(params.cols || 2));
  const useDemo =
    params["demo-sheet"] === true ||
    params["demo-sheet"] === "true" ||
    params.demoSheet === true ||
    !params.input;

  let img;
  let sourceName = "demo_ui_sheet.png";
  fs.mkdirSync(outDir, { recursive: true });

  if (useDemo) {
    img = generateDemoSpriteSheet();
    fs.writeFileSync(path.join(outDir, sourceName), encodePngRgba(img.width, img.height, img.rgba));
  } else {
    const inputPath = path.resolve(String(params.input));
    if (!fs.existsSync(inputPath)) {
      return {
        ok: false,
        exitCode: 2,
        summary: `找不到待切图 PNG 文件：${inputPath}`,
        data: {},
        artifacts: [],
      };
    }
    sourceName = path.basename(inputPath);
    img = decodePngRgba(fs.readFileSync(inputPath));
    fs.copyFileSync(inputPath, path.join(outDir, sourceName));
  }

  let rawRects = [];
  if (mode === "grid") {
    const cellW = Math.floor(img.width / cols);
    const cellH = Math.floor(img.height / rows);
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        rawRects.push({ x: c * cellW, y: r * cellH, w: cellW, h: cellH });
      }
    }
  } else if (mode === "bbox" && params.bbox) {
    const bboxList =
      typeof params.bbox === "string"
        ? JSON.parse(fs.existsSync(params.bbox) ? fs.readFileSync(params.bbox, "utf8") : params.bbox)
        : params.bbox;
    rawRects = Array.isArray(bboxList) ? bboxList : [];
  } else {
    rawRects = findAlphaIslands(img.width, img.height, img.rgba);
  }

  const slicesDir = path.join(outDir, "slices");
  fs.mkdirSync(slicesDir, { recursive: true });

  const artifacts = [
    { name: sourceName, kind: "image", mimeType: "image/png", relPath: sourceName },
  ];

  const slices = rawRects.map((rect, idx) => {
    const id = rect.id || `sprite_${String(idx + 1).padStart(2, "0")}`;
    const nineSlice = detectNineSliceBorder(img.rgba, img.width, rect);
    const cropped = cropRgba(img.rgba, img.width, rect);
    const pngRel = path.join("slices", `${id}.png`);
    fs.writeFileSync(path.join(outDir, pngRel), encodePngRgba(rect.w, rect.h, cropped));
    artifacts.push({
      name: `${id}.png`,
      kind: "image",
      mimeType: "image/png",
      relPath: pngRel.replace(/\\/g, "/"),
    });
    return {
      id,
      rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
      pivot: [0.5, 0.0], // foot/bottom-center anchor default
      nineSlice,
      file: pngRel.replace(/\\/g, "/"),
    };
  });

  const slicesMeta = {
    sourceImage: sourceName,
    width: img.width,
    height: img.height,
    mode,
    count: slices.length,
    slices,
  };

  fs.writeFileSync(path.join(outDir, "slices.json"), JSON.stringify(slicesMeta, null, 2), "utf8");
  fs.writeFileSync(
    path.join(outDir, "ApplySpriteSlices.cs"),
    buildUnitySpriteMetaCs(`Assets/Art/UI/${sourceName}`, img.height, slices),
    "utf8",
  );
  artifacts.push(
    { name: "slices.json", kind: "json", mimeType: "application/json", relPath: "slices.json" },
    { name: "ApplySpriteSlices.cs", kind: "file", mimeType: "text/plain", relPath: "ApplySpriteSlices.cs" },
  );

  return {
    ok: slices.length > 0,
    exitCode: slices.length > 0 ? 0 : 1,
    summary: `单图切图完成（mode=${mode}）：切出 ${slices.length} 个独立精灵 + 自动探测 9-Slice 边界，已生成 slices.json 与 Unity ISpriteEditorDataProvider 脚本`,
    viewerHint: "sprite_slicer",
    data: slicesMeta,
    artifacts,
  };
}

export function runPackAtlas(params, outDir) {
  const inputDir = params.input ? path.resolve(String(params.input)) : null;
  fs.mkdirSync(outDir, { recursive: true });

  const items = [];
  if (inputDir && fs.existsSync(inputDir)) {
    for (const file of fs.readdirSync(inputDir).filter((f) => f.toLowerCase().endsWith(".png")).sort()) {
      const dec = decodePngRgba(fs.readFileSync(path.join(inputDir, file)));
      items.push({ id: path.basename(file, ".png"), ...dec });
    }
  } else {
    // Pack demo slices if no input directory supplied
    const demo = generateDemoSpriteSheet();
    const islands = findAlphaIslands(demo.width, demo.height, demo.rgba);
    islands.forEach((rect, idx) => {
      items.push({
        id: `sprite_${String(idx + 1).padStart(2, "0")}`,
        width: rect.w,
        height: rect.h,
        rgba: cropRgba(demo.rgba, demo.width, rect),
      });
    });
  }

  const pad = Math.max(0, Number(params.pad || 2));
  items.sort((a, b) => b.height - a.height);
  const atlasW = 512;
  let curX = pad;
  let curY = pad;
  let shelfH = 0;
  const frames = {};

  for (const it of items) {
    if (curX + it.width + pad > atlasW) {
      curX = pad;
      curY += shelfH + pad;
      shelfH = 0;
    }
    frames[it.id] = {
      frame: { x: curX, y: curY, w: it.width, h: it.height },
      sourceSize: { w: it.width, h: it.height },
      pivot: { x: 0.5, y: 0.0 },
    };
    it.ox = curX;
    it.oy = curY;
    curX += it.width + pad;
    if (it.height > shelfH) shelfH = it.height;
  }

  let atlasH = 64;
  while (atlasH < curY + shelfH + pad) atlasH *= 2;
  const atlasRgba = new Uint8Array(atlasW * atlasH * 4);
  for (const it of items) {
    for (let py = 0; py < it.height; py += 1) {
      const src = py * it.width * 4;
      const dst = ((it.oy + py) * atlasW + it.ox) * 4;
      atlasRgba.set(it.rgba.subarray(src, src + it.width * 4), dst);
    }
  }

  const atlasPng = "atlas.png";
  const atlasJson = "atlas.json";
  fs.writeFileSync(path.join(outDir, atlasPng), encodePngRgba(atlasW, atlasH, atlasRgba));
  const meta = {
    meta: { app: "GameStudio Capability Pack v2", image: atlasPng, size: { w: atlasW, h: atlasH } },
    frames,
  };
  fs.writeFileSync(path.join(outDir, atlasJson), JSON.stringify(meta, null, 2), "utf8");

  return {
    ok: items.length > 0,
    exitCode: items.length > 0 ? 0 : 1,
    summary: `图集打包完成：合图 ${items.length} 张精灵至 ${atlasW}x${atlasH} (${atlasPng} + ${atlasJson})`,
    viewerHint: "sprite_slicer",
    data: {
      sourceImage: atlasPng,
      width: atlasW,
      height: atlasH,
      count: items.length,
      slices: Object.entries(frames).map(([id, f]) => ({
        id,
        rect: f.frame,
        pivot: [0.5, 0],
        nineSlice: [0, 0, 0, 0],
      })),
    },
    artifacts: [
      { name: atlasPng, kind: "image", mimeType: "image/png", relPath: atlasPng },
      { name: atlasJson, kind: "json", mimeType: "application/json", relPath: atlasJson },
    ],
  };
}
