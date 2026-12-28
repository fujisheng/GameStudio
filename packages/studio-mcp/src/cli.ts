#!/usr/bin/env node
import {
  McpToolInputSchemas,
  McpToolNameSchema,
  type McpToolName,
} from "@gamestudio/protocol";
import { BridgeClient } from "./bridge-client.js";
import { MCP_TOOL_DESCRIPTIONS, isMainModule } from "./mcp-server.js";
import { runOrgCli } from "./org-cli.js";
import type { OrgHttpClient } from "./org-client.js";
import { runPreviewCli } from "./preview-cli.js";
import {
  formatZodIssues,
  zodToJsonSchema,
  type JsonSchema,
} from "./schema-to-json.js";

export interface StudioCliIo {
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  env?: Record<string, string | undefined>;
  client?: BridgeClient;
  orgClient?: OrgHttpClient;
  bridgeUrl?: string;
  configPath?: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getUsageText(): string {
  return [
    "用法:",
    "  studio-cli tools",
    "  studio-cli <toolName> [--json '<json>'] [--<arg> <value> ...]",
    "  studio-cli org <subcommand> [options]   (同 gs org ...)",
    "  studio-cli preview <subcommand> [options] (同 gs preview / gs-preview ...)",
    "",
    "环境变量:",
    "  STUDIO_BRIDGE_URL     Loopback 桥地址（默认 http://127.0.0.1:3910）",
    "  STUDIO_RUN_ID         当未传 --runId 时自动注入的默认 runId",
    "  STUDIO_SERVER_URL     gs org 控制面地址（默认 http://127.0.0.1:3900）",
    "  STUDIO_BRIDGE_TOKEN   gs org 认证令牌（支持 gsb_* 桥接令牌）",
    "  STUDIO_PROJECT_ID     gs org 默认项目 ID",
    "",
  ].join("\n");
}

function coerceFlagValue(
  rawValue: string,
  propSchema: JsonSchema | undefined,
): unknown {
  const propType = propSchema?.type;

  if (propType === "boolean") {
    const lower = rawValue.trim().toLowerCase();
    if (lower === "true" || lower === "1") return true;
    if (lower === "false" || lower === "0") return false;
    return rawValue;
  }

  if (propType === "integer" || propType === "number") {
    const num = Number(rawValue);
    return Number.isFinite(num) && rawValue.trim().length > 0 ? num : rawValue;
  }

  if (propType === "array") {
    const trimmed = rawValue.trim();
    if (trimmed.startsWith("[")) {
      try {
        return JSON.parse(trimmed);
      } catch (err) {
        throw new Error(
          `Invalid JSON array: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return [rawValue];
  }

  if (propType === "object") {
    try {
      return JSON.parse(rawValue);
    } catch (err) {
      throw new Error(
        `Invalid JSON object: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (propType === "string") {
    return rawValue;
  }

  // 未知字段或联合类型：尝试安全解析 JSON，否则保留原字符串
  const trimmed = rawValue.trim();
  if (
    trimmed === "true" ||
    trimmed === "false" ||
    trimmed === "null" ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("[") ||
    /^-?\d+(\.\d+)?$/.test(trimmed)
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return rawValue;
    }
  }
  return rawValue;
}

function parseToolFlags(
  tokens: string[],
  toolName: McpToolName,
): Record<string, unknown> {
  const inputJsonSchema = zodToJsonSchema(McpToolInputSchemas[toolName], {
    includeSchemaUri: false,
  });
  const properties = (inputJsonSchema.properties ?? {}) as Record<
    string,
    JsonSchema
  >;

  let jsonBase: Record<string, unknown> = {};
  const flagOverrides: Record<string, unknown> = {};

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected positional argument: '${token}'`);
    }

    const eqIdx = token.indexOf("=");
    const key = eqIdx !== -1 ? token.slice(2, eqIdx) : token.slice(2);
    if (!key) {
      throw new Error(`Invalid flag '${token}'`);
    }

    let rawValue: string | undefined;
    if (eqIdx !== -1) {
      rawValue = token.slice(eqIdx + 1);
    } else {
      const next = tokens[i + 1];
      const propSchema = properties[key];
      if (
        propSchema?.type === "boolean" &&
        (next === undefined || next.startsWith("--"))
      ) {
        flagOverrides[key] = true;
        continue;
      }
      if (next === undefined || next.startsWith("--")) {
        throw new Error(`Missing value for flag --${key}`);
      }
      rawValue = next;
      i += 1;
    }

    if (key === "json") {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawValue);
      } catch (err) {
        throw new Error(
          `Invalid JSON passed to --json: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (!isPlainRecord(parsedJson)) {
        throw new Error("--json payload must be a JSON object");
      }
      jsonBase = { ...jsonBase, ...parsedJson };
      continue;
    }

    const propSchema = properties[key];
    let coerced: unknown;
    try {
      coerced = coerceFlagValue(rawValue, propSchema);
    } catch (err) {
      throw new Error(
        `Invalid value for --${key}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (
      propSchema?.type === "array" &&
      Array.isArray(flagOverrides[key]) &&
      !rawValue.trim().startsWith("[")
    ) {
      (flagOverrides[key] as unknown[]).push(
        ...(Array.isArray(coerced) ? coerced : [coerced]),
      );
    } else {
      flagOverrides[key] = coerced;
    }
  }

  return { ...jsonBase, ...flagOverrides };
}

/** 执行 studio-cli 命令并返回退出码（0 成功 / 1 失败） */
export async function runStudioCli(
  argv: string[],
  io: StudioCliIo = {},
): Promise<number> {
  const writeOut = io.stdout ?? ((chunk: string) => process.stdout.write(chunk));
  const writeErr = io.stderr ?? ((chunk: string) => process.stderr.write(chunk));
  const env = io.env ?? process.env;

  if (argv.length === 0) {
    writeErr(getUsageText());
    return 1;
  }

  const command = argv[0];
  if (command === "--help" || command === "-h" || command === "help") {
    writeOut(getUsageText());
    return 0;
  }

  if (command === "org") {
    return runOrgCli(argv.slice(1), {
      stdout: writeOut,
      stderr: writeErr,
      env,
      orgClient: io.orgClient,
      configPath: io.configPath,
    });
  }

  if (command === "preview") {
    return runPreviewCli(argv.slice(1), {
      stdout: writeOut,
      stderr: writeErr,
      env,
      configPath: io.configPath,
    });
  }

  if (command === "tools") {
    const tools = McpToolNameSchema.options.map((toolName) => {
      const schema = zodToJsonSchema(McpToolInputSchemas[toolName], {
        includeSchemaUri: false,
      });
      return {
        name: toolName,
        description: MCP_TOOL_DESCRIPTIONS[toolName],
        required: schema.required ?? [],
        args: schema.properties ?? {},
      };
    });
    writeOut(`${JSON.stringify({ tools }, null, 2)}\n`);
    return 0;
  }

  const parsedTool = McpToolNameSchema.safeParse(command);
  if (!parsedTool.success) {
    writeErr(
      `Unknown tool '${command}'. Run 'studio-cli tools' to list available tools.\n`,
    );
    return 1;
  }
  const toolName = parsedTool.data;

  let mergedArgs: Record<string, unknown>;
  try {
    mergedArgs = parseToolFlags(argv.slice(1), toolName);
  } catch (err) {
    writeErr(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }

  const envRunId = env.STUDIO_RUN_ID;
  if (
    mergedArgs.runId === undefined &&
    typeof envRunId === "string" &&
    envRunId.trim().length > 0
  ) {
    mergedArgs.runId = envRunId.trim();
  }

  const validated = McpToolInputSchemas[toolName].safeParse(mergedArgs);
  if (!validated.success) {
    writeErr(
      `Invalid arguments for ${toolName}: ${formatZodIssues(validated.error.issues)}\n`,
    );
    return 1;
  }

  const client =
    io.client ??
    new BridgeClient({
      bridgeUrl: io.bridgeUrl ?? env.STUDIO_BRIDGE_URL,
      defaultRunId:
        typeof envRunId === "string" && envRunId.trim().length > 0
          ? envRunId.trim()
          : undefined,
    });

  try {
    const result = await client.invoke(
      toolName,
      validated.data as Record<string, unknown>,
    );
    writeOut(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } catch (err) {
    writeErr(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

if (isMainModule(import.meta.url)) {
  void runStudioCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(
        `${err instanceof Error ? err.message : String(err)}\n`,
      );
      process.exitCode = 1;
    });
}
