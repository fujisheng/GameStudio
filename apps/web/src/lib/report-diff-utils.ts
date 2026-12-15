import type {
  TaskReportDiffFileStatus,
  TaskReportDiffFileSummary,
  TaskReportDiffFilesResponse,
  TaskReportDiffHunk,
} from "@gamestudio/protocol";

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|avif)$/i;
const BINARY_EXT_RE =
  /\.(?:bin|dat|exe|dll|so|dylib|wasm|zip|gz|tar|tgz|7z|rar|pdf|png|jpe?g|webp|gif|bmp|ico|avif|mp3|wav|ogg|flac|mp4|webm|mov|ttf|otf|woff2?|glb|gltf|fbx|unitypackage|sqlite|db)$/i;

/** 规范化报告或 Git 返回的相对路径 */
export function normalizeDiffPath(rawPath: string): string {
  const arrowIdx = rawPath.indexOf(" -> ");
  const target = arrowIdx > 0 ? rawPath.slice(arrowIdx + 4) : rawPath;
  return target
    .replace(/\\/g, "/")
    .trim()
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "");
}

function splitRenameArrow(rawPath: string): { path: string; oldPath: string | null } {
  const arrowIdx = rawPath.indexOf(" -> ");
  if (arrowIdx > 0) {
    const oldPart = rawPath.slice(0, arrowIdx).trim();
    const newPart = rawPath.slice(arrowIdx + 4).trim();
    if (oldPart && newPart) {
      return {
        path: normalizeDiffPath(newPart),
        oldPath: normalizeDiffPath(oldPart),
      };
    }
  }
  return { path: normalizeDiffPath(rawPath), oldPath: null };
}

/** 合并任务报告 `changedFiles` 与 Git diff 清单，去重并保留 rename / 状态 / 行数统计 */
export function reconcileReportChangedFiles(
  reportFiles: ReadonlyArray<string>,
  manifest: TaskReportDiffFilesResponse | null | undefined,
): TaskReportDiffFileSummary[] {
  const gitFiles = manifest?.files ?? [];
  if (gitFiles.length === 0) {
    const seen = new Set<string>();
    const fallback: TaskReportDiffFileSummary[] = [];
    const unavailable = Boolean(manifest && manifest.unavailableReason);
    for (const raw of reportFiles) {
      const parsed = splitRenameArrow(raw);
      if (!parsed.path || seen.has(parsed.path)) continue;
      seen.add(parsed.path);
      fallback.push({
        path: parsed.path,
        oldPath: parsed.oldPath,
        status: unavailable ? "unavailable" : "modified",
        additions: 0,
        deletions: 0,
        isBinary: BINARY_EXT_RE.test(parsed.path),
        isImage: IMAGE_EXT_RE.test(parsed.path),
        similarity: null,
        inReport: true,
        inGit: false,
      });
    }
    return fallback;
  }

  const byPath = new Map<string, TaskReportDiffFileSummary>();
  const byOldPath = new Map<string, TaskReportDiffFileSummary>();
  for (const item of gitFiles) {
    byPath.set(normalizeDiffPath(item.path), item);
    if (item.oldPath) {
      byOldPath.set(normalizeDiffPath(item.oldPath), item);
    }
  }

  const claimed = new Set<string>();
  const out: TaskReportDiffFileSummary[] = [];

  for (const raw of reportFiles) {
    const parsed = splitRenameArrow(raw);
    if (!parsed.path) continue;
    const matched =
      byPath.get(parsed.path) ??
      byOldPath.get(parsed.path) ??
      (parsed.oldPath ? byOldPath.get(parsed.oldPath) : undefined);

    if (matched) {
      const key = normalizeDiffPath(matched.path);
      if (claimed.has(key)) continue;
      claimed.add(key);
      out.push({ ...matched, inReport: true });
    } else {
      if (claimed.has(parsed.path)) continue;
      claimed.add(parsed.path);
      out.push({
        path: parsed.path,
        oldPath: parsed.oldPath,
        status: manifest?.unavailableReason ? "unavailable" : "unchanged",
        additions: 0,
        deletions: 0,
        isBinary: BINARY_EXT_RE.test(parsed.path),
        isImage: IMAGE_EXT_RE.test(parsed.path),
        similarity: null,
        inReport: true,
        inGit: false,
      });
    }
  }

  for (const item of gitFiles) {
    const key = normalizeDiffPath(item.path);
    if (claimed.has(key)) continue;
    claimed.add(key);
    out.push(item);
  }

  return out;
}

/** 按路径（或 oldPath）精确匹配文件清单中的条目 */
export function findMatchingDiffFile(
  files: ReadonlyArray<TaskReportDiffFileSummary>,
  targetPath: string | null | undefined,
): TaskReportDiffFileSummary | null {
  if (!targetPath) return null;
  const parsed = splitRenameArrow(targetPath);
  return (
    files.find((f) => normalizeDiffPath(f.path) === parsed.path) ??
    files.find(
      (f) => f.oldPath && normalizeDiffPath(f.oldPath) === parsed.path,
    ) ??
    (parsed.oldPath
      ? files.find(
          (f) =>
            f.oldPath && normalizeDiffPath(f.oldPath) === parsed.oldPath,
        )
      : undefined) ??
    null
  );
}

/** 增量分页追加 Hunk，自动拼接跨页共享同一 header 的连续行 */
export function mergeDiffHunkPages(
  existing: ReadonlyArray<TaskReportDiffHunk>,
  incoming: ReadonlyArray<TaskReportDiffHunk>,
): TaskReportDiffHunk[] {
  if (incoming.length === 0) return [...existing];
  if (existing.length === 0) return incoming.map((h) => ({ ...h, lines: [...h.lines] }));

  const next = existing.map((h) => ({ ...h, lines: [...h.lines] }));
  const firstIncoming = incoming[0]!;
  const lastExisting = next[next.length - 1]!;

  if (lastExisting.header === firstIncoming.header) {
    lastExisting.lines.push(...firstIncoming.lines);
    for (let i = 1; i < incoming.length; i += 1) {
      const h = incoming[i]!;
      next.push({ ...h, lines: [...h.lines] });
    }
    return next;
  }

  for (const h of incoming) {
    next.push({ ...h, lines: [...h.lines] });
  }
  return next;
}

/** 将文件路径拆分为目录前缀与文件名 */
export function splitDiffFilePath(filePath: string): {
  dir: string;
  name: string;
} {
  const norm = filePath.replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  if (idx <= 0) {
    return { dir: "", name: norm };
  }
  return {
    dir: norm.slice(0, idx),
    name: norm.slice(idx + 1),
  };
}

/** 格式化文件字节大小 */
export function formatDiffByteSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return "未知大小";
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface DiffFileStatusMeta {
  code: string;
  label: string;
  badgeClass: string;
}

/** 获取文件变更状态的语义徽章与文案 */
export function getDiffFileStatusMeta(
  status: TaskReportDiffFileStatus,
): DiffFileStatusMeta {
  switch (status) {
    case "added":
      return {
        code: "A",
        label: "新增",
        badgeClass: "gs-badge gs-badge-neutral",
      };
    case "modified":
      return {
        code: "M",
        label: "修改",
        badgeClass: "gs-badge gs-badge-neutral",
      };
    case "deleted":
      return {
        code: "D",
        label: "删除",
        badgeClass: "gs-badge gs-badge-neutral",
      };
    case "renamed":
      return {
        code: "R",
        label: "重命名",
        badgeClass: "gs-badge gs-badge-neutral",
      };
    case "copied":
      return {
        code: "C",
        label: "复制",
        badgeClass: "gs-badge gs-badge-neutral",
      };
    case "type_changed":
      return {
        code: "T",
        label: "类型变更",
        badgeClass: "gs-badge gs-badge-neutral",
      };
    case "unavailable":
      return {
        code: "!",
        label: "不可用",
        badgeClass: "gs-badge gs-badge-neutral",
      };
    case "unchanged":
    default:
      return {
        code: "·",
        label: "无改动",
        badgeClass: "gs-badge gs-badge-neutral",
      };
  }
}
