#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBrowserCliConfig } from "./config.js";
import { BrowserRpcClient } from "./rpc-client.js";
import { runBrowserScript } from "./run-executor.js";
import { buildSkillGuide } from "./skill-guide.js";
import { formatSpacesSummaryLine } from "./summary.js";
import {
  BROWSER_CLI_VERSION,
  BrowserCliError,
  EXIT_CODES,
  type BrowserCliExitCode,
} from "./types.js";

export interface ParsedCliInvocation {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export function parseCliArgs(argv: ReadonlyArray<string>): ParsedCliInvocation {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const booleanFlags = new Set([
    "json",
    "isolated",
    "full-page",
    "help",
    "version",
    "clear",
  ]);
  const valueFlags = new Set([
    "space",
    "page",
    "scope",
    "out",
    "reason",
    "keep",
    "timeout",
    "e",
    "eval",
    "limit",
  ]);

  let i = 0;
  let stopFlags = false;
  while (i < argv.length) {
    const token = argv[i]!;
    if (!stopFlags && token === "--") {
      stopFlags = true;
      i += 1;
      continue;
    }
    if (!stopFlags && token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      const key = eqIdx >= 0 ? token.slice(2, eqIdx) : token.slice(2);
      if (eqIdx >= 0) {
        flags[key] = token.slice(eqIdx + 1);
      } else if (booleanFlags.has(key)) {
        flags[key] = true;
      } else if (valueFlags.has(key)) {
        const next = argv[i + 1];
        if (next === undefined) {
          throw new BrowserCliError(
            "INVALID_ARGS",
            `参数 --${key} 缺少取值`,
            EXIT_CODES.USAGE,
          );
        }
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
      i += 1;
      continue;
    }
    if (!stopFlags && token === "-e") {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new BrowserCliError("INVALID_ARGS", "参数 -e 缺少脚本文本", EXIT_CODES.USAGE);
      }
      flags.e = next;
      i += 2;
      continue;
    }
    if (!stopFlags && (token === "-h" || token === "-v")) {
      flags[token === "-h" ? "help" : "version"] = true;
      i += 1;
      continue;
    }
    positionals.push(token);
    i += 1;
  }

  const command = positionals[0] ?? "help";
  return { command, positionals: positionals.slice(1), flags };
}

function getStringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === "string" ? val : undefined;
}

function printTopHelp(): string {
  return [
    `gs-browser v${BROWSER_CLI_VERSION} — GameStudio Built-in Browser CLI`,
    "",
    "Usage:",
    "  gs-browser skill",
    "  gs-browser status [--json]",
    "  gs-browser spaces [--json]",
    "  gs-browser open <url> [--space <name>] [--isolated]",
    "  gs-browser snapshot [--space <name>] [--page p1] [--scope viewport|full_page|interactive]",
    "  gs-browser click <target> [--space <name>] [--page p1]",
    "  gs-browser fill <target> <value> [--space <name>] [--page p1]",
    "  gs-browser eval <js> [--space <name>] [--page p1]",
    "  gs-browser screenshot [--space <name>] [--page p1] [--out <path>] [--full-page]",
    "  gs-browser handoff --space <name> --reason <text>",
    "  gs-browser finish --space <name> [--keep p1,p2]",
    "  gs-browser run (-e <code> | <file> | <stdin>) [--space <name>] [--timeout <ms>] [--json]",
  ].join("\n");
}

async function readStdinText(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export interface CliIo {
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  env?: NodeJS.ProcessEnv;
  stdinText?: string;
}

export async function executeCli(
  argv: ReadonlyArray<string>,
  io: CliIo = {},
): Promise<BrowserCliExitCode> {
  const stdout = io.stdout ?? ((s: string) => process.stdout.write(`${s}\n`));
  const stderr = io.stderr ?? ((s: string) => process.stderr.write(`${s}\n`));
  const env = io.env ?? process.env;

  let parsed: ParsedCliInvocation;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    const cliErr =
      err instanceof BrowserCliError
        ? err
        : new BrowserCliError("INVALID_ARGS", err instanceof Error ? err.message : String(err), EXIT_CODES.USAGE);
    stderr(`error [${cliErr.code}]: ${cliErr.message}`);
    return cliErr.exitCode;
  }

  const jsonMode = parsed.flags.json === true;
  if (parsed.flags.version === true) {
    stdout(BROWSER_CLI_VERSION);
    return EXIT_CODES.OK;
  }
  if (parsed.flags.help === true || parsed.command === "help") {
    stdout(printTopHelp());
    return EXIT_CODES.OK;
  }
  if (parsed.command === "skill") {
    stdout(buildSkillGuide());
    return EXIT_CODES.OK;
  }

  let client: BrowserRpcClient | null = null;
  const emitJson = (
    ok: boolean,
    exitCode: BrowserCliExitCode,
    payload: { logs?: string[]; result?: unknown; error?: { code: string; message: string } },
  ) => {
    const spaces = client?.getSpacesSummary() ?? [];
    stdout(
      JSON.stringify({
        ok,
        exitCode,
        logs: payload.logs ?? [],
        result: payload.result ?? null,
        error: payload.error ?? null,
        spaces,
        summary: formatSpacesSummaryLine(spaces),
      }),
    );
  };

  try {
    const config = resolveBrowserCliConfig(env);
    client = new BrowserRpcClient(config);
    const defaultSpace = getStringFlag(parsed.flags, "space") ?? config.defaultSpace ?? undefined;
    const pageLabel = getStringFlag(parsed.flags, "page") ?? "p1";

    switch (parsed.command) {
      case "status": {
        const result = await client.call<Record<string, unknown>>("status", {});
        if (jsonMode) {
          emitJson(true, EXIT_CODES.OK, { result });
        } else {
          stdout(
            `status=${String(result.status ?? "unknown")} engine=${String(result.engineMode ?? "unknown")} running=${String(Boolean(result.running))}`,
          );
          stdout(formatSpacesSummaryLine(client.getSpacesSummary()));
        }
        return EXIT_CODES.OK;
      }

      case "spaces": {
        const result = await client.call<{ spaces: unknown[] }>("spaces.list", {});
        if (jsonMode) {
          emitJson(true, EXIT_CODES.OK, { result });
        } else {
          stdout(formatSpacesSummaryLine(client.getSpacesSummary()));
        }
        return EXIT_CODES.OK;
      }

      case "open": {
        const url = parsed.positionals[0];
        if (!url) {
          throw new BrowserCliError("INVALID_ARGS", "用法: gs-browser open <url> [--space <name>] [--isolated]", EXIT_CODES.USAGE);
        }
        const isolated = parsed.flags.isolated === true ? true : undefined;
        const result = await client.call("spaces.open", {
          ...(defaultSpace ? { name: defaultSpace } : {}),
          url,
          ...(isolated !== undefined ? { isolated } : {}),
        });
        if (jsonMode) {
          emitJson(true, EXIT_CODES.OK, { result });
        } else {
          stdout(formatSpacesSummaryLine(client.getSpacesSummary()));
        }
        return EXIT_CODES.OK;
      }

      case "snapshot": {
        const scope = getStringFlag(parsed.flags, "scope");
        const result = await client.call<{ text?: string }>("page.snapshot", {
          ...(defaultSpace ? { spaceName: defaultSpace } : {}),
          pageId: pageLabel,
          ...(scope ? { scope } : {}),
        });
        if (jsonMode) {
          emitJson(true, EXIT_CODES.OK, { result });
        } else {
          stdout(result.text ?? "");
          stdout(formatSpacesSummaryLine(client.getSpacesSummary()));
        }
        return EXIT_CODES.OK;
      }

      case "click": {
        const target = parsed.positionals[0];
        if (!target) {
          throw new BrowserCliError("INVALID_ARGS", "用法: gs-browser click <target>", EXIT_CODES.USAGE);
        }
        const result = await client.call<{ detail?: string }>("page.click", {
          ...(defaultSpace ? { spaceName: defaultSpace } : {}),
          pageId: pageLabel,
          target,
        });
        if (jsonMode) {
          emitJson(true, EXIT_CODES.OK, { result });
        } else {
          if (result.detail) stdout(result.detail);
          stdout(formatSpacesSummaryLine(client.getSpacesSummary()));
        }
        return EXIT_CODES.OK;
      }

      case "fill": {
        const [target, value] = parsed.positionals;
        if (!target || value === undefined) {
          throw new BrowserCliError("INVALID_ARGS", "用法: gs-browser fill <target> <value>", EXIT_CODES.USAGE);
        }
        const result = await client.call<{ detail?: string }>("page.fill", {
          ...(defaultSpace ? { spaceName: defaultSpace } : {}),
          pageId: pageLabel,
          target,
          value,
        });
        if (jsonMode) {
          emitJson(true, EXIT_CODES.OK, { result });
        } else {
          if (result.detail) stdout(result.detail);
          stdout(formatSpacesSummaryLine(client.getSpacesSummary()));
        }
        return EXIT_CODES.OK;
      }

      case "eval": {
        const expr = parsed.positionals.join(" ").trim();
        if (!expr) {
          throw new BrowserCliError("INVALID_ARGS", "用法: gs-browser eval <js-expr>", EXIT_CODES.USAGE);
        }
        const result = await client.call<{ value: unknown; exception: string | null }>(
          "page.evaluate",
          {
            ...(defaultSpace ? { spaceName: defaultSpace } : {}),
            pageId: pageLabel,
            expression: expr,
          },
        );
        if (result.exception) {
          throw new BrowserCliError("EVAL_ERROR", result.exception, EXIT_CODES.ERROR);
        }
        if (jsonMode) {
          emitJson(true, EXIT_CODES.OK, { result: result.value });
        } else {
          stdout(
            typeof result.value === "string"
              ? result.value
              : JSON.stringify(result.value, null, 2),
          );
          stdout(formatSpacesSummaryLine(client.getSpacesSummary()));
        }
        return EXIT_CODES.OK;
      }

      case "screenshot": {
        const outPath = getStringFlag(parsed.flags, "out");
        const fullPage = parsed.flags["full-page"] === true;
        const result = await client.call<{ savedPath?: string | null }>("page.screenshot", {
          ...(defaultSpace ? { spaceName: defaultSpace } : {}),
          pageId: pageLabel,
          fullPage,
          ...(outPath ? { path: outPath } : {}),
        });
        if (jsonMode) {
          emitJson(true, EXIT_CODES.OK, { result });
        } else {
          stdout(result.savedPath ?? "");
          stdout(formatSpacesSummaryLine(client.getSpacesSummary()));
        }
        return EXIT_CODES.OK;
      }

      case "handoff": {
        const reason = getStringFlag(parsed.flags, "reason") ?? parsed.positionals.join(" ").trim();
        if (!reason) {
          throw new BrowserCliError("INVALID_ARGS", "用法: gs-browser handoff --space <name> --reason <text>", EXIT_CODES.USAGE);
        }
        const result = await client.call("spaces.handoff", {
          ...(defaultSpace ? { spaceName: defaultSpace } : {}),
          reason,
        });
        if (jsonMode) {
          emitJson(true, EXIT_CODES.OK, { result });
        } else {
          stdout(`handoff requested: ${reason}`);
          stdout(formatSpacesSummaryLine(client.getSpacesSummary()));
        }
        return EXIT_CODES.OK;
      }

      case "finish": {
        const keepRaw = getStringFlag(parsed.flags, "keep");
        const keep = keepRaw
          ? keepRaw.split(",").map((s) => s.trim()).filter(Boolean)
          : undefined;
        const result = await client.call("spaces.finish", {
          ...(defaultSpace ? { spaceName: defaultSpace } : {}),
          ...(keep && keep.length > 0 ? { keep } : {}),
        });
        if (jsonMode) {
          emitJson(true, EXIT_CODES.OK, { result });
        } else {
          stdout(formatSpacesSummaryLine(client.getSpacesSummary()));
        }
        return EXIT_CODES.OK;
      }

      case "run": {
        const inlineCode = getStringFlag(parsed.flags, "e") ?? getStringFlag(parsed.flags, "eval");
        const fileArg = parsed.positionals[0];
        let code = "";
        if (inlineCode !== undefined) {
          code = inlineCode;
        } else if (fileArg) {
          const abs = path.resolve(fileArg);
          if (!fs.existsSync(abs)) {
            throw new BrowserCliError("INVALID_ARGS", `脚本文件不存在: ${abs}`, EXIT_CODES.USAGE);
          }
          code = fs.readFileSync(abs, "utf8");
        } else {
          code = io.stdinText !== undefined ? io.stdinText : await readStdinText();
        }
        if (!code.trim()) {
          throw new BrowserCliError(
            "INVALID_ARGS",
            "用法: gs-browser run (-e <code> | <file> | <stdin>)",
            EXIT_CODES.USAGE,
          );
        }
        const timeoutRaw = getStringFlag(parsed.flags, "timeout");
        const timeoutMs = timeoutRaw ? Number.parseInt(timeoutRaw, 10) : 120_000;
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
          throw new BrowserCliError("INVALID_ARGS", "--timeout 必须是正整数毫秒", EXIT_CODES.USAGE);
        }
        const execRes = await runBrowserScript(client, {
          code,
          space: defaultSpace ?? null,
          timeoutMs,
        });
        if (jsonMode) {
          emitJson(true, EXIT_CODES.OK, {
            logs: execRes.logs,
            result: execRes.result,
          });
        } else {
          for (const line of execRes.logs) stdout(line);
          if (execRes.result !== undefined) {
            stdout(
              typeof execRes.result === "string"
                ? execRes.result
                : JSON.stringify(execRes.result, null, 2),
            );
          }
          stdout(formatSpacesSummaryLine(client.getSpacesSummary()));
        }
        return EXIT_CODES.OK;
      }

      default:
        throw new BrowserCliError(
          "INVALID_ARGS",
          `未知命令 '${parsed.command}'，请运行 gs-browser --help 或 gs-browser skill。`,
          EXIT_CODES.USAGE,
        );
    }
  } catch (err) {
    const cliErr =
      err instanceof BrowserCliError
        ? err
        : new BrowserCliError(
            "SCRIPT_ERROR",
            err instanceof Error ? err.message : String(err),
            EXIT_CODES.ERROR,
          );
    if (jsonMode) {
      emitJson(false, cliErr.exitCode, {
        error: { code: cliErr.code, message: cliErr.message },
      });
    } else {
      stderr(`error [${cliErr.code}]: ${cliErr.message}`);
      stdout(formatSpacesSummaryLine(client?.getSpacesSummary()));
    }
    return cliErr.exitCode;
  } finally {
    client?.close();
  }
}

const isDirectEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  void executeCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
