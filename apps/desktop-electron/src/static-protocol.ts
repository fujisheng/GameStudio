import fs from "node:fs";
import path from "node:path";

export interface ResolvedStaticAsset {
  filePath: string;
  contentType: string;
  cacheControl: string;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".cjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

export function contentTypeForFile(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? "application/octet-stream";
}

function isInsideRoot(rootDir: string, candidatePath: string): boolean {
  const rel = path.relative(rootDir, candidatePath);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Safely resolve a `gamestudio://localhost/...` pathname inside `webDistDir`.
 * Rejects path traversal attempts and falls back to `index.html` for extensionless SPA routes.
 */
export function resolveStaticAssetPath(
  webDistDir: string,
  requestPathname: string,
): ResolvedStaticAsset | null {
  const resolvedRoot = path.resolve(webDistDir);
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPathname || "/");
  } catch {
    return null;
  }
  if (decoded.includes("\0")) {
    return null;
  }

  const normalized = decoded.replace(/\\/g, "/");
  const stripped = normalized.replace(/^\/+/, "");
  if (stripped.split("/").some((seg) => seg === "..")) {
    return null;
  }

  const indexPath = path.join(resolvedRoot, "index.html");
  if (!stripped || stripped === "index.html") {
    if (!fs.existsSync(indexPath)) return null;
    return {
      filePath: indexPath,
      contentType: "text/html; charset=utf-8",
      cacheControl: "no-store, no-cache, must-revalidate",
    };
  }

  const candidate = path.resolve(resolvedRoot, stripped);
  if (!isInsideRoot(resolvedRoot, candidate)) {
    return null;
  }

  try {
    const stat = fs.statSync(candidate);
    if (stat.isFile()) {
      const isAsset = stripped.startsWith("assets/");
      return {
        filePath: candidate,
        contentType: contentTypeForFile(candidate),
        cacheControl: isAsset
          ? "public, max-age=31536000, immutable"
          : "no-store, no-cache, must-revalidate",
      };
    }
  } catch {
    // fall through to SPA check
  }

  if (!path.extname(stripped) && fs.existsSync(indexPath)) {
    return {
      filePath: indexPath,
      contentType: "text/html; charset=utf-8",
      cacheControl: "no-store, no-cache, must-revalidate",
    };
  }

  return null;
}

export async function handleGameStudioProtocolRequest(
  webDistDir: string,
  requestUrl: string,
): Promise<Response> {
  if (/(?:^|[\\/])(?:\.\.|%2e%2e)(?:[\\/?#]|$)/i.test(requestUrl)) {
    return new Response("Not Found", { status: 404 });
  }
  let parsed: URL;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }
  if (parsed.hostname && parsed.hostname !== "localhost") {
    return new Response("Forbidden Host", { status: 403 });
  }
  const resolved = resolveStaticAssetPath(webDistDir, parsed.pathname);
  if (!resolved) {
    return new Response("Not Found", { status: 404 });
  }
  try {
    const body = fs.readFileSync(resolved.filePath);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": resolved.contentType,
        "Cache-Control": resolved.cacheControl,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Internal Server Error", { status: 500 });
  }
}
