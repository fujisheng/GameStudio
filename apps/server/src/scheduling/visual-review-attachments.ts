import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  DISPATCH_IMAGE_MAX_BYTES,
  type DispatchActivityId,
  type ModelCapabilityId,
  type SchedulingTaskType,
  type SprintContract,
} from "@gamestudio/protocol";
import {
  sniffImageMimeType,
  type DispatchAttachmentService,
} from "../services/dispatch-attachment-service.js";
import type { PromptImageInput } from "./runtime-driver.js";

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;
const IGNORED_PATH_SEGMENTS_RE =
  /(?:^|\/)(?:node_modules|\.git|dist|build|fixtures|__fixtures__|test-fixtures)(?:\/|$)/i;
const VISUAL_ARTIFACT_DIR_RE =
  /(?:^|\/)(?:artifacts|screenshots|snapshots|previews|ui-reference|visual|verify|filmstrip)(?:\/|$)/i;
const VISUAL_ARTIFACT_NAME_RE =
  /(?:screenshot|screen|preview|visual|verify|blind[-_]?review|filmstrip|slice|atlas|render|hud|ui[-_]?check|light|dark)/i;

function isPathInsideRoot(candidateReal: string, rootReal: string): boolean {
  return (
    candidateReal === rootReal ||
    candidateReal.startsWith(rootReal + path.sep)
  );
}

function normalizeAllowedRoots(
  allowedRoots?: ReadonlyArray<string | null | undefined>,
): string[] {
  if (!allowedRoots || allowedRoots.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of allowedRoots) {
    const clean = raw?.trim();
    if (!clean || !fs.existsSync(clean)) continue;
    try {
      const real = fs.realpathSync(clean);
      if (!seen.has(real)) {
        seen.add(real);
        out.push(real);
      }
    } catch {
      // ignore unreadable root
    }
  }
  return out;
}

/**
 * 安全读取本地图片文件为 ACP PromptImageInput：
 * - 校验 realpath 是否落在 allowedRoots 范围内（防止 ../ 与软链越界）；
 * - 校验常规文件、大小上限与文件头魔数（仅 PNG/JPEG/WebP/GIF）。
 */
export function loadPromptImageFromLocalFile(
  filePath: string,
  options?: {
    allowedRoots?: ReadonlyArray<string | null | undefined>;
    attachmentIdPrefix?: string;
  },
): PromptImageInput | null {
  const clean = filePath.trim();
  if (!clean) return null;

  const allowedRealRoots = normalizeAllowedRoots(options?.allowedRoots);
  if (options?.allowedRoots && allowedRealRoots.length === 0) {
    return null;
  }

  let resolvedCandidate = clean;
  if (!path.isAbsolute(clean)) {
    if (allowedRealRoots.length === 0) {
      return null;
    }
    let foundRel: string | null = null;
    for (const root of allowedRealRoots) {
      const attempt = path.resolve(root, clean);
      if (fs.existsSync(attempt)) {
        foundRel = attempt;
        break;
      }
    }
    if (!foundRel) return null;
    resolvedCandidate = foundRel;
  }

  if (!fs.existsSync(resolvedCandidate)) {
    return null;
  }

  let realPath: string;
  try {
    realPath = fs.realpathSync(resolvedCandidate);
  } catch {
    return null;
  }

  if (
    allowedRealRoots.length > 0 &&
    !allowedRealRoots.some((root) => isPathInsideRoot(realPath, root))
  ) {
    return null;
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(realPath);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size <= 0 || stat.size > DISPATCH_IMAGE_MAX_BYTES) {
    return null;
  }

  let buf: Buffer;
  try {
    buf = fs.readFileSync(realPath);
  } catch {
    return null;
  }
  const mimeType = sniffImageMimeType(buf.subarray(0, 16));
  if (!mimeType) {
    return null;
  }

  const hash = crypto
    .createHash("sha1")
    .update(realPath)
    .digest("hex")
    .slice(0, 12);
  const prefix = options?.attachmentIdPrefix?.trim() || "vimg";
  return {
    attachmentId: `${prefix}-${hash}`,
    name: path.basename(realPath),
    mimeType,
    sizeBytes: buf.length,
    absPath: realPath,
    dataBase64: buf.toString("base64"),
  };
}

/** 判断相对路径是否属于 UI/验收截图或视觉胶片产物（排除测试 fixture 与构建依赖目录） */
export function isVisualScreenshotArtifactPath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, "/").replace(/^\.?\//, "").trim();
  if (!norm || !IMAGE_EXT_RE.test(norm)) return false;
  if (IGNORED_PATH_SEGMENTS_RE.test(norm)) return false;
  if (VISUAL_ARTIFACT_DIR_RE.test(norm)) return true;
  const baseName = path.basename(norm);
  return VISUAL_ARTIFACT_NAME_RE.test(baseName);
}

function listGitChangedImagePaths(
  cwd: string,
  baseGitRef?: string | null,
): string[] {
  if (!cwd || !fs.existsSync(cwd)) return [];
  const files = new Set<string>();
  const runGit = (args: string[]): string => {
    try {
      return execFileSync("git", args, {
        cwd,
        encoding: "utf8",
        timeout: 3_000,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      }).trim();
    } catch {
      return "";
    }
  };

  if (baseGitRef?.trim()) {
    const out = runGit(["diff", "--name-only", `${baseGitRef.trim()}..HEAD`]);
    for (const line of out.split(/\r?\n/)) {
      const clean = line.trim();
      if (clean && IMAGE_EXT_RE.test(clean)) files.add(clean);
    }
  }
  const statusOut = runGit(["status", "--porcelain"]);
  for (const line of statusOut.split(/\r?\n/)) {
    if (line.length < 4) continue;
    let filePart = line.slice(3).trim();
    const arrowIdx = filePart.lastIndexOf(" -> ");
    if (arrowIdx >= 0) {
      filePart = filePart.slice(arrowIdx + 4).trim();
    }
    if (
      filePart.startsWith("\"") &&
      filePart.endsWith("\"") &&
      filePart.length >= 2
    ) {
      filePart = filePart.slice(1, -1);
    }
    if (filePart && IMAGE_EXT_RE.test(filePart)) {
      files.add(filePart);
    }
  }
  return Array.from(files);
}

function listUploadedTicketImageArtifacts(input: {
  db: Database.Database;
  projectId: string;
  taskId: string;
  projectRoot?: string | null;
  artifactsDir?: string | null;
  maxCount: number;
}): PromptImageInput[] {
  if (input.maxCount <= 0) return [];
  let rows: Array<{
    id: string;
    name: string;
    storage_rel_path: string;
    mime_type: string;
  }> = [];
  try {
    rows = input.db
      .prepare(
        `SELECT id, name, storage_rel_path, mime_type
         FROM artifacts
         WHERE project_id = ?
           AND task_id = ?
           AND mime_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(input.projectId, input.taskId, input.maxCount * 2) as typeof rows;
  } catch {
    return [];
  }

  const candidateBases: string[] = [];
  if (input.projectRoot?.trim()) {
    candidateBases.push(
      path.resolve(input.projectRoot.trim(), ".gamestudio", "artifacts"),
    );
  }
  if (input.artifactsDir?.trim()) {
    candidateBases.push(path.resolve(input.artifactsDir.trim()));
  }
  const allowedRoots = normalizeAllowedRoots(candidateBases);
  if (allowedRoots.length === 0) return [];

  const out: PromptImageInput[] = [];
  for (const row of rows) {
    for (const base of allowedRoots) {
      const attempt = path.resolve(base, row.storage_rel_path);
      const loaded = loadPromptImageFromLocalFile(attempt, {
        allowedRoots: [base],
        attachmentIdPrefix: `art-${row.id}`,
      });
      if (loaded) {
        out.push({
          ...loaded,
          attachmentId: row.id,
          name: row.name || loaded.name,
        });
        break;
      }
    }
    if (out.length >= input.maxCount) break;
  }
  return out;
}

export interface ReviewVisualAttachmentsResult {
  images: PromptImageInput[];
  isVisualReview: boolean;
  hasImages: boolean;
  sourcesSummary: string[];
}

/**
 * 为盲审（worker_request_review / automaticPreMerge）按确定性优先级采集真实截图与视觉附件：
 * 1) 显式传入的 screenshotPaths
 * 2) 工单已上传的图片类 artifacts
 * 3) 工单关联的 dispatch_attachments（originMessageId + 全部追单 triggerIds）
 * 4) sprintContract.visualAnchorRefs 中的本地图片路径
 * 5) Worktree diff / 未跟踪图片（仅在视觉上下文或命中截图产物命名规范时纳入）
 *
 * 非视觉工单（无视觉活动/契约/图片附件/截图产物）严格返回 images=[], hasImages=false, isVisualReview=false。
 */
export function collectReviewVisualAttachments(input: {
  db: Database.Database;
  attachments: DispatchAttachmentService;
  ticket: {
    id: string;
    projectId: string;
    activityId?: DispatchActivityId | null;
    taskType?: SchedulingTaskType | null;
    originMessageId?: string | null;
    baseGitRef?: string | null;
    sprintContract?: SprintContract | null;
  };
  ticketTriggerIds: ReadonlyArray<string>;
  worktreeCwd: string;
  projectRoot?: string | null;
  artifactsDir?: string | null;
  explicitScreenshotPaths?: ReadonlyArray<string>;
  explicitVisualReview?: boolean;
  explicitRequiredCapabilities?: ReadonlyArray<ModelCapabilityId>;
  maxImages?: number;
}): ReviewVisualAttachmentsResult {
  const maxImages = input.maxImages ?? 6;
  const isExplicitVisualContext =
    Boolean(input.explicitVisualReview) ||
    Boolean(input.explicitRequiredCapabilities?.includes("vision")) ||
    input.ticket.activityId === "ui_visual" ||
    input.ticket.activityId === "image_create" ||
    input.ticket.taskType === "frontend_ui" ||
    input.ticket.sprintContract?.verificationDomain === "subjective_visual";

  const rootsForExplicit = normalizeAllowedRoots([
    input.worktreeCwd,
    input.projectRoot,
    input.artifactsDir,
    input.projectRoot
      ? path.resolve(input.projectRoot, ".gamestudio", "artifacts")
      : null,
  ]);
  const rootsForWorktree = normalizeAllowedRoots([
    input.worktreeCwd,
    input.projectRoot,
  ]);

  const images: PromptImageInput[] = [];
  const seenAbsPaths = new Set<string>();
  const sourceLabels = new Set<string>();

  const pushUnique = (img: PromptImageInput | null, sourceLabel: string) => {
    if (!img || images.length >= maxImages) return;
    let key = img.absPath;
    try {
      key = fs.realpathSync(img.absPath);
    } catch {
      // keep raw path
    }
    if (seenAbsPaths.has(key)) return;
    seenAbsPaths.add(key);
    images.push(img);
    sourceLabels.add(sourceLabel);
  };

  // 1) Explicit screenshotPaths
  for (const rawPath of input.explicitScreenshotPaths ?? []) {
    if (images.length >= maxImages) break;
    const loaded = loadPromptImageFromLocalFile(rawPath, {
      allowedRoots: rootsForExplicit,
      attachmentIdPrefix: "shot",
    });
    pushUnique(loaded, "explicit_screenshot");
  }

  // 2) Uploaded image artifacts linked to this ticket
  if (images.length < maxImages) {
    const artImgs = listUploadedTicketImageArtifacts({
      db: input.db,
      projectId: input.ticket.projectId,
      taskId: input.ticket.id,
      projectRoot: input.projectRoot,
      artifactsDir: input.artifactsDir,
      maxCount: maxImages - images.length,
    });
    for (const img of artImgs) {
      pushUnique(img, "ticket_artifact");
    }
  }

  // 3) Ticket dispatch attachments (originMessageId + follow-up triggerIds)
  if (images.length < maxImages && input.ticketTriggerIds.length > 0) {
    const attImgs = input.attachments.listPromptImagesForTriggers(
      input.ticket.projectId,
      input.ticketTriggerIds,
    );
    for (const img of attImgs) {
      pushUnique(img, "dispatch_attachment");
    }
  }

  // 4) Sprint Contract visualAnchorRefs pointing to local image files
  if (images.length < maxImages) {
    for (const ref of input.ticket.sprintContract?.visualAnchorRefs ?? []) {
      if (images.length >= maxImages) break;
      const loaded = loadPromptImageFromLocalFile(ref, {
        allowedRoots: rootsForWorktree,
        attachmentIdPrefix: "anchor",
      });
      pushUnique(loaded, "visual_anchor");
    }
  }

  // 5) Git changed / untracked images in worktree
  if (images.length < maxImages && input.worktreeCwd) {
    const changedImgs = listGitChangedImagePaths(
      input.worktreeCwd,
      input.ticket.baseGitRef,
    );
    for (const relPath of changedImgs) {
      if (images.length >= maxImages) break;
      if (!isExplicitVisualContext && !isVisualScreenshotArtifactPath(relPath)) {
        continue;
      }
      const loaded = loadPromptImageFromLocalFile(relPath, {
        allowedRoots: [input.worktreeCwd],
        attachmentIdPrefix: "gitimg",
      });
      pushUnique(loaded, "worktree_screenshot");
    }
  }

  const hasImages = images.length > 0;
  return {
    images,
    hasImages,
    isVisualReview: isExplicitVisualContext || hasImages,
    sourcesSummary: Array.from(sourceLabels),
  };
}

/**
 * 为跨 CLI 只读专家会诊（worker_consult_peer）采集视觉图片附件。
 * 仅在传入 screenshotPaths、focusFiles 指向本地图片或显式视觉请求时附带图片。
 */
export function collectConsultVisualAttachments(input: {
  db: Database.Database;
  attachments: DispatchAttachmentService;
  ticket: {
    id: string;
    projectId: string;
  };
  ticketTriggerIds: ReadonlyArray<string>;
  worktreeCwd: string;
  projectRoot?: string | null;
  artifactsDir?: string | null;
  explicitScreenshotPaths?: ReadonlyArray<string>;
  focusFiles?: ReadonlyArray<string>;
  includeTicketImages?: boolean;
  targetActivity?: DispatchActivityId | null;
  requiredCapabilities?: ReadonlyArray<ModelCapabilityId>;
  maxImages?: number;
}): { images: PromptImageInput[]; hasImages: boolean } {
  const maxImages = input.maxImages ?? 6;
  const roots = normalizeAllowedRoots([
    input.worktreeCwd,
    input.projectRoot,
    input.artifactsDir,
    input.projectRoot
      ? path.resolve(input.projectRoot, ".gamestudio", "artifacts")
      : null,
  ]);

  const images: PromptImageInput[] = [];
  const seenAbsPaths = new Set<string>();
  const pushUnique = (img: PromptImageInput | null) => {
    if (!img || images.length >= maxImages) return;
    let key = img.absPath;
    try {
      key = fs.realpathSync(img.absPath);
    } catch {
      // ignore
    }
    if (seenAbsPaths.has(key)) return;
    seenAbsPaths.add(key);
    images.push(img);
  };

  for (const rawPath of input.explicitScreenshotPaths ?? []) {
    pushUnique(
      loadPromptImageFromLocalFile(rawPath, {
        allowedRoots: roots,
        attachmentIdPrefix: "cshot",
      }),
    );
  }

  for (const focus of input.focusFiles ?? []) {
    if (!IMAGE_EXT_RE.test(focus.trim())) continue;
    pushUnique(
      loadPromptImageFromLocalFile(focus, {
        allowedRoots: roots,
        attachmentIdPrefix: "cfocus",
      }),
    );
  }

  const shouldIncludeTicketImages =
    Boolean(input.includeTicketImages) ||
    input.targetActivity === "ui_visual" ||
    Boolean(input.requiredCapabilities?.includes("vision"));

  if (shouldIncludeTicketImages && images.length < maxImages) {
    if (input.ticketTriggerIds.length > 0) {
      for (const img of input.attachments.listPromptImagesForTriggers(
        input.ticket.projectId,
        input.ticketTriggerIds,
      )) {
        pushUnique(img);
      }
    }
    if (images.length < maxImages) {
      const artImgs = listUploadedTicketImageArtifacts({
        db: input.db,
        projectId: input.ticket.projectId,
        taskId: input.ticket.id,
        projectRoot: input.projectRoot,
        artifactsDir: input.artifactsDir,
        maxCount: maxImages - images.length,
      });
      for (const img of artImgs) {
        pushUnique(img);
      }
    }
  }

  return {
    images,
    hasImages: images.length > 0,
  };
}
