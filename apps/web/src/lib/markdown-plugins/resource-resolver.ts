import { resolveMediaUrl } from "../runtime";
import type { MarkdownRenderContext } from "./types";

const VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".m4v", ".ogv"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus"]);
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".bmp", ".avif"]);
const DOC_EXTS = new Set([".md", ".markdown"]);
const ATTACHMENT_EXTS = new Set([
  ".pdf",
  ".zip",
  ".gz",
  ".tar",
  ".7z",
  ".csv",
  ".xlsx",
  ".docx",
  ".glb",
  ".gltf",
  ".unitypackage",
  ".apk",
  ".dmg",
  ".json",
  ".yaml",
  ".yml",
  ".txt",
]);

const SAFE_DATA_URI_RE =
  /^data:(image\/(?:png|jpeg|jpg|gif|webp|avif)|video\/(?:mp4|webm|ogg)|audio\/(?:mpeg|mp3|wav|ogg|mp4|webm|aac));base64,[a-z0-9+/=\s]+$/i;

/** 严格拦截可执行/危险 URL 协议，允许安全外链、工作区相对路径与受控 API 媒体直链 */
export function isSafeUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  // Strip control characters/whitespace before scheme inspection
  const normalizedForScheme = trimmed.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  if (
    normalizedForScheme.startsWith("javascript:") ||
    normalizedForScheme.startsWith("vbscript:") ||
    normalizedForScheme.startsWith("file:")
  ) {
    return false;
  }
  if (normalizedForScheme.startsWith("data:")) {
    return SAFE_DATA_URI_RE.test(trimmed);
  }
  if (normalizedForScheme.startsWith("blob:")) {
    return true;
  }
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(normalizedForScheme);
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase();
    return (
      scheme === "http" ||
      scheme === "https" ||
      scheme === "mailto" ||
      scheme === "gamestudio" ||
      scheme === "gs"
    );
  }
  return true;
}

/** 将相对路径（基于 docPath 所在目录或工作区根）归一化并防目录穿越 */
export function resolveWorkspaceRelativePath(
  rawPath: string,
  docPath?: string | null,
): string | null {
  const cleaned = rawPath.trim().split(/[?#]/)[0]?.replace(/\\/g, "/") ?? "";
  if (!cleaned) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned) || cleaned.startsWith("//")) {
    return null;
  }
  let baseSegments: string[] = [];
  if (!cleaned.startsWith("/") && docPath) {
    const normDoc = docPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const parts = normDoc.split("/").filter(Boolean);
    if (parts.length > 1) {
      baseSegments = parts.slice(0, -1);
    }
  }
  const rawSegments = cleaned.replace(/^\/+/, "").split("/");
  const stack = [...baseSegments];
  for (const seg of rawSegments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (stack.length === 0) {
        // Reject escaping workspace root
        return null;
      }
      stack.pop();
    } else {
      stack.push(seg);
    }
  }
  return stack.length > 0 ? stack.join("/") : null;
}

/** 将工作区相对路径映射至带鉴权的 /knowledge/raw 或直接补全 ?sessionToken= */
export function resolveMarkdownResourceUrl(
  rawUrl: string,
  context: MarkdownRenderContext,
): string {
  const trimmed = rawUrl.trim();
  if (!isSafeUrl(trimmed)) {
    return "";
  }
  if (trimmed.startsWith("#")) {
    return trimmed;
  }
  if (
    /^(https?:|mailto:|data:|blob:|gamestudio:|gs:)/i.test(trimmed) ||
    trimmed.startsWith("//")
  ) {
    return trimmed;
  }
  if (trimmed.startsWith("/api/")) {
    return resolveMediaUrl(trimmed);
  }
  if (context.projectId) {
    const relPath = resolveWorkspaceRelativePath(trimmed, context.docPath);
    if (relPath) {
      const apiPath = `/api/projects/${encodeURIComponent(context.projectId)}/knowledge/raw?path=${encodeURIComponent(relPath)}`;
      return resolveMediaUrl(apiPath);
    }
  }
  return trimmed;
}

/** 从 URL 或 /knowledge/raw?path=... 中提取真实文件名 */
export function extractResourceFileName(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "resource";
  if (trimmed.toLowerCase().startsWith("data:")) {
    const ext = extractResourceExtension(trimmed);
    return ext ? `inline-media${ext}` : "inline-media";
  }
  try {
    const parsed = new URL(trimmed, "http://local.invalid");
    const pathParam = parsed.searchParams.get("path");
    const candidate = pathParam || parsed.pathname;
    const base = candidate.split("/").filter(Boolean).pop() ?? "resource";
    return decodeURIComponent(base);
  } catch {
    const withoutQuery = trimmed.split(/[?#]/)[0] ?? trimmed;
    return withoutQuery.split("/").filter(Boolean).pop() ?? "resource";
  }
}

export function extractResourceExtension(url: string): string {
  const lower = url.trim().toLowerCase();
  if (lower.startsWith("data:video/")) {
    const m = /^data:video\/([a-z0-9]+)/i.exec(lower);
    return m ? `.${m[1]}` : ".mp4";
  }
  if (lower.startsWith("data:audio/")) {
    const m = /^data:audio\/([a-z0-9]+)/i.exec(lower);
    return m ? `.${m[1]}` : ".mp3";
  }
  if (lower.startsWith("data:image/")) {
    const m = /^data:image\/([a-z0-9]+)/i.exec(lower);
    return m ? `.${m[1]}` : ".png";
  }
  const name = extractResourceFileName(url).toLowerCase();
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot) : "";
}

export type ClassifiedMediaKind =
  | "video"
  | "audio"
  | "image"
  | "attachment"
  | "wiki-doc"
  | "hash"
  | "external";

export function classifyMediaUrl(url: string): ClassifiedMediaKind {
  const trimmed = url.trim();
  if (!trimmed) return "external";
  if (trimmed.startsWith("#")) return "hash";
  const ext = extractResourceExtension(trimmed);
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (DOC_EXTS.has(ext)) return "wiki-doc";
  if (
    ATTACHMENT_EXTS.has(ext) ||
    /\/api\/artifacts\/[^/]+\/(?:raw|file)(?:\?|$)/i.test(trimmed)
  ) {
    return "attachment";
  }
  return "external";
}

/** 对围栏代码块（``` / ~~~）之外的 Markdown 正文按块安全执行预处理转换 */
export function transformMarkdownOutsideFences(
  markdown: string,
  transformChunk: (chunk: string) => string,
): string {
  const lines = markdown.split(/\r?\n/);
  const segments: Array<{ isFence: boolean; text: string }> = [];
  let buf: string[] = [];
  let fenceChar = "";
  let fenceLen = 0;

  const flush = (isFence: boolean) => {
    if (buf.length === 0) return;
    segments.push({ isFence, text: buf.join("\n") });
    buf = [];
  };

  for (const line of lines) {
    const trimmedStart = line.trimStart();
    if (!fenceChar) {
      const openMatch = /^(`{3,}|~{3,})/.exec(trimmedStart);
      if (openMatch?.[1]) {
        flush(false);
        fenceChar = openMatch[1][0]!;
        fenceLen = openMatch[1].length;
        buf.push(line);
        continue;
      }
      buf.push(line);
    } else {
      buf.push(line);
      const closeMatch = /^(`{3,}|~{3,})\s*$/.exec(trimmedStart);
      if (
        closeMatch?.[1] &&
        closeMatch[1][0] === fenceChar &&
        closeMatch[1].length >= fenceLen
      ) {
        flush(true);
        fenceChar = "";
        fenceLen = 0;
      }
    }
  }
  flush(Boolean(fenceChar));

  return segments
    .map((seg) => (seg.isFence ? seg.text : transformChunk(seg.text)))
    .join("\n");
}

/** 剥离可执行 script/style 与普通 HTML 标签，保留安全的纯文本 */
export function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, "");
}

/** 从 HTML 起始标签属性串中读取指定属性的值 */
export function extractHtmlAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i",
  );
  const m = re.exec(attrs);
  const val = m?.[1] ?? m?.[2] ?? m?.[3];
  return val !== undefined ? val.trim() : undefined;
}

/** 返回一段不会与文本内已有反引号冲突的围栏分隔符 */
export function pickSafeCodeFence(body: string): string {
  let maxRun = 2;
  const matches = body.match(/`+/g);
  if (matches) {
    for (const m of matches) {
      if (m.length > maxRun) maxRun = m.length;
    }
  }
  return "`".repeat(maxRun + 1);
}
