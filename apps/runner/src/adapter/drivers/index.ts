import fs from "node:fs";
import path from "node:path";
import type { CliTemplate } from "../../config.js";
import type { CliDriver, InstalledAgentInfo } from "../types.js";
import {
  AntigravityDriver,
  createTemplateDriver,
  type CliTemplateConfig,
} from "./antigravity.js";
import { ClaudeDriver } from "./claude.js";
import { CodexDriver } from "./codex.js";
import { OpenCodeDriver } from "./opencode.js";

async function isExecutableFile(candidatePath: string): Promise<boolean> {
  try {
    const stat = await fs.promises.stat(candidatePath);
    if (!stat.isFile()) {
      return false;
    }
    if (process.platform === "win32") {
      await fs.promises.access(candidatePath, fs.constants.F_OK);
      return true;
    }
    await fs.promises.access(candidatePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function getPathCandidatesForName(binName: string): string[] {
  if (path.isAbsolute(binName) || binName.includes(path.sep) || binName.includes("/")) {
    return [path.resolve(binName)];
  }

  const pathEnv = process.env.PATH ?? "";
  const dirs = pathEnv.split(path.delimiter).filter((d) => d.length > 0);
  const candidates: string[] = [];

  if (process.platform === "win32") {
    const hasExt = path.extname(binName).length > 0;
    const pathExts = hasExt
      ? [""]
      : (process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM")
          .split(";")
          .filter(Boolean);
    for (const dir of dirs) {
      for (const ext of pathExts) {
        candidates.push(path.join(dir, `${binName}${ext}`));
      }
    }
  } else {
    for (const dir of dirs) {
      candidates.push(path.join(dir, binName));
    }
  }

  return candidates;
}

/** 异步探测单个 CLI 可执行文件路径 */
export async function resolveExecutablePath(
  agentId: string,
  driver: CliDriver,
  cliPaths: Record<string, string> = {},
  cliTemplates: Record<string, CliTemplate | CliTemplateConfig> = {},
): Promise<{
  available: boolean;
  binPath: string;
  source: InstalledAgentInfo["source"];
}> {
  const configuredPath = cliPaths[agentId]?.trim();
  if (configuredPath) {
    const candidates = getPathCandidatesForName(configuredPath);
    for (const candidate of candidates) {
      if (await isExecutableFile(candidate)) {
        return { available: true, binPath: candidate, source: "config" };
      }
    }
    return {
      available: false,
      binPath: path.resolve(configuredPath),
      source: "config",
    };
  }

  const template = cliTemplates[agentId];
  const rawBin = template?.bin?.trim() || driver.defaultBin;
  const source: InstalledAgentInfo["source"] = template ? "template" : "path";

  const candidates = getPathCandidatesForName(rawBin);
  for (const candidate of candidates) {
    if (await isExecutableFile(candidate)) {
      return { available: true, binPath: candidate, source };
    }
  }

  return {
    available: false,
    binPath: rawBin,
    source,
  };
}

/** CLI 驱动注册中心与本机可用 Agent 异步探活器 */
export class DriverRegistry {
  private readonly drivers = new Map<string, CliDriver>();

  constructor(initialDrivers: CliDriver[] = []) {
    for (const driver of initialDrivers) {
      this.registerDriver(driver);
    }
  }

  registerDriver(driver: CliDriver): void {
    this.drivers.set(driver.name, driver);
  }

  hasDriver(agentId: string): boolean {
    return (
      this.drivers.has(agentId) ||
      (agentId === "opencode2" && this.drivers.has("opencode"))
    );
  }

  getDriver(agentId: string): CliDriver {
    const direct = this.drivers.get(agentId);
    if (direct) {
      return direct;
    }
    if (agentId === "opencode2") {
      const base = this.drivers.get("opencode");
      if (base) {
        return new OpenCodeDriver("opencode2");
      }
    }
    throw new Error(`Unsupported CLI driver for agent '${agentId}'`);
  }

  listDrivers(): CliDriver[] {
    return Array.from(this.drivers.values());
  }

  /** 应用自定义 CliTemplate 覆盖并异步探活所有已注册 Agent */
  async discoverAgents(
    cliPaths: Record<string, string> = {},
    cliTemplates: Record<string, CliTemplate | CliTemplateConfig> = {},
  ): Promise<InstalledAgentInfo[]> {
    const effectiveDrivers = new Map<string, CliDriver>(this.drivers);
    for (const [agentId, template] of Object.entries(cliTemplates)) {
      effectiveDrivers.set(agentId, createTemplateDriver(agentId, template));
    }
    if (
      (cliPaths.opencode2 || cliTemplates.opencode2) &&
      !effectiveDrivers.has("opencode2")
    ) {
      effectiveDrivers.set("opencode2", new OpenCodeDriver("opencode2"));
    }

    const entries = Array.from(effectiveDrivers.entries());
    return Promise.all(
      entries.map(async ([agentId, driver]) => {
        const probe = await resolveExecutablePath(
          agentId,
          driver,
          cliPaths,
          cliTemplates,
        );
        return {
          agentId,
          driverName: driver.name,
          displayName: driver.displayName,
          binPath: probe.binPath,
          available: probe.available,
          supportsBidirectionalStream: driver.supportsBidirectionalStream,
          supportsMcpConfig: driver.supportsMcpConfig,
          source: probe.source,
        };
      }),
    );
  }
}

/** 创建预装 Claude / Codex / OpenCode / Antigravity 四大内置驱动的注册表 */
export function createDefaultDriverRegistry(): DriverRegistry {
  return new DriverRegistry([
    new ClaudeDriver(),
    new CodexDriver(),
    new OpenCodeDriver("opencode"),
    new AntigravityDriver(),
  ]);
}
