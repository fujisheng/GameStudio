import fs from "node:fs";
import path from "node:path";
import {
  CapabilityCategorySchema,
  CapabilityCliSpecSchema,
  CapabilityCuiSpecSchema,
  CapabilityEngineRoleSchema,
  CapabilityOwnerRoleSchema,
  CapabilityPromptLayersSchema,
  CapabilityUiSpecSchema,
  ProjectEngineTypeSchema,
  SchedulingTaskTypeSchema,
  SkillExternalToolSpecSchema,
  type CapabilityCategory,
  type DiscoveredLocalSkill,
  type ProjectEngineType,
  type SchedulingTaskType,
  type SkillExternalToolSpec,
} from "@gamestudio/protocol";

const MAX_DISCOVERED_SKILLS = 50;
const MAX_SKILL_MD_BYTES = 128 * 1024;
const AGENTS_MD_PREVIEW_LEN = 500;

export interface LocalProjectInspection {
  localPath: string;
  exists: boolean;
  isDirectory: boolean;
  isGitRepo: boolean;
  detectedEngine: ProjectEngineType;
  hasAgentsMd: boolean;
  agentsMdPreview: string | null;
  discoveredSkills: DiscoveredLocalSkill[];
}

interface ParsedSkillFrontmatter {
  name?: string;
  description?: string;
  category?: CapabilityCategory;
  engines?: ProjectEngineType[];
  taskTypes?: SchedulingTaskType[];
  genres?: string[];
  license?: string;
  upstream?: string;
  checklist?: string[];
  expectedOutputs?: string[];
  requiredTools?: string[];
  requiredLocks?: string[];
  body: string;
}

function stripQuotes(val: string): string {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseInlineList(val: string): string[] {
  let inner = val.trim();
  if (inner.startsWith("[") && inner.endsWith("]")) {
    inner = inner.slice(1, -1);
  }
  return inner
    .split(/[,，]/)
    .map((item) => stripQuotes(item))
    .filter(Boolean);
}

function parseSkillFrontmatter(raw: string): ParsedSkillFrontmatter {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { body: raw };
  }
  const endIdx = normalized.indexOf("\n---\n", 4);
  if (endIdx < 0) {
    return { body: raw };
  }
  const fmText = normalized.slice(4, endIdx);
  const body = normalized.slice(endIdx + 5).trimStart();
  const scalarFields = new Map<string, string>();
  const listFields = new Map<string, string[]>();
  let currentListKey: string | null = null;

  for (const rawLine of fmText.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    if (/^-\s+/.test(trimmed) && currentListKey) {
      const item = stripQuotes(trimmed.replace(/^-\s+/, ""));
      if (item) {
        const list = listFields.get(currentListKey) ?? [];
        list.push(item);
        listFields.set(currentListKey, list);
      }
      continue;
    }

    const colon = rawLine.indexOf(":");
    if (colon <= 0) {
      currentListKey = null;
      continue;
    }
    const key = rawLine.slice(0, colon).trim().toLowerCase();
    const valRaw = rawLine.slice(colon + 1).trim();
    if (!valRaw) {
      currentListKey = key;
      if (!listFields.has(key)) {
        listFields.set(key, []);
      }
      continue;
    }

    currentListKey = null;
    if (valRaw.startsWith("[") && valRaw.endsWith("]")) {
      listFields.set(key, parseInlineList(valRaw));
    } else {
      scalarFields.set(key, stripQuotes(valRaw));
    }
  }

  const readList = (...keys: string[]): string[] | undefined => {
    for (const k of keys) {
      const arr = listFields.get(k);
      if (arr && arr.length > 0) return arr;
      const scalar = scalarFields.get(k);
      if (scalar) {
        const parsed = parseInlineList(scalar);
        if (parsed.length > 0) return parsed;
      }
    }
    return undefined;
  };

  const catRaw = scalarFields.get("category");
  const catParsed = catRaw ? CapabilityCategorySchema.safeParse(catRaw.toLowerCase()) : null;

  const rawEngines = readList("engines", "engine");
  const engines = rawEngines
    ?.map((e) => ProjectEngineTypeSchema.safeParse(e.toLowerCase()))
    .filter((r): r is { success: true; data: ProjectEngineType } => r.success)
    .map((r) => r.data);

  const rawTaskTypes = readList("task_types", "tasktypes");
  const taskTypes = rawTaskTypes
    ?.map((t) => SchedulingTaskTypeSchema.safeParse(t.toLowerCase()))
    .filter((r): r is { success: true; data: SchedulingTaskType } => r.success)
    .map((r) => r.data);

  return {
    name: scalarFields.get("name"),
    description: scalarFields.get("description"),
    category: catParsed?.success ? catParsed.data : undefined,
    engines: engines && engines.length > 0 ? Array.from(new Set(engines)) : undefined,
    taskTypes: taskTypes && taskTypes.length > 0 ? Array.from(new Set(taskTypes)) : undefined,
    genres: readList("genres", "genre"),
    license: scalarFields.get("license"),
    upstream: scalarFields.get("upstream"),
    checklist: readList("checklist"),
    expectedOutputs: readList("expected_outputs", "expectedoutputs"),
    requiredTools: readList("required_tools", "requiredtools"),
    requiredLocks: readList("required_locks", "requiredlocks"),
    body,
  };
}

function inferSkillCategory(slug: string, text: string): CapabilityCategory {
  const haystack = `${slug}\n${text}`.toLowerCase();
  if (
    /\b(ui|ugui|fui|art|psd|video|thumbnail|imagegen|sprite|3d|shader)\b/.test(
      haystack,
    ) ||
    /生图|卡面|头像|绿幕|预制体/.test(haystack)
  ) {
    return "art";
  }
  if (
    /\b(xlsx|excel|config|table|dsl)\b/.test(haystack) ||
    /配置表|导表|数值/.test(haystack)
  ) {
    return "config";
  }
  if (
    /\b(qa|automator|smoke|test|battle[-_ ]sim|level[-_ ]tuning)\b/.test(
      haystack,
    ) ||
    /测试|自动化|心流调优|战斗模拟/.test(haystack)
  ) {
    return "qa";
  }
  if (
    /\b(verify|ability|module|compile|build|code|unitycli|refactor)\b/.test(
      haystack,
    ) ||
    /编译|代码|技能模块/.test(haystack)
  ) {
    return "engineering";
  }
  if (/\b(plan|brainstorm|design|spec)\b/.test(haystack) || /策划|设计/.test(haystack)) {
    return "design";
  }
  if (/\b(workflow|orchestr|pipeline)\b/.test(haystack)) {
    return "workflow";
  }
  return "general";
}

function inferRequiredLocks(
  slug: string,
  text: string,
  declaredEngines?: ProjectEngineType[],
): string[] {
  const haystack = `${slug}\n${text}`.toLowerCase();
  const locks: string[] = [];
  const explicitlyNonUnity =
    Boolean(declaredEngines && declaredEngines.length > 0) &&
    !declaredEngines!.includes("unity");
  if (
    !explicitlyNonUnity &&
    (/\b(unitycli|unity-ui-automator|ui\.web_to_ugui_prefab|fui-cli|battle_sim|combat-sim|unity-compile-verify)\b/.test(
      haystack,
    ) ||
      /unity\s*编辑器/.test(haystack))
  ) {
    locks.push("unity-editor");
  }
  if (
    /\b(xlsx|xlsx-cli|export[-_ ]config|config[-_ ]manager)\b/.test(haystack) ||
    /配置表|导出\s*\.bytes/.test(haystack)
  ) {
    locks.push("excel-config");
  }
  return locks;
}

const ENGINE_SCAN_SKIP_DIRS = new Set([
  ".git",
  ".gamestudio",
  "node_modules",
  "Library",
  "Temp",
  "dist",
  "build",
  "artifacts",
  "Logs",
  "obj",
]);

function hasUnityMarkers(dirPath: string): boolean {
  if (fs.existsSync(path.join(dirPath, "ProjectSettings", "ProjectVersion.txt"))) {
    return true;
  }
  if (
    fs.existsSync(path.join(dirPath, "Assets")) &&
    fs.existsSync(path.join(dirPath, "ProjectSettings"))
  ) {
    return true;
  }
  const manifestPath = path.join(dirPath, "Packages", "manifest.json");
  if (fs.existsSync(manifestPath)) {
    try {
      const content = fs.readFileSync(manifestPath, "utf8");
      if (/com\.unity\./i.test(content)) {
        return true;
      }
    } catch {
      // Ignore unreadable manifest
    }
  }
  return false;
}

function hasUnrealMarkers(dirPath: string, scanDirectory = true): boolean {
  if (
    fs.existsSync(path.join(dirPath, "Config", "DefaultEngine.ini")) &&
    fs.existsSync(path.join(dirPath, "Content"))
  ) {
    return true;
  }
  if (!scanDirectory) {
    return false;
  }
  try {
    const entries = fs.readdirSync(dirPath);
    return entries.some((name) => name.toLowerCase().endsWith(".uproject"));
  } catch {
    return false;
  }
}

export function detectEngineType(
  resolvedPath: string,
  options?: { scanChildren?: boolean },
): ProjectEngineType {
  const scanChildren = options?.scanChildren !== false;
  if (hasUnityMarkers(resolvedPath)) {
    return "unity";
  }
  if (fs.existsSync(path.join(resolvedPath, "project.godot"))) {
    return "godot";
  }
  if (hasUnrealMarkers(resolvedPath, scanChildren)) {
    return "unreal";
  }

  // Scan 1-level subdirectories for multi-folder game repos (e.g. Client/, UnityClient/, Game/)
  if (scanChildren) {
    try {
      const entries = fs.readdirSync(resolvedPath, { withFileTypes: true });
      let checked = 0;
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith(".") || ENGINE_SCAN_SKIP_DIRS.has(entry.name)) {
          continue;
        }
        checked += 1;
        if (checked > 24) break;
        const subDir = path.join(resolvedPath, entry.name);
        if (hasUnityMarkers(subDir)) {
          return "unity";
        }
        if (fs.existsSync(path.join(subDir, "project.godot"))) {
          return "godot";
        }
        if (hasUnrealMarkers(subDir)) {
          return "unreal";
        }
      }
    } catch {
      // 忽略目录枚举异常
    }
  }

  if (fs.existsSync(path.join(resolvedPath, "package.json"))) {
    return "web";
  }
  return "custom";
}

function scanAgentsSkillsDir(resolvedPath: string): DiscoveredLocalSkill[] {
  const candidateRoots = [
    path.join(resolvedPath, ".agents", "skills"),
    path.join(resolvedPath, ".claude", "skills"),
  ];

  const discovered: DiscoveredLocalSkill[] = [];
  const seenSlugs = new Set<string>();

  for (const rootDir of candidateRoots) {
    if (!fs.existsSync(rootDir)) {
      continue;
    }
    let dirEntries: fs.Dirent[];
    try {
      dirEntries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of dirEntries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (discovered.length >= MAX_DISCOVERED_SKILLS) {
        break;
      }
      if (!entry.isDirectory()) {
        continue;
      }
      const skillFile = path.join(rootDir, entry.name, "SKILL.md");
      if (!fs.existsSync(skillFile)) {
        continue;
      }
      try {
        const stat = fs.statSync(skillFile);
        if (!stat.isFile() || stat.size > MAX_SKILL_MD_BYTES) {
          continue;
        }
        const raw = fs.readFileSync(skillFile, "utf8");
        const parsed = parseSkillFrontmatter(raw);
        const isAsciiSlug = Boolean(
          parsed.name && /^[a-z0-9][a-z0-9._-]*$/i.test(parsed.name.trim()),
        );
        const slugSource = isAsciiSlug ? parsed.name! : entry.name;
        const slug = slugSource
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9._-]+/g, "-")
          .replace(/^-+|-+$/g, "");
        if (!slug || seenSlugs.has(slug)) {
          continue;
        }
        seenSlugs.add(slug);

        const titleName = parsed.name?.trim() || entry.name;
        const description = parsed.description?.trim() || "";
        const category =
          parsed.category ??
          inferSkillCategory(
            slug,
            `${description}\n${parsed.body.slice(0, 600)}`,
          );
        const requiredLocks =
          parsed.requiredLocks ??
          inferRequiredLocks(
            slug,
            `${description}\n${parsed.body.slice(0, 1200)}`,
            parsed.engines,
          );
        const tags = Array.from(
          new Set([
            category,
            "local-sync",
            ...(parsed.engines ?? []),
            ...(parsed.taskTypes ?? []),
            ...(parsed.genres ?? []),
          ]),
        );

        let manifestData: Record<string, unknown> | null = null;
        const manifestFile = path.join(rootDir, entry.name, "capability.manifest.json");
        if (fs.existsSync(manifestFile)) {
          try {
            manifestData = JSON.parse(fs.readFileSync(manifestFile, "utf8")) as Record<string, unknown>;
          } catch {
            manifestData = null;
          }
        }

        const engineRoleParsed = manifestData?.engineRole
          ? CapabilityEngineRoleSchema.safeParse(manifestData.engineRole)
          : null;
        const ownerRoleParsed = manifestData?.ownerRole
          ? CapabilityOwnerRoleSchema.safeParse(manifestData.ownerRole)
          : null;
        const cliSpecParsed = manifestData?.cliSpec
          ? CapabilityCliSpecSchema.safeParse(manifestData.cliSpec)
          : null;
        const cuiSpecParsed = manifestData?.cuiSpec
          ? CapabilityCuiSpecSchema.safeParse(manifestData.cuiSpec)
          : null;
        const uiSpecParsed = manifestData?.uiSpec
          ? CapabilityUiSpecSchema.safeParse(manifestData.uiSpec)
          : null;
        const promptLayersParsed = manifestData?.promptLayers
          ? CapabilityPromptLayersSchema.safeParse(manifestData.promptLayers)
          : null;
        const manifestExternalTools = Array.isArray(manifestData?.externalTools)
          ? manifestData.externalTools
              .map((item) => SkillExternalToolSpecSchema.safeParse(item))
              .filter((r): r is { success: true; data: SkillExternalToolSpec } => r.success)
              .map((r) => r.data)
          : undefined;
        const manifestDisplayName =
          typeof manifestData?.name === "string" && manifestData.name.trim()
            ? manifestData.name.trim()
            : titleName;
        const manifestLocks = Array.isArray(manifestData?.requiredLocks)
          ? manifestData.requiredLocks.map(String)
          : requiredLocks;

        discovered.push({
          slug,
          name: manifestDisplayName,
          description,
          contentMd: parsed.body || raw,
          sourcePath: path.relative(resolvedPath, skillFile) || skillFile,
          category,
          requiredLocks: manifestLocks,
          requiredTools: parsed.requiredTools ?? [],
          tags,
          ...(parsed.engines ? { engines: parsed.engines } : {}),
          ...(parsed.taskTypes ? { taskTypes: parsed.taskTypes } : {}),
          ...(parsed.genres ? { genres: parsed.genres } : {}),
          ...(parsed.license ? { license: parsed.license } : {}),
          ...(parsed.upstream ? { upstream: parsed.upstream } : {}),
          ...(parsed.checklist ? { checklist: parsed.checklist } : {}),
          ...(parsed.expectedOutputs
            ? { expectedOutputs: parsed.expectedOutputs }
            : {}),
          ...(manifestExternalTools ? { externalTools: manifestExternalTools } : {}),
          ...(engineRoleParsed?.success ? { engineRole: engineRoleParsed.data } : {}),
          ...(ownerRoleParsed?.success ? { ownerRole: ownerRoleParsed.data } : {}),
          ...(cliSpecParsed?.success ? { cliSpec: cliSpecParsed.data } : {}),
          ...(cuiSpecParsed?.success ? { cuiSpec: cuiSpecParsed.data } : {}),
          ...(uiSpecParsed?.success ? { uiSpec: uiSpecParsed.data } : {}),
          ...(promptLayersParsed?.success ? { promptLayers: promptLayersParsed.data } : {}),
        });
      } catch {
        // 单文件损坏不影响整体目录探测
      }
    }
  }

  return discovered;
}

/** 扫描本地项目目录的引擎类型、AGENTS.md 与 .agents/skills */
export function scanLocalProject(
  rawLocalPath: string,
  scanSkills = true,
): LocalProjectInspection {
  let trimmed = rawLocalPath.trim();
  if (process.platform === "win32" && /^[A-Za-z]:$/.test(trimmed)) {
    trimmed = `${trimmed[0]!.toUpperCase()}:\\`;
  }
  const resolvedPath = path.resolve(trimmed);
  if (!fs.existsSync(resolvedPath)) {
    return {
      localPath: resolvedPath,
      exists: false,
      isDirectory: false,
      isGitRepo: false,
      detectedEngine: "custom",
      hasAgentsMd: false,
      agentsMdPreview: null,
      discoveredSkills: [],
    };
  }

  const stat = fs.statSync(resolvedPath);
  if (!stat.isDirectory()) {
    return {
      localPath: resolvedPath,
      exists: true,
      isDirectory: false,
      isGitRepo: false,
      detectedEngine: "custom",
      hasAgentsMd: false,
      agentsMdPreview: null,
      discoveredSkills: [],
    };
  }

  const isGitRepo = fs.existsSync(path.join(resolvedPath, ".git"));
  const detectedEngine = detectEngineType(resolvedPath);
  const rootAgentsPath = path.join(resolvedPath, "AGENTS.md");
  const managedAgentsPath = path.join(resolvedPath, ".gamestudio", "AGENTS.md");
  const agentsPath =
    fs.existsSync(rootAgentsPath) && fs.statSync(rootAgentsPath).isFile()
      ? rootAgentsPath
      : fs.existsSync(managedAgentsPath) &&
          fs.statSync(managedAgentsPath).isFile()
        ? managedAgentsPath
        : rootAgentsPath;
  const hasAgentsMd =
    fs.existsSync(agentsPath) && fs.statSync(agentsPath).isFile();
  let agentsMdPreview: string | null = null;
  if (hasAgentsMd) {
    try {
      const content = fs.readFileSync(agentsPath, "utf8").trim();
      agentsMdPreview = content.slice(0, AGENTS_MD_PREVIEW_LEN);
    } catch {
      agentsMdPreview = null;
    }
  }

  const discoveredSkills = scanSkills ? scanAgentsSkillsDir(resolvedPath) : [];

  return {
    localPath: resolvedPath,
    exists: true,
    isDirectory: true,
    isGitRepo,
    detectedEngine,
    hasAgentsMd,
    agentsMdPreview,
    discoveredSkills,
  };
}
