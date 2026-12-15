import fs from "node:fs";
import path from "node:path";
import type {
  CapabilityCategory,
  DiscoveredLocalSkill,
  ProjectEngineType,
} from "@gamestudio/protocol";

const MAX_DISCOVERED_SKILLS = 50;
const MAX_SKILL_MD_BYTES = 128 * 1024;
const AGENTS_MD_PREVIEW_LEN = 500;

export interface InspectLocalPathResult {
  localPath: string;
  exists: boolean;
  isDirectory: boolean;
  isGitRepo: boolean;
  detectedEngine: ProjectEngineType;
  hasAgentsMd: boolean;
  agentsMdPreview: string | null;
  discoveredSkills: DiscoveredLocalSkill[];
}

function parseSkillFrontmatter(raw: string): {
  name?: string;
  description?: string;
  body: string;
} {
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
  let name: string | undefined;
  let description: string | undefined;

  for (const line of fmText.split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) {
      continue;
    }
    const key = line.slice(0, colon).trim().toLowerCase();
    let val = line.slice(colon + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key === "name" && val) {
      name = val;
    } else if (key === "description" && val) {
      description = val;
    }
  }
  return { name, description, body };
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

function inferRequiredLocks(slug: string, text: string): string[] {
  const haystack = `${slug}\n${text}`.toLowerCase();
  const locks: string[] = [];
  if (
    /\b(unitycli|unity-ui-automator|ui\.web_to_ugui_prefab|fui-cli|battle_sim|combat-sim|verify)\b/.test(
      haystack,
    ) ||
    /unity\s*编辑器|编译验证/.test(haystack)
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

function detectEngineType(resolvedPath: string): ProjectEngineType {
  if (
    fs.existsSync(path.join(resolvedPath, "ProjectSettings", "ProjectVersion.txt")) ||
    fs.existsSync(
      path.join(resolvedPath, "Client", "ProjectSettings", "ProjectVersion.txt"),
    ) ||
    fs.existsSync(path.join(resolvedPath, "Client", "Assets"))
  ) {
    return "unity";
  }
  if (fs.existsSync(path.join(resolvedPath, "project.godot"))) {
    return "godot";
  }
  try {
    const entries = fs.readdirSync(resolvedPath);
    if (entries.some((name) => name.toLowerCase().endsWith(".uproject"))) {
      return "unreal";
    }
  } catch {
    // 忽略读取异常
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
        const slug = (parsed.name || entry.name)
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
        const category = inferSkillCategory(slug, `${description}\n${parsed.body.slice(0, 600)}`);
        const requiredLocks = inferRequiredLocks(slug, `${description}\n${parsed.body.slice(0, 1200)}`);

        discovered.push({
          slug,
          name: titleName,
          description,
          contentMd: parsed.body || raw,
          sourcePath: path.relative(resolvedPath, skillFile) || skillFile,
          category,
          requiredLocks,
          requiredTools: [],
          tags: [category, "local-sync"],
        });
      } catch {
        // 单文件损坏不影响整体目录探测
      }
    }
  }

  return discovered;
}

/** 探测 Runner 本机项目目录结构、引擎类型、AGENTS.md 与 .agents/skills */
export function inspectLocalProjectPath(
  rawLocalPath: string,
  scanSkills = true,
): InspectLocalPathResult {
  const resolvedPath = path.resolve(rawLocalPath.trim());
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
  const agentsPath = path.join(resolvedPath, "AGENTS.md");
  const hasAgentsMd = fs.existsSync(agentsPath) && fs.statSync(agentsPath).isFile();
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
