import { spawn } from "node:child_process";
import type { EgoLocalTaskSpace } from "@gamestudio/protocol";

export interface EgoCliRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

const JSON_MARKER_START = "__GS_EGO_JSON_START__";
const JSON_MARKER_END = "__GS_EGO_JSON_END__";

function extractMarkedJson<T>(stdout: string): T | null {
  const start = stdout.indexOf(JSON_MARKER_START);
  const end = stdout.indexOf(JSON_MARKER_END);
  if (start === -1 || end === -1 || end <= start) {
    return null;
  }
  const raw = stdout.slice(start + JSON_MARKER_START.length, end).trim();
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** 桥接本机已安装的 ego-browser CLI（支持默认已登录桌面实例及命名实例） */
export class EgoCliBridge {
  runNodeScript(
    cliPath: string,
    script: string,
    options: { serverName?: string | null; timeoutMs?: number } = {},
  ): Promise<EgoCliRunResult> {
    const args: string[] = [];
    if (options.serverName?.trim()) {
      args.push(`--ego-server-name=${options.serverName.trim()}`);
    }
    args.push("nodejs", "-e", script);

    const timeoutMs = options.timeoutMs ?? 15_000;
    return new Promise((resolve, reject) => {
      const child = spawn(cliPath, args, {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });

      let stdout = "";
      let stderr = "";
      let finished = false;

      const timer = setTimeout(() => {
        if (!finished) {
          finished = true;
          child.kill("SIGTERM");
          reject(new Error(`ego-browser CLI timed out after ${timeoutMs}ms`));
        }
      }, timeoutMs);

      child.stdout?.on("data", (chunk) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk) => {
        stderr += chunk.toString("utf8");
      });
      child.once("error", (err) => {
        if (!finished) {
          finished = true;
          clearTimeout(timer);
          reject(err);
        }
      });
      child.once("close", (code) => {
        if (!finished) {
          finished = true;
          clearTimeout(timer);
          resolve({
            stdout,
            stderr,
            exitCode: code ?? 1,
          });
        }
      });
    });
  }

  async listLocalTaskSpaces(
    cliPath: string,
    serverName?: string | null,
  ): Promise<EgoLocalTaskSpace[]> {
    const script = `
      const spaces = await listTaskSpaces();
      console.log("${JSON_MARKER_START}" + JSON.stringify(spaces) + "${JSON_MARKER_END}");
    `;
    const res = await this.runNodeScript(cliPath, script, {
      serverName,
      timeoutMs: 12_000,
    });
    if (res.exitCode !== 0) {
      throw new Error(
        res.stderr.trim() || res.stdout.trim() || `ego-browser exited with ${res.exitCode}`,
      );
    }
    const rawSpaces = extractMarkedJson<Array<Record<string, unknown>>>(res.stdout) ?? [];
    return rawSpaces.map((item) => ({
      id:
        typeof item.id === "number" || typeof item.id === "string"
          ? item.id
          : String(item.id ?? ""),
      name: typeof item.name === "string" ? item.name : "",
      ownership: typeof item.ownership === "string" ? item.ownership : "unknown",
      profileId: typeof item.profileId === "string" ? item.profileId : undefined,
      profileName:
        typeof item.profileName === "string" ? item.profileName : undefined,
      recentTabTitles: Array.isArray(item.recentTabTitles)
        ? item.recentTabTitles.filter((x): x is string => typeof x === "string")
        : [],
    }));
  }

  async openUrlInLocalSpace(
    cliPath: string,
    url: string,
    spaceName = "GameStudio Workspace",
  ): Promise<{ title: string; url: string; snapshot: string }> {
    const safeUrl = JSON.stringify(url);
    const safeSpace = JSON.stringify(spaceName);
    const script = `
      const SPACE = ${safeSpace};
      const TARGET_URL = ${safeUrl};
      const existing = (await listTaskSpaces()).find((s) => s.name === SPACE);
      const task = !existing
        ? await createTaskSpace(SPACE)
        : existing.ownership === "user"
          ? await claimTaskSpace(SPACE)
          : existing.ownership === "agentDelegatedToUser"
            ? await takeOverTaskSpace(SPACE)
            : await useTaskSpace(SPACE);
      const page = task.page("p1");
      await page.goto(TARGET_URL);
      const title = await page.title();
      const currentUrl = await page.url();
      const snapshot = await page.snapshot();
      console.log("${JSON_MARKER_START}" + JSON.stringify({ title, url: currentUrl, snapshot }) + "${JSON_MARKER_END}");
    `;
    const res = await this.runNodeScript(cliPath, script, { timeoutMs: 25_000 });
    if (res.exitCode !== 0) {
      throw new Error(
        res.stderr.trim() || res.stdout.trim() || `ego-browser exited with ${res.exitCode}`,
      );
    }
    const parsed = extractMarkedJson<{ title: string; url: string; snapshot: string }>(
      res.stdout,
    );
    if (!parsed) {
      throw new Error("Failed to parse ego-browser CLI response");
    }
    return parsed;
  }

  async handOffLocalSpace(
    cliPath: string,
    spaceName = "GameStudio Workspace",
  ): Promise<void> {
    const safeSpace = JSON.stringify(spaceName);
    const script = `
      const existing = (await listTaskSpaces()).find((s) => s.name === ${safeSpace});
      if (existing && existing.ownership === "agent") {
        const task = await useTaskSpace(${safeSpace});
        await task.handOff();
      }
      console.log("${JSON_MARKER_START}" + JSON.stringify({ ok: true }) + "${JSON_MARKER_END}");
    `;
    await this.runNodeScript(cliPath, script, { timeoutMs: 10_000 });
  }
}
