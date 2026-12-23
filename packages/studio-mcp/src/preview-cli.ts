import fs from "node:fs";
import path from "node:path";
import {
  PreviewCliError,
  PreviewRpcClient,
  redactToken,
  resolvePreviewCliConfig,
  type PreviewCliConfig,
} from "./preview-client.js";

export { resolvePreviewCliConfig, type PreviewCliConfig } from "./preview-client.js";

export interface PreviewCliIo {
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  env?: NodeJS.ProcessEnv;
  client?: PreviewRpcClient;
  configPath?: string;
}

export interface ParsedPreviewCliCommand {
  globalOpts: {
    configPath?: string;
    dataDir?: string;
    outPath?: string;
  };
  method: string;
  params: Record<string, unknown>;
}

export function getPreviewCliUsage(): string {
  return [
    "用法: gs preview <command> [options]  (同 gs-preview <command> [options])",
    "",
    "全局选项:",
    "  --config <path>          指定 preview-cli.json 配置文件路径",
    "  --data-dir <path>        指定 STUDIO_DATA_DIR 目录（读取 <dir>/run/preview-cli.json）",
    "  --project, -p <ref>      目标 Unity 项目（UUID / slug / 名称 / 工作区路径；默认 GS_PREVIEW_PROJECT_ID）",
    "  --help, -h               显示帮助",
    "",
    "子命令:",
    "  projects                 列出已注册的 Unity 项目及预览状态",
    "  status                   查看指定项目的实时预览与桥接状态",
    "  start [options]          启动预览（editor_attach | standalone_player）",
    "    --carrier <c>          editor_attach | standalone_player",
    "    --width <px> --height <px> --fps <n> --quality <n>",
    "    --scene <name>         目标场景名",
    "    --rebuild              强制重建 Standalone Player",
    "    --visible              可见 GUI 模式启动 Unity Editor（默认后台静默）",
    "    --no-auto-play         editor_attach 时不自动进入 Play 模式",
    "    --wait                 等待进入 streaming 就绪状态",
    "    --timeout-ms <ms>      等待超时（默认 90000）",
    "  wait [options]           等待预览会话就绪 (--timeout-ms, --require-frame)",
    "  stop                     停止实时预览并回收后台进程",
    "  interact [options]       注入单条或批量归一化输入事件 (0..1)",
    "    --events <json>        JSON 数组，每项支持 delayMs (0..2000)",
    "    --type <t> --x <0..1> --y <0..1> --dx <n> --dy <n> --button <0..2> --buttons <mask>",
    "    --key <k> --code <c> --text <str> --modifiers <mask> --pointer-id <n> --pointer-type <mouse|touch|pen>",
    "  click <x> <y> [--button 0|1|2] [--hold-ms <ms>]",
    "  drag <x1> <y1> <x2> <y2> [--steps <n>] [--duration-ms <ms>] [--button 0|1|2]",
    "  key <key> [--code <c>] [--hold-ms <ms>] [--modifiers <mask>]",
    "  type <text>              注入文本输入",
    "  wheel <x> <y> <dy> [--dx <n>]",
    "  control --action <a> [--scene <s>] [--width <w>] [--height <h>] [--fps <f>] [--quality <q>]",
    "    actions: play|pause|resume|step|load_scene|reload_scene|set_quality|set_resolution|exit_play|refresh_assets|open_visible_editor",
    "  screenshot [--out <path>] [--fresh] [--base64] [--file-name <name>] [--timeout-ms <ms>]",
    "  console [--limit <n>] [--level log|warning|error|exception]",
    "",
  ].join("\n");
}

function parseNumber(raw: string, label: string): number {
  const n = Number(raw);
  if (!raw.trim() || !Number.isFinite(n)) {
    throw new PreviewCliError("INVALID_ARGUMENT", `参数 ${label} 必须是有效数字: '${raw}'`, 2);
  }
  return n;
}

function buttonMaskFor(button: number): number {
  if (button === 1) return 2;
  if (button === 2) return 4;
  return 1;
}

export function buildDragEvents(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  options?: { steps?: number; durationMs?: number; button?: number },
): Array<Record<string, unknown>> {
  const steps = Math.max(1, Math.min(60, Math.round(options?.steps ?? 8)));
  const durationMs = Math.max(0, Math.min(10_000, Math.round(options?.durationMs ?? 200)));
  const button = options?.button ?? 0;
  const mask = buttonMaskFor(button);
  const perStepDelay = steps > 0 ? Math.max(0, Math.round(durationMs / (steps + 1))) : 0;

  const events: Array<Record<string, unknown>> = [
    { type: "pointer_down", x: x1, y: y1, button, buttons: mask },
  ];
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    events.push({
      type: "pointer_move",
      x: Number((x1 + (x2 - x1) * t).toFixed(5)),
      y: Number((y1 + (y2 - y1) * t).toFixed(5)),
      buttons: mask,
      ...(perStepDelay > 0 ? { delayMs: perStepDelay } : {}),
    });
  }
  events.push({
    type: "pointer_up",
    x: x2,
    y: y2,
    button,
    buttons: 0,
    ...(perStepDelay > 0 ? { delayMs: perStepDelay } : {}),
  });
  return events;
}

const BOOLEAN_FLAGS = new Set([
  "rebuild",
  "visible",
  "no-auto-play",
  "wait",
  "require-frame",
  "fresh",
  "base64",
  "repeat",
  "focused",
  "json",
]);

function splitFlagsAndPositionals(tokens: string[]): {
  flags: Record<string, string | boolean>;
  positionals: string[];
} {
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok === "--") {
      positionals.push(...tokens.slice(i + 1));
      break;
    }
    if (tok === "-p") {
      const next = tokens[i + 1];
      if (next === undefined) {
        throw new PreviewCliError("INVALID_ARGUMENT", "参数 -p 缺少值", 2);
      }
      flags.project = next;
      i += 1;
      continue;
    }
    if (tok.startsWith("--")) {
      const eqIdx = tok.indexOf("=");
      const key = eqIdx >= 0 ? tok.slice(2, eqIdx) : tok.slice(2);
      if (eqIdx >= 0) {
        const val = tok.slice(eqIdx + 1);
        flags[key] = BOOLEAN_FLAGS.has(key) ? val !== "false" && val !== "0" : val;
      } else if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
      } else {
        const next = tokens[i + 1];
        if (next === undefined) {
          throw new PreviewCliError("INVALID_ARGUMENT", `参数 --${key} 缺少值`, 2);
        }
        flags[key] = next;
        i += 1;
      }
      continue;
    }
    positionals.push(tok);
  }
  return { flags, positionals };
}

function getStringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === "string" ? val : undefined;
}

function getNumFlag(flags: Record<string, string | boolean>, key: string): number | undefined {
  const val = flags[key];
  if (val === undefined || typeof val === "boolean") return undefined;
  return parseNumber(val, `--${key}`);
}

export function parsePreviewCliArgs(argv: string[]): ParsedPreviewCliCommand {
  if (argv.length === 0) {
    throw new PreviewCliError("MISSING_COMMAND", "缺少子命令。运行 'gs preview --help' 查看用法。", 2);
  }
  const command = argv[0]!;
  const { flags, positionals } = splitFlagsAndPositionals(argv.slice(1));

  const globalOpts: ParsedPreviewCliCommand["globalOpts"] = {};
  const configPath = getStringFlag(flags, "config");
  if (configPath) globalOpts.configPath = configPath;
  const dataDir = getStringFlag(flags, "data-dir");
  if (dataDir) globalOpts.dataDir = dataDir;
  const outPath = getStringFlag(flags, "out");
  if (outPath) globalOpts.outPath = outPath;

  const project = getStringFlag(flags, "project");
  const baseParams: Record<string, unknown> = {};
  if (project) baseParams.project = project;

  switch (command) {
    case "projects":
      return { globalOpts, method: "projects", params: {} };

    case "status":
      return { globalOpts, method: "status", params: baseParams };

    case "start": {
      const params: Record<string, unknown> = { ...baseParams };
      const carrier = getStringFlag(flags, "carrier");
      if (carrier) params.carrier = carrier;
      const width = getNumFlag(flags, "width");
      if (width !== undefined) params.width = Math.round(width);
      const height = getNumFlag(flags, "height");
      if (height !== undefined) params.height = Math.round(height);
      const fps = getNumFlag(flags, "fps");
      if (fps !== undefined) params.fps = Math.round(fps);
      const quality = getNumFlag(flags, "quality");
      if (quality !== undefined) params.quality = Math.round(quality);
      const scene = getStringFlag(flags, "scene");
      if (scene) params.sceneName = scene;
      if (flags.rebuild === true) params.rebuildPlayer = true;
      if (flags.visible === true) params.backgroundEditor = false;
      if (flags["no-auto-play"] === true) params.autoEnterPlay = false;
      if (flags.wait === true) params.wait = true;
      const timeoutMs = getNumFlag(flags, "timeout-ms");
      if (timeoutMs !== undefined) params.timeoutMs = Math.round(timeoutMs);
      return { globalOpts, method: "start", params };
    }

    case "wait": {
      const params: Record<string, unknown> = { ...baseParams };
      const timeoutMs = getNumFlag(flags, "timeout-ms");
      if (timeoutMs !== undefined) params.timeoutMs = Math.round(timeoutMs);
      if (flags["require-frame"] === true) params.requireFrame = true;
      return { globalOpts, method: "wait", params };
    }

    case "stop":
      return { globalOpts, method: "stop", params: baseParams };

    case "interact": {
      const eventsJson = getStringFlag(flags, "events");
      if (eventsJson) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(eventsJson);
        } catch (err) {
          throw new PreviewCliError(
            "INVALID_JSON",
            `--events 不是有效 JSON: ${err instanceof Error ? err.message : String(err)}`,
            2,
          );
        }
        if (!Array.isArray(parsed)) {
          throw new PreviewCliError("INVALID_ARGUMENT", "--events 必须是 JSON 数组", 2);
        }
        return { globalOpts, method: "interact", params: { ...baseParams, events: parsed } };
      }

      const type = getStringFlag(flags, "type");
      if (!type) {
        throw new PreviewCliError("INVALID_ARGUMENT", "interact 需要提供 --events <json> 或 --type <eventType>", 2);
      }
      const ev: Record<string, unknown> = { type };
      const x = getNumFlag(flags, "x");
      const y = getNumFlag(flags, "y");
      const dx = getNumFlag(flags, "dx");
      const dy = getNumFlag(flags, "dy");
      const button = getNumFlag(flags, "button");
      const buttons = getNumFlag(flags, "buttons");
      const modifiers = getNumFlag(flags, "modifiers");
      const pointerId = getNumFlag(flags, "pointer-id");
      const pressure = getNumFlag(flags, "pressure");
      const clickCount = getNumFlag(flags, "click-count");
      if (x !== undefined) ev.x = x;
      if (y !== undefined) ev.y = y;
      if (dx !== undefined) ev.deltaX = dx;
      if (dy !== undefined) ev.deltaY = dy;
      if (button !== undefined) ev.button = Math.round(button);
      if (buttons !== undefined) ev.buttons = Math.round(buttons);
      if (modifiers !== undefined) ev.modifiers = Math.round(modifiers);
      if (pointerId !== undefined) ev.pointerId = Math.round(pointerId);
      if (pressure !== undefined) ev.pressure = pressure;
      if (clickCount !== undefined) ev.clickCount = Math.round(clickCount);
      const pointerType = getStringFlag(flags, "pointer-type");
      if (pointerType) ev.pointerType = pointerType;
      const key = getStringFlag(flags, "key");
      if (key !== undefined) ev.key = key;
      const code = getStringFlag(flags, "code");
      if (code !== undefined) ev.code = code;
      const text = getStringFlag(flags, "text");
      if (text !== undefined) ev.text = text;
      if (flags.repeat === true) ev.repeat = true;
      if (flags.focused === true) ev.focused = true;
      return { globalOpts, method: "interact", params: { ...baseParams, event: ev } };
    }

    case "click": {
      if (positionals.length < 2) {
        throw new PreviewCliError("INVALID_ARGUMENT", "用法: gs preview click <x> <y> [--button 0|1|2]", 2);
      }
      const x = parseNumber(positionals[0]!, "x");
      const y = parseNumber(positionals[1]!, "y");
      const button = Math.round(getNumFlag(flags, "button") ?? 0);
      const holdMs = Math.round(getNumFlag(flags, "hold-ms") ?? 0);
      const mask = buttonMaskFor(button);
      const events = [
        { type: "pointer_down", x, y, button, buttons: mask },
        { type: "pointer_up", x, y, button, buttons: 0, ...(holdMs > 0 ? { delayMs: holdMs } : {}) },
      ];
      return { globalOpts, method: "interact", params: { ...baseParams, events } };
    }

    case "drag": {
      if (positionals.length < 4) {
        throw new PreviewCliError(
          "INVALID_ARGUMENT",
          "用法: gs preview drag <x1> <y1> <x2> <y2> [--steps N] [--duration-ms M]",
          2,
        );
      }
      const x1 = parseNumber(positionals[0]!, "x1");
      const y1 = parseNumber(positionals[1]!, "y1");
      const x2 = parseNumber(positionals[2]!, "x2");
      const y2 = parseNumber(positionals[3]!, "y2");
      const events = buildDragEvents(x1, y1, x2, y2, {
        steps: getNumFlag(flags, "steps"),
        durationMs: getNumFlag(flags, "duration-ms"),
        button: Math.round(getNumFlag(flags, "button") ?? 0),
      });
      return { globalOpts, method: "interact", params: { ...baseParams, events } };
    }

    case "key": {
      const key = positionals[0] ?? getStringFlag(flags, "key");
      if (!key) {
        throw new PreviewCliError("INVALID_ARGUMENT", "用法: gs preview key <key> [--code C] [--hold-ms M]", 2);
      }
      const code = getStringFlag(flags, "code");
      const modifiers = getNumFlag(flags, "modifiers");
      const holdMs = Math.round(getNumFlag(flags, "hold-ms") ?? 0);
      const baseEv: Record<string, unknown> = {
        key,
        ...(code ? { code } : {}),
        ...(modifiers !== undefined ? { modifiers: Math.round(modifiers) } : {}),
      };
      const events = [
        { type: "key_down", ...baseEv },
        { type: "key_up", ...baseEv, ...(holdMs > 0 ? { delayMs: holdMs } : {}) },
      ];
      return { globalOpts, method: "interact", params: { ...baseParams, events } };
    }

    case "type": {
      const text = positionals.length > 0 ? positionals.join(" ") : getStringFlag(flags, "text");
      if (!text) {
        throw new PreviewCliError("INVALID_ARGUMENT", "用法: gs preview type <text>", 2);
      }
      return {
        globalOpts,
        method: "interact",
        params: { ...baseParams, events: [{ type: "text_input", text }] },
      };
    }

    case "wheel": {
      if (positionals.length < 3) {
        throw new PreviewCliError("INVALID_ARGUMENT", "用法: gs preview wheel <x> <y> <dy> [--dx N]", 2);
      }
      const x = parseNumber(positionals[0]!, "x");
      const y = parseNumber(positionals[1]!, "y");
      const deltaY = parseNumber(positionals[2]!, "dy");
      const deltaX = getNumFlag(flags, "dx") ?? 0;
      return {
        globalOpts,
        method: "interact",
        params: { ...baseParams, events: [{ type: "wheel", x, y, deltaX, deltaY }] },
      };
    }

    case "control": {
      const action = getStringFlag(flags, "action") ?? positionals[0];
      if (!action) {
        throw new PreviewCliError("INVALID_ARGUMENT", "control 需要提供 --action <action>", 2);
      }
      const params: Record<string, unknown> = { ...baseParams, action };
      const scene = getStringFlag(flags, "scene");
      if (scene) params.sceneName = scene;
      const width = getNumFlag(flags, "width");
      if (width !== undefined) params.width = Math.round(width);
      const height = getNumFlag(flags, "height");
      if (height !== undefined) params.height = Math.round(height);
      const fps = getNumFlag(flags, "fps");
      if (fps !== undefined) params.fps = Math.round(fps);
      const quality = getNumFlag(flags, "quality");
      if (quality !== undefined) params.quality = Math.round(quality);
      return { globalOpts, method: "control", params };
    }

    case "screenshot": {
      const params: Record<string, unknown> = { ...baseParams };
      if (flags.fresh === true) params.fresh = true;
      if (flags.base64 === true) params.includeBase64 = true;
      const fileName = getStringFlag(flags, "file-name");
      if (fileName) params.fileName = fileName;
      const timeoutMs = getNumFlag(flags, "timeout-ms");
      if (timeoutMs !== undefined) params.timeoutMs = Math.round(timeoutMs);
      return { globalOpts, method: "screenshot", params };
    }

    case "console": {
      const params: Record<string, unknown> = { ...baseParams };
      const limit = getNumFlag(flags, "limit");
      if (limit !== undefined) params.limit = Math.round(limit);
      const level = getStringFlag(flags, "level");
      if (level) params.level = level;
      return { globalOpts, method: "console", params };
    }

    default:
      throw new PreviewCliError(
        "UNKNOWN_COMMAND",
        `未知子命令 '${command}'。运行 'gs preview --help' 查看可用子命令。`,
        2,
      );
  }
}

export async function runPreviewCli(
  argv: string[],
  io: PreviewCliIo = {},
): Promise<number> {
  const writeOut = io.stdout ?? ((chunk: string) => process.stdout.write(chunk));
  const writeErr = io.stderr ?? ((chunk: string) => process.stderr.write(chunk));
  const env = io.env ?? process.env;

  if (
    argv.length === 0 ||
    argv[0] === "--help" ||
    argv[0] === "-h" ||
    argv[0] === "help" ||
    argv.includes("--help") ||
    argv.includes("-h")
  ) {
    writeOut(`${getPreviewCliUsage()}\n`);
    return 0;
  }

  let parsed: ParsedPreviewCliCommand;
  try {
    parsed = parsePreviewCliArgs(argv);
  } catch (err) {
    const cliErr = err instanceof PreviewCliError ? err : new PreviewCliError("INVALID_ARGUMENT", String(err), 2);
    writeOut(`${JSON.stringify({ ok: false, error: { code: cliErr.code, message: cliErr.message } }, null, 2)}\n`);
    writeErr(`${cliErr.message}\n`);
    return cliErr.exitCode;
  }

  let config: PreviewCliConfig | null = null;
  let client: PreviewRpcClient;
  try {
    if (io.client) {
      client = io.client;
    } else {
      config = resolvePreviewCliConfig(env, {
        configPath: parsed.globalOpts.configPath ?? io.configPath,
        dataDir: parsed.globalOpts.dataDir,
      });
      client = new PreviewRpcClient(config);
    }
  } catch (err) {
    const cliErr = err instanceof PreviewCliError ? err : new PreviewCliError("CONFIG_ERROR", String(err), 2);
    writeOut(`${JSON.stringify({ ok: false, error: { code: cliErr.code, message: cliErr.message } }, null, 2)}\n`);
    writeErr(`${cliErr.message}\n`);
    return cliErr.exitCode;
  }

  const params = { ...parsed.params };
  if (!params.project && config?.defaultProjectId && parsed.method !== "projects") {
    params.project = config.defaultProjectId;
  }

  try {
    const rpcTimeoutMs =
      parsed.method === "start" || parsed.method === "wait"
        ? Math.max(30_000, (typeof params.timeoutMs === "number" ? params.timeoutMs : 90_000) + 15_000)
        : 30_000;
    const data = await client.call(parsed.method, params, rpcTimeoutMs);
    let outputData: unknown = data;

    if (
      parsed.method === "screenshot" &&
      parsed.globalOpts.outPath &&
      data &&
      typeof data === "object" &&
      !Array.isArray(data)
    ) {
      const rec = { ...(data as Record<string, unknown>) };
      const outPath = path.resolve(parsed.globalOpts.outPath);
      if (typeof rec.dataBase64 === "string" && rec.dataBase64.length > 0) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, Buffer.from(rec.dataBase64, "base64"));
        rec.savedTo = outPath;
      } else if (typeof rec.filePath === "string" && fs.existsSync(rec.filePath)) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.copyFileSync(rec.filePath, outPath);
        rec.savedTo = outPath;
      }
      if (parsed.params.includeBase64 !== true) {
        delete rec.dataBase64;
      }
      outputData = rec;
    }

    const token = config?.token ?? "";
    writeOut(`${redactToken(JSON.stringify({ ok: true, data: outputData }, null, 2), token)}\n`);
    return 0;
  } catch (err) {
    const token = config?.token ?? "";
    const cliErr =
      err instanceof PreviewCliError
        ? err
        : new PreviewCliError("RPC_ERROR", err instanceof Error ? err.message : String(err), 1);
    const safeMsg = redactToken(cliErr.message, token);
    writeOut(`${JSON.stringify({ ok: false, error: { code: cliErr.code, message: safeMsg } }, null, 2)}\n`);
    writeErr(`${safeMsg}\n`);
    return cliErr.exitCode;
  }
}
