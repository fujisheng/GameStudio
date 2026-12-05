import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BridgeClient } from "@gamestudio/studio-mcp";
import {
  AntigravityDriver,
  ClaudeDriver,
  LoopbackBridge,
  NativeCliAdapter,
  isProcessAlive,
  type AgentStreamEvent,
  type CliTemplateConfig,
  type DriverParseState,
  type RunExitEvent,
} from "../src/index.js";

const tempDirs: string[] = [];
const activeCleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeExecutableScript(
  dir: string,
  filename: string,
  sourceBody: string,
): string {
  const filePath = path.join(dir, filename);
  const content = `#!${process.execPath}\n${sourceBody}\n`;
  fs.writeFileSync(filePath, content, { encoding: "utf8", mode: 0o755 });
  fs.chmodSync(filePath, 0o755);
  return filePath;
}

function sha256Hex(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5000,
  intervalMs = 20,
): Promise<void> {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        if (await predicate()) {
          resolve();
          return;
        }
      } catch (err) {
        reject(err);
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for condition`));
        return;
      }
      setTimeout(tick, intervalMs);
    };
    void tick();
  });
}

interface ParsedMultipartPart {
  type: "field" | "file";
  name: string;
  filename?: string;
  contentType?: string;
  valueText?: string;
  fileData?: Buffer;
}

interface RecordedMultipartUpload {
  headers: http.IncomingHttpHeaders;
  parts: ParsedMultipartPart[];
}

function parseMultipartPayload(
  contentTypeHeader: string,
  rawBody: Buffer,
): ParsedMultipartPart[] {
  const match = /boundary=([^;\s]+)/i.exec(contentTypeHeader);
  if (!match) {
    throw new Error(`Missing multipart boundary in '${contentTypeHeader}'`);
  }
  const boundary = match[1].replace(/^"|"$/g, "");
  const boundaryBuf = Buffer.from(`--${boundary}`, "utf8");
  const parts: ParsedMultipartPart[] = [];

  let cursor = rawBody.indexOf(boundaryBuf);
  while (cursor !== -1) {
    const afterBoundary = cursor + boundaryBuf.length;
    if (
      rawBody[afterBoundary] === 0x2d &&
      rawBody[afterBoundary + 1] === 0x2d
    ) {
      break;
    }

    let partStart = afterBoundary;
    if (rawBody[partStart] === 0x0d && rawBody[partStart + 1] === 0x0a) {
      partStart += 2;
    }

    const headerEnd = rawBody.indexOf("\r\n\r\n", partStart, "utf8");
    if (headerEnd === -1) {
      break;
    }

    const headerText = rawBody.subarray(partStart, headerEnd).toString("utf8");
    const bodyStart = headerEnd + 4;
    const nextBoundary = rawBody.indexOf(boundaryBuf, bodyStart);
    if (nextBoundary === -1) {
      break;
    }

    let bodyEnd = nextBoundary;
    if (rawBody[bodyEnd - 2] === 0x0d && rawBody[bodyEnd - 1] === 0x0a) {
      bodyEnd -= 2;
    }

    const partBody = rawBody.subarray(bodyStart, bodyEnd);
    const dispMatch = /content-disposition:\s*form-data;\s*([^\r\n]+)/i.exec(
      headerText,
    );
    const dispParams = dispMatch?.[1] ?? "";
    const nameMatch = /\bname="([^"]+)"/i.exec(dispParams);
    const filenameMatch = /\bfilename="([^"]*)"/i.exec(dispParams);
    const ctMatch = /content-type:\s*([^\r\n]+)/i.exec(headerText);

    const fieldName = nameMatch?.[1] ?? "";
    if (filenameMatch) {
      parts.push({
        type: "file",
        name: fieldName,
        filename: filenameMatch[1],
        contentType: ctMatch?.[1]?.trim(),
        fileData: Buffer.from(partBody),
      });
    } else {
      parts.push({
        type: "field",
        name: fieldName,
        valueText: partBody.toString("utf8"),
      });
    }

    cursor = nextBoundary;
  }

  return parts;
}

async function startMultipartUploadReceiver(): Promise<{
  baseUrl: string;
  uploads: RecordedMultipartUpload[];
  setResponseFactory: (
    fn: (upload: RecordedMultipartUpload) => { status: number; body: unknown },
  ) => void;
  close: () => Promise<void>;
}> {
  const uploads: RecordedMultipartUpload[] = [];
  let seq = 0;
  let responseFactory = (upload: RecordedMultipartUpload) => {
    seq += 1;
    const fieldMap = new Map(
      upload.parts
        .filter((p) => p.type === "field")
        .map((p) => [p.name, p.valueText ?? ""]),
    );
    const kind = fieldMap.get("kind") || "file";
    return {
      status: 201,
      body: {
        artifact: {
          id: `art-${seq}`,
          kind,
          metadata: {
            thumbnailReady: kind === "image",
          },
        },
      },
    };
  };

  const server = http.createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/api/runner/artifacts/upload") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
      return;
    }

    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks);
      const parts = parseMultipartPayload(
        String(req.headers["content-type"] ?? ""),
        rawBody,
      );
      const recorded: RecordedMultipartUpload = {
        headers: req.headers,
        parts,
      };
      uploads.push(recorded);
      const result = responseFactory(recorded);
      res.writeHead(result.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result.body));
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Expected TCP address");
  }

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    uploads,
    setResponseFactory(fn) {
      responseFactory = fn;
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

afterEach(async () => {
  while (activeCleanups.length > 0) {
    const fn = activeCleanups.pop();
    if (fn) {
      await fn();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("NativeCliAdapter, Drivers, Process Tree & LoopbackBridge", () => {
  it("keeps Claude bidirectional process warm across turns (<200ms), exits on idle TTL, and cold-resumes with --resume", async () => {
    const root = makeTempDir("gs-claude-warm-");
    const repoDir = path.join(root, "target-repo");
    const artifactsRoot = path.join(root, "artifacts");
    const cacheRoot = path.join(root, "cache");
    const binDir = path.join(root, "bin");
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(binDir, { recursive: true });

    const invocationLogPath = path.join(root, "invocations.jsonl");
    const fakeClaude = writeExecutableScript(
      binDir,
      "fake-claude.mjs",
      `
import fs from "node:fs";
import readline from "node:readline";

const args = process.argv.slice(2);
const resumeIdx = args.indexOf("--resume");
const resumeSid = resumeIdx !== -1 ? args[resumeIdx + 1] : null;
const sessionId = resumeSid || "claude-sess-1";

fs.appendFileSync(${JSON.stringify(invocationLogPath)}, JSON.stringify({
  pid: process.pid,
  args,
  env: {
    STUDIO_RUN_ID: process.env.STUDIO_RUN_ID,
    STUDIO_BRIDGE_URL: process.env.STUDIO_BRIDGE_URL,
    STUDIO_SKILLS_DIR: process.env.STUDIO_SKILLS_DIR,
    STUDIO_BRIEF_PATH: process.env.STUDIO_BRIEF_PATH,
    hasTaskToken: Boolean(process.env.STUDIO_TASK_TOKEN || process.env.TASK_TOKEN || process.env.taskToken),
  },
}) + "\\n");

console.log(JSON.stringify({ type: "system", subtype: "init", session_id: sessionId }));

let turn = 0;
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  turn += 1;
  const msg = JSON.parse(line);
  const promptText = msg?.message?.content ?? msg?.prompt ?? "";
  console.log(JSON.stringify({
    type: "assistant",
    session_id: sessionId,
    message: {
      content: [
        { type: "thinking", thinking: "Thinking turn " + turn },
        { type: "tool_use", id: "tc-" + turn, name: "studio_update_progress", input: { pct: 50 } },
        { type: "text", text: "pid=" + process.pid + " resume=" + (resumeSid || "none") + " prompt=" + promptText },
      ],
    },
  }));
  console.log(JSON.stringify({
    type: "user",
    session_id: sessionId,
    message: {
      content: [
        { type: "tool_result", tool_use_id: "tc-" + turn, content: "ok" },
      ],
    },
  }));
  console.log(JSON.stringify({
    type: "result",
    subtype: "success",
    session_id: sessionId,
    result: "done-" + turn,
  }));
});
rl.on("close", () => {
  process.exit(0);
});
      `.trim(),
    );

    const exitEvents: RunExitEvent[] = [];
    const adapter = new NativeCliAdapter({
      artifactsRoot,
      cacheRoot,
      bridgeUrl: "http://127.0.0.1:3910",
      cliPaths: { claude: fakeClaude },
      warmIdleTtlMs: 180,
      killGraceMs: 500,
      onRunExit: (ev) => exitEvents.push(ev),
    });

    const skillContent = "# Art Skill\nFollow pipeline.";
    const turn1Events: AgentStreamEvent[] = [];
    const startRes = await adapter.startRun(
      {
        runId: "run-claude-1",
        agentId: "claude",
        localPath: repoDir,
        briefMd: "# Brief",
        skills: [
          {
            skillId: "sk-1",
            slug: "art-skill",
            version: 1,
            contentMd: skillContent,
            contentHash: sha256Hex(skillContent),
          },
        ],
      },
      (ev) => turn1Events.push(ev),
    );

    activeCleanups.push(async () => {
      await adapter.stopRun({ runId: "run-claude-1" });
    });

    expect(startRes.pid).toBeTypeOf("number");
    expect(startRes.warmReused).toBe(false);
    const pid1 = startRes.pid!;

    await waitFor(() => turn1Events.some((e) => e.eventKind === "turn_done"));
    expect(turn1Events.map((e) => e.eventKind)).toEqual([
      "session_init",
      "thinking_summary",
      "tool_use",
      "assistant_delta",
      "tool_result",
      "turn_done",
    ]);
    expect(turn1Events[0]?.externalSessionId).toBe("claude-sess-1");

    // 确认热常驻状态且未向目标仓库写入任何污染文件
    const inspectAfterT1 = await adapter.inspectRun({ runId: "run-claude-1" });
    expect(inspectAfterT1.warmAlive).toBe(true);
    expect(inspectAfterT1.state).toBe("warm_idle");
    expect(inspectAfterT1.externalSessionId).toBe("claude-sess-1");
    expect(fs.readdirSync(repoDir)).toEqual([]);

    // 确认仅注入最小环境变量且绝对不含 taskToken
    const firstInv = JSON.parse(
      fs.readFileSync(invocationLogPath, "utf8").trim().split("\n")[0],
    ) as {
      args: string[];
      env: Record<string, unknown>;
    };
    expect(firstInv.args).toContain("--input-format");
    expect(firstInv.args).toContain("--output-format");
    expect(firstInv.args).toContain("--mcp-config");
    expect(firstInv.env.STUDIO_RUN_ID).toBe("run-claude-1");
    expect(firstInv.env.STUDIO_BRIDGE_URL).toBe("http://127.0.0.1:3910");
    expect(firstInv.env.STUDIO_SKILLS_DIR).toBe(startRes.skillsDir);
    expect(firstInv.env.STUDIO_BRIEF_PATH).toBe(startRes.briefPath);
    expect(firstInv.env.hasTaskToken).toBe(false);
    expect(fs.readFileSync(startRes.mcpConfigPath, "utf8")).not.toContain(
      "taskToken",
    );

    // Turn 2: 热续聊复用同一 PID 且延迟 < 200ms
    const turn2Events: AgentStreamEvent[] = [];
    const t2Start = Date.now();
    const resT2 = await adapter.resumeRun(
      { runId: "run-claude-1", messageMd: "continue warm turn 2" },
      (ev) => turn2Events.push(ev),
    );
    await waitFor(() => turn2Events.some((e) => e.eventKind === "turn_done"));
    const t2ElapsedMs = Date.now() - t2Start;

    expect(resT2.warmReused).toBe(true);
    expect(resT2.pid).toBe(pid1);
    expect(t2ElapsedMs).toBeLessThan(200);
    expect(
      turn2Events.find((e) => e.eventKind === "assistant_delta")?.text,
    ).toContain(`pid=${pid1}`);
    expect(
      turn2Events.find((e) => e.eventKind === "assistant_delta")?.text,
    ).toContain("continue warm turn 2");

    // 等待空闲 TTL (180ms) 自动触发优雅退出
    await waitFor(() => !isProcessAlive(pid1), 3000);
    await waitFor(() => exitEvents.length >= 1, 2000);
    expect(exitEvents[0]?.expected).toBe(true);

    // Turn 3: 进程已回收，透明走 --resume claude-sess-1 冷续聊
    const turn3Events: AgentStreamEvent[] = [];
    const resT3 = await adapter.resumeRun(
      { runId: "run-claude-1", messageMd: "cold resume turn 3" },
      (ev) => turn3Events.push(ev),
    );
    await waitFor(() => turn3Events.some((e) => e.eventKind === "turn_done"));

    expect(resT3.warmReused).toBe(false);
    expect(resT3.pid).not.toBe(pid1);
    expect(
      turn3Events.find((e) => e.eventKind === "assistant_delta")?.text,
    ).toContain("resume=claude-sess-1");
    expect(
      turn3Events.find((e) => e.eventKind === "assistant_delta")?.text,
    ).toContain("cold resume turn 3");
  });

  it("discovers drivers, parses Codex/OpenCode/Antigravity JSONL & plain text, handles split UTF-8 chunks and stderr warnings", async () => {
    const root = makeTempDir("gs-drivers-");
    const repoDir = path.join(root, "repo");
    const artifactsRoot = path.join(root, "artifacts");
    const binDir = path.join(root, "bin");
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(binDir, { recursive: true });

    const fakeCodex = writeExecutableScript(
      binDir,
      "fake-codex.mjs",
      `
const args = process.argv.slice(2);
const isResume = args[0] === "exec" && args[1] === "resume";
const sid = isResume ? args[2] : "codex-thread-99";
const prompt = isResume ? args[3] : args[args.length - 1];

process.stderr.write("WARN: experimental codex diagnostic\\n");

const line1 = JSON.stringify({ type: "thread.started", thread_id: sid }) + "\\n";
const line2 = JSON.stringify({ type: "item.started", item: { id: "cmd-1", type: "command_execution", command: "ls" } }) + "\\n";
const line3 = JSON.stringify({ type: "item.completed", item: { id: "r-1", type: "reasoning", text: "分析中文逻辑" } }) + "\\n";
const line4 = JSON.stringify({ type: "item.completed", item: { id: "m-1", type: "agent_message", text: "你好世界:" + prompt } }) + "\\n";
const line5 = JSON.stringify({ type: "item.completed", item: { id: "cmd-1", type: "command_execution", aggregated_output: "README.md" } }) + "\\n";
const line6 = JSON.stringify({ type: "turn.completed", usage: { output_tokens: 12 } }) + "\\n";

// 故意在多字节中文 UTF-8 字符中间切分数据块
const allBuf = Buffer.from(line1 + line2 + line3 + line4 + line5 + line6, "utf8");
const split1 = allBuf.indexOf("中") + 1;
const split2 = allBuf.indexOf("界") + 2;
process.stdout.write(allBuf.subarray(0, split1));
setTimeout(() => {
  process.stdout.write(allBuf.subarray(split1, split2));
  setTimeout(() => {
    process.stdout.write(allBuf.subarray(split2));
  }, 15);
}, 15);
      `.trim(),
    );

    const fakeOpenCode = writeExecutableScript(
      binDir,
      "fake-opencode.mjs",
      `
const args = process.argv.slice(2);
const sIdx = args.indexOf("--session");
const sid = sIdx !== -1 ? args[sIdx + 1] : "oc-sess-42";
const prompt = args[args.length - 1];
console.log(JSON.stringify({ type: "session", sessionID: sid }));
console.log(JSON.stringify({ type: "reasoning", part: { text: "oc thinking" }, sessionID: sid }));
console.log(JSON.stringify({ type: "tool_use", part: { tool: "read_file", callID: "oc-1", state: { status: "running", input: { path: "a.ts" } } }, sessionID: sid }));
console.log(JSON.stringify({ type: "tool_use", part: { tool: "read_file", callID: "oc-1", state: { status: "completed", output: "done" } }, sessionID: sid }));
console.log(JSON.stringify({ type: "text", part: { text: "opencode:" + prompt + " sid=" + sid }, sessionID: sid }));
console.log(JSON.stringify({ type: "step_finish", part: { reason: "stop" }, sessionID: sid }));
      `.trim(),
    );

    const fakeCustomCli = writeExecutableScript(
      binDir,
      "fake-custom-cli.mjs",
      `
const args = process.argv.slice(2);
console.log(JSON.stringify({ type: "session_init", externalSessionId: "ag-77" }));
console.log("Plain fallback text: " + args.join(" "));
console.log(JSON.stringify({ type: "turn_done" }));
      `.trim(),
    );

    const customTemplates: Record<string, CliTemplateConfig> = {
      antigravity: {
        bin: fakeCustomCli,
        args: ["--mode", "stream", "{{prompt}}"],
        resumeArgs: ["--mode", "stream", "--resume", "{{sessionId}}", "{{prompt}}"],
        supportsBidirectionalStream: false,
      },
    };

    const stderrLogs: Array<{ runId: string; line: string }> = [];
    const adapter = new NativeCliAdapter({
      artifactsRoot,
      cliPaths: {
        claude: path.join(binDir, "non-existent-claude"),
        codex: fakeCodex,
        opencode: fakeOpenCode,
      },
      cliTemplates: customTemplates,
      onStderr: (runId, line) => stderrLogs.push({ runId, line }),
    });

    // discoverAgents 异步探活
    const discovered = await adapter.discoverAgents();
    const byId = new Map(discovered.map((d) => [d.agentId, d]));
    expect(byId.get("codex")?.available).toBe(true);
    expect(byId.get("opencode")?.available).toBe(true);
    expect(byId.get("antigravity")?.available).toBe(true);
    expect(byId.get("claude")?.available).toBe(false);

    // 1. Codex 分片 UTF-8 + stderr 告警 + exec resume
    const codexT1: AgentStreamEvent[] = [];
    await adapter.startRun(
      {
        runId: "run-codex-1",
        agentId: "codex",
        localPath: repoDir,
        briefMd: "codex brief",
        skills: [],
      },
      (ev) => codexT1.push(ev),
    );
    await waitFor(() => codexT1.some((e) => e.eventKind === "turn_done"));
    expect(codexT1.find((e) => e.eventKind === "session_init")?.externalSessionId).toBe("codex-thread-99");
    expect(codexT1.find((e) => e.eventKind === "thinking_summary")?.text).toBe("分析中文逻辑");
    expect(codexT1.find((e) => e.eventKind === "assistant_delta")?.text).toContain("你好世界:");
    expect(codexT1.some((e) => e.eventKind === "tool_use")).toBe(true);
    expect(codexT1.some((e) => e.eventKind === "tool_result")).toBe(true);
    expect(stderrLogs.some((s) => s.runId === "run-codex-1" && s.line.includes("experimental codex diagnostic"))).toBe(true);

    const codexT2: AgentStreamEvent[] = [];
    await adapter.resumeRun(
      { runId: "run-codex-1", messageMd: "codex follow up" },
      (ev) => codexT2.push(ev),
    );
    await waitFor(() => codexT2.some((e) => e.eventKind === "turn_done"));
    expect(codexT2.find((e) => e.eventKind === "assistant_delta")?.text).toBe("你好世界:codex follow up");

    // 2. OpenCode --format json & --session <sid>
    const ocT1: AgentStreamEvent[] = [];
    await adapter.startRun(
      {
        runId: "run-oc-1",
        agentId: "opencode",
        localPath: repoDir,
        briefMd: "oc brief",
        skills: [],
      },
      (ev) => ocT1.push(ev),
    );
    await waitFor(() => ocT1.some((e) => e.eventKind === "turn_done"));
    expect(ocT1.find((e) => e.eventKind === "session_init")?.externalSessionId).toBe("oc-sess-42");

    const ocT2: AgentStreamEvent[] = [];
    await adapter.resumeRun(
      { runId: "run-oc-1", messageMd: "oc next" },
      (ev) => ocT2.push(ev),
    );
    await waitFor(() => ocT2.some((e) => e.eventKind === "turn_done"));
    expect(ocT2.find((e) => e.eventKind === "assistant_delta")?.text).toBe("opencode:oc next sid=oc-sess-42");

    // 3. Antigravity 自定义模板与纯文本行兜底
    const agT1: AgentStreamEvent[] = [];
    await adapter.startRun(
      {
        runId: "run-ag-1",
        agentId: "antigravity",
        localPath: repoDir,
        briefMd: "ag brief",
        skills: [],
      },
      (ev) => agT1.push(ev),
    );
    await waitFor(() => agT1.some((e) => e.eventKind === "turn_done"));
    expect(agT1.find((e) => e.eventKind === "session_init")?.externalSessionId).toBe("ag-77");
    expect(agT1.find((e) => e.eventKind === "assistant_delta")?.text).toContain("Plain fallback text: --mode stream");

    const agT2: AgentStreamEvent[] = [];
    await adapter.resumeRun(
      { runId: "run-ag-1", messageMd: "ag turn 2" },
      (ev) => agT2.push(ev),
    );
    await waitFor(() => agT2.some((e) => e.eventKind === "turn_done"));
    expect(agT2.find((e) => e.eventKind === "assistant_delta")?.text).toContain("--resume ag-77 ag turn 2");

    // 4. Claude 一次性 -p 参数拼装与 stream_event 增量解析
    const claudeDriver = new ClaudeDriver();
    const oneShotInv = claudeDriver.buildInvocation({
      runId: "r-oneshot",
      prompt: "hello",
      cwd: repoDir,
      sandboxDir: root,
      briefPath: path.join(root, "brief.md"),
      skillsDir: path.join(root, "skills"),
      mcpConfigPath: path.join(root, "mcp.json"),
      bridgeUrl: "http://127.0.0.1:3910",
      model: "claude-sonnet-4",
      externalSessionId: "cs-1",
      isResume: true,
      preferBidirectional: false,
    });
    expect(oneShotInv.bidirectional).toBe(false);
    expect(oneShotInv.args).toEqual([
      "-p",
      "hello",
      "--output-format",
      "stream-json",
      "--verbose",
      "--resume",
      "cs-1",
      "--mcp-config",
      path.join(root, "mcp.json"),
      "--model",
      "claude-sonnet-4",
    ]);

    const streamState: DriverParseState = {};
    const se1 = claudeDriver.parseStdoutLine(
      JSON.stringify({
        type: "stream_event",
        event: { type: "content_block_start", content_block: { type: "tool_use", id: "t1", name: "studio_get_task_context" } },
      }),
      "r-oneshot",
      streamState,
    );
    const se2 = claudeDriver.parseStdoutLine(
      JSON.stringify({
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "plan" } },
      }),
      "r-oneshot",
      streamState,
    );
    const se3 = claudeDriver.parseStdoutLine(
      JSON.stringify({
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "hi" } },
      }),
      "r-oneshot",
      streamState,
    );
    expect(se1[0]?.eventKind).toBe("tool_use");
    expect(se2[0]?.eventKind).toBe("thinking_summary");
    expect(se3[0]?.eventKind).toBe("assistant_delta");
    expect(se3[0]?.text).toBe("hi");
  });

  it("kills entire parent+child process tree on interrupt and stopRun without spurious crash, and keeps target repo clean", async () => {
    const root = makeTempDir("gs-kill-tree-");
    const repoDir = path.join(root, "unity-repo");
    const artifactsRoot = path.join(root, "artifacts");
    const binDir = path.join(root, "bin");
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(binDir, { recursive: true });

    const pidLogPath = path.join(root, "spawned-pids.jsonl");
    const fakeWorker = writeExecutableScript(
      binDir,
      "fake-tree-claude.mjs",
      `
import { spawn } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline";

const args = process.argv.slice(2);
const rIdx = args.indexOf("--resume");
const resumeSid = rIdx !== -1 ? args[rIdx + 1] : null;
const sid = resumeSid || "tree-sess-1";

// 忽略 SIGTERM 以验证 graceMs 到期后 SIGKILL 进程树强杀
process.on("SIGTERM", () => {});

// 拉起持久化子孙进程
const helper = spawn(process.execPath, [
  "-e",
  "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"
], { stdio: "ignore" });

fs.appendFileSync(${JSON.stringify(pidLogPath)}, JSON.stringify({
  parentPid: process.pid,
  childPid: helper.pid,
  resumeSid,
}) + "\\n");

console.log(JSON.stringify({ type: "system", subtype: "init", session_id: sid }));

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  const prompt = msg?.message?.content ?? "";
  if (prompt.includes("initial stuck turn")) {
    // 故意卡住不输出 turn_done，等待外部 interrupt 强杀
    console.log(JSON.stringify({
      type: "assistant",
      session_id: sid,
      message: { content: [{ type: "text", text: "working-forever" }] },
    }));
    return;
  }
  console.log(JSON.stringify({
    type: "assistant",
    session_id: sid,
    message: { content: [{ type: "text", text: "redirected:" + sid + ":" + prompt }] },
  }));
  console.log(JSON.stringify({ type: "result", subtype: "success", session_id: sid, result: "ok" }));
});
      `.trim(),
    );

    const exits: RunExitEvent[] = [];
    const adapter = new NativeCliAdapter({
      artifactsRoot,
      cliPaths: { claude: fakeWorker },
      killGraceMs: 120,
      onRunExit: (ev) => exits.push(ev),
    });

    const events: AgentStreamEvent[] = [];
    const startRes = await adapter.startRun(
      {
        runId: "run-tree-1",
        agentId: "claude",
        localPath: repoDir,
        briefMd: "initial stuck turn",
        skills: [],
      },
      (ev) => events.push(ev),
    );
    activeCleanups.push(async () => {
      await adapter.stopRun({ runId: "run-tree-1" });
    });

    await waitFor(() =>
      events.some((e) => e.text?.includes("working-forever")),
    );

    const spawnedLines1 = fs
      .readFileSync(pidLogPath, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { parentPid: number; childPid: number; resumeSid: string | null });
    expect(spawnedLines1).toHaveLength(1);
    const { parentPid: p1, childPid: c1 } = spawnedLines1[0];
    expect(p1).toBe(startRes.pid);
    expect(isProcessAlive(p1)).toBe(true);
    expect(isProcessAlive(c1)).toBe(true);

    // 触发 interrupt：强杀父子进程树并立即以同一 externalSessionId 恢复新指令
    const interruptRes = await adapter.sendMessage("run-tree-1", {
      mode: "interrupt",
      messageMd: "switch to new direction",
    });

    expect(interruptRes.delivery).toBe("interrupted_resumed");
    expect(interruptRes.externalSessionId).toBe("tree-sess-1");

    // 校验原父进程与子孙进程均已彻底死亡
    expect(isProcessAlive(p1)).toBe(false);
    expect(isProcessAlive(c1)).toBe(false);

    // 不应触发未预期的崩溃失败告警
    const firstExit = exits.find((e) => e.runId === "run-tree-1");
    expect(firstExit?.expected).toBe(true);

    await waitFor(() =>
      events.some((e) => e.text?.includes("redirected:tree-sess-1:switch to new direction")),
    );

    const spawnedLines2 = fs
      .readFileSync(pidLogPath, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { parentPid: number; childPid: number; resumeSid: string | null });
    expect(spawnedLines2).toHaveLength(2);
    const { parentPid: p2, childPid: c2, resumeSid } = spawnedLines2[1];
    expect(resumeSid).toBe("tree-sess-1");
    expect(isProcessAlive(p2)).toBe(true);
    expect(isProcessAlive(c2)).toBe(true);

    // 触发 stopRun：强杀第二棵进程树并清理沙箱
    const stopRes = await adapter.stopRun({ runId: "run-tree-1", reason: "cancelled_by_user" });
    expect(stopRes.stopped).toBe(true);
    expect(stopRes.wasRunning).toBe(true);
    expect(isProcessAlive(p2)).toBe(false);
    expect(isProcessAlive(c2)).toBe(false);

    const inspectStopped = await adapter.inspectRun({ runId: "run-tree-1" });
    expect(inspectStopped.state).toBe("cancelled");
    expect(inspectStopped.processAlive).toBe(false);

    await adapter.cleanupWorkspace({ runId: "run-tree-1" });
    expect(fs.existsSync(startRes.sandboxDir)).toBe(false);
    // 目标仓库零污染
    expect(fs.readdirSync(repoDir)).toEqual([]);
  });

  it("queues messages during active turn and delivers them only after turn_done", async () => {
    const root = makeTempDir("gs-queue-mode-");
    const repoDir = path.join(root, "repo");
    const artifactsRoot = path.join(root, "artifacts");
    const binDir = path.join(root, "bin");
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(binDir, { recursive: true });

    const fakeQueueCli = writeExecutableScript(
      binDir,
      "fake-queue-claude.mjs",
      `
import readline from "node:readline";

console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "q-sess-1" }));
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let idx = 0;
rl.on("line", (line) => {
  if (!line.trim()) return;
  idx += 1;
  const msg = JSON.parse(line);
  const prompt = msg?.message?.content ?? "";
  const currentIdx = idx;
  console.log(JSON.stringify({
    type: "assistant",
    session_id: "q-sess-1",
    message: { content: [{ type: "text", text: "start-" + currentIdx + ":" + prompt }] },
  }));
  const delayMs = currentIdx === 1 ? 150 : 20;
  setTimeout(() => {
    console.log(JSON.stringify({
      type: "result",
      subtype: "success",
      session_id: "q-sess-1",
      result: "end-" + currentIdx,
    }));
  }, delayMs);
});
      `.trim(),
    );

    const adapter = new NativeCliAdapter({
      artifactsRoot,
      cliPaths: { claude: fakeQueueCli },
    });

    const events: AgentStreamEvent[] = [];
    await adapter.startRun(
      {
        runId: "run-queue-1",
        agentId: "claude",
        localPath: repoDir,
        briefMd: "turn-one-slow",
        skills: [],
      },
      (ev) => events.push(ev),
    );
    activeCleanups.push(async () => {
      await adapter.stopRun({ runId: "run-queue-1" });
    });

    // 等 Turn 1 开始输出但尚未 emit turn_done
    await waitFor(() =>
      events.some((e) => e.text?.includes("start-1:turn-one-slow")),
    );
    expect(events.some((e) => e.eventKind === "turn_done")).toBe(false);

    // 在 Turn 1 运行中排队发送消息
    const qRes = await adapter.sendMessage("run-queue-1", {
      mode: "queue",
      messageMd: "turn-two-queued",
    });
    expect(qRes.delivery).toBe("queued");
    expect(qRes.queuedCount).toBe(1);

    // 等待两轮均结束
    await waitFor(
      () => events.filter((e) => e.eventKind === "turn_done").length >= 2,
      4000,
    );

    const timeline = events
      .filter((e) => e.eventKind === "assistant_delta" || e.eventKind === "turn_done")
      .map((e) => `${e.eventKind}:${e.text ?? ""}`);

    const t1DoneIdx = timeline.indexOf("turn_done:end-1");
    const t2StartIdx = timeline.indexOf("assistant_delta:start-2:turn-two-queued");
    const t2DoneIdx = timeline.indexOf("turn_done:end-2");

    expect(t1DoneIdx).toBeGreaterThan(-1);
    expect(t2StartIdx).toBeGreaterThan(t1DoneIdx);
    expect(t2DoneIdx).toBeGreaterThan(t2StartIdx);
  });

  it("enforces LoopbackBridge runId auth, forwards tools with in-memory taskToken, streams single & directory multipart uploads with fields first, and rejects symlink escapes", async () => {
    const root = makeTempDir("gs-bridge-");
    const repoDir = path.join(root, "repo");
    const outsideDir = path.join(root, "outside-secret");
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(outsideDir, "secret.txt"), "top-secret", "utf8");

    const pngBytes = Buffer.from(
      "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
      "hex",
    );
    const pngRelPath = "captures/design-master.png";
    fs.mkdirSync(path.dirname(path.join(repoDir, pngRelPath)), { recursive: true });
    fs.writeFileSync(path.join(repoDir, pngRelPath), pngBytes);

    // 构造多文件嵌套目录 html_bundle
    const bundleDir = path.join(repoDir, "dist-html");
    fs.mkdirSync(path.join(bundleDir, "assets"), { recursive: true });
    fs.mkdirSync(path.join(bundleDir, "styles"), { recursive: true });
    fs.writeFileSync(
      path.join(bundleDir, "assets", "app.js"),
      "console.log('bundle-ok');",
      "utf8",
    );
    fs.writeFileSync(
      path.join(bundleDir, "styles", "main.css"),
      "body { margin: 0; }",
      "utf8",
    );
    fs.writeFileSync(
      path.join(bundleDir, "index.html"),
      "<!doctype html><html><body>OK</body></html>",
      "utf8",
    );

    const uploadReceiver = await startMultipartUploadReceiver();
    activeCleanups.push(() => uploadReceiver.close());

    const forwardedCalls: Array<{
      runId: string;
      taskToken: string;
      toolName: string;
      args: unknown;
    }> = [];

    const bridge = new LoopbackBridge({
      port: 0,
      serverHttpBaseUrl: uploadReceiver.baseUrl,
      runnerToken: "runner-secret-tok-1",
      forwardMcpInvoke: async (input) => {
        forwardedCalls.push(input);
        return {
          ok: true,
          result: {
            ok: true,
            taskId: "task-1",
            progressPct: Number((input.args as { progressPct?: number })?.progressPct ?? 0),
          },
        };
      },
    });
    const port = await bridge.start();
    activeCleanups.push(() => bridge.stop());

    expect(port).toBeGreaterThan(0);
    expect(bridge.getBaseUrl()).toBe(`http://127.0.0.1:${port}`);

    bridge.registerRun({
      runId: "run-bridge-1",
      taskToken: "tt-initial-abc",
      projectId: "proj-1",
      taskId: "task-1",
      runnerId: "runner-1",
      localPath: repoDir,
    });

    // 1. 未知 runId -> 403
    const unknownRes = await fetch(`${bridge.getBaseUrl()}/mcp/invoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        toolName: "studio_update_progress",
        runId: "unknown-run",
        args: { progressPct: 10, summary: "x" },
      }),
    });
    expect(unknownRes.status).toBe(403);
    const unknownJson = (await unknownRes.json()) as {
      error: { code: string; message: string };
    };
    expect(unknownJson.error.code).toBeTruthy();

    // 2. 非法工具名 -> 400
    const badToolRes = await fetch(`${bridge.getBaseUrl()}/mcp/invoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-studio-run-id": "run-bridge-1" },
      body: JSON.stringify({
        toolName: "not_a_studio_tool",
        args: {},
      }),
    });
    expect(badToolRes.status).toBe(400);

    // 3. 普通 MCP 工具通过 BridgeClient 转发，附带内存中的 taskToken 与 token 轮换
    const client = new BridgeClient({
      bridgeUrl: bridge.getBaseUrl(),
      defaultRunId: "run-bridge-1",
    });
    const progOut = await client.invoke("studio_update_progress", {
      progressPct: 45,
      summary: "building",
    });
    expect(progOut).toEqual({ ok: true, taskId: "task-1", progressPct: 45 });
    expect(forwardedCalls[0]).toMatchObject({
      runId: "run-bridge-1",
      taskToken: "tt-initial-abc",
      toolName: "studio_update_progress",
    });

    bridge.updateTaskToken("run-bridge-1", "tt-rotated-xyz");
    await client.invoke("studio_update_progress", {
      progressPct: 80,
      summary: "nearly done",
    });
    expect(forwardedCalls[1]?.taskToken).toBe("tt-rotated-xyz");

    // 4. 单文件 PNG 流式上传（文本字段必须全部先于文件 Part）
    const imgOut = await client.invoke("studio_upload_artifact", {
      name: "design-master",
      kind: "image",
      localPath: pngRelPath,
      pin: true,
      metadata: { stage: "concept" },
    });
    expect(imgOut).toEqual({
      ok: true,
      artifactId: "art-1",
      kind: "image",
      thumbnailReady: true,
    });
    expect(uploadReceiver.uploads).toHaveLength(1);
    const upload1 = uploadReceiver.uploads[0];
    expect(upload1.headers.authorization).toBe("Bearer runner-secret-tok-1");
    expect(upload1.headers["x-task-token"]).toBe("tt-rotated-xyz");

    const firstFileIdx1 = upload1.parts.findIndex((p) => p.type === "file");
    expect(firstFileIdx1).toBeGreaterThan(0);
    expect(
      upload1.parts.slice(firstFileIdx1).every((p) => p.type === "file"),
    ).toBe(true);
    const fields1 = Object.fromEntries(
      upload1.parts
        .slice(0, firstFileIdx1)
        .map((p) => [p.name, p.valueText]),
    );
    expect(fields1.taskToken).toBe("tt-rotated-xyz");
    expect(fields1.projectId).toBe("proj-1");
    expect(fields1.taskId).toBe("task-1");
    expect(fields1.runId).toBe("run-bridge-1");
    expect(fields1.kind).toBe("image");
    expect(fields1.name).toBe("design-master");
    expect(fields1.fileName).toBe("design-master.png");
    expect(fields1.pinned).toBe("true");
    expect(JSON.parse(fields1.metadata ?? "{}")).toEqual({ stage: "concept" });
    expect(upload1.parts[firstFileIdx1]?.filename).toBe("design-master.png");
    expect(upload1.parts[firstFileIdx1]?.fileData?.equals(pngBytes)).toBe(true);

    // 5. 多文件嵌套目录 html_bundle 流式上传
    const bundleOut = await client.invoke("studio_upload_artifact", {
      name: "bbox-review",
      kind: "html_bundle",
      localPath: "dist-html",
      entryFile: "index.html",
      pin: false,
    });
    expect(bundleOut).toEqual({
      ok: true,
      artifactId: "art-2",
      kind: "html_bundle",
      thumbnailReady: false,
    });
    expect(uploadReceiver.uploads).toHaveLength(2);
    const upload2 = uploadReceiver.uploads[1];
    const firstFileIdx2 = upload2.parts.findIndex((p) => p.type === "file");
    expect(firstFileIdx2).toBeGreaterThan(0);
    expect(
      upload2.parts.slice(firstFileIdx2).every((p) => p.type === "file"),
    ).toBe(true);
    const fields2 = Object.fromEntries(
      upload2.parts
        .slice(0, firstFileIdx2)
        .map((p) => [p.name, p.valueText]),
    );
    expect(fields2.kind).toBe("html_bundle");
    expect(fields2.entryFile).toBe("index.html");
    expect(fields2.fileName).toBeUndefined();
    const uploadedRelNames = upload2.parts
      .slice(firstFileIdx2)
      .map((p) => p.filename)
      .sort();
    expect(uploadedRelNames).toEqual([
      "assets/app.js",
      "index.html",
      "styles/main.css",
    ]);

    // 6. 拒绝目录内符号链接逃逸，禁止触发上传
    const symlinkBundle = path.join(repoDir, "evil-bundle");
    fs.mkdirSync(symlinkBundle, { recursive: true });
    fs.writeFileSync(path.join(symlinkBundle, "index.html"), "<h1>ok</h1>", "utf8");
    fs.symlinkSync(
      path.join(outsideDir, "secret.txt"),
      path.join(symlinkBundle, "leak.txt"),
    );

    await expect(
      client.invoke("studio_upload_artifact", {
        name: "evil-bundle",
        kind: "html_bundle",
        localPath: "evil-bundle",
      }),
    ).rejects.toThrow();
    expect(uploadReceiver.uploads).toHaveLength(2);

    // 直接指向单个符号链接文件也必须拒绝
    const directSymlink = path.join(repoDir, "direct-link.txt");
    fs.symlinkSync(path.join(outsideDir, "secret.txt"), directSymlink);
    await expect(
      client.invoke("studio_upload_artifact", {
        name: "direct-link",
        kind: "file",
        localPath: "direct-link.txt",
      }),
    ).rejects.toThrow();
    expect(uploadReceiver.uploads).toHaveLength(2);

    // 6b. 无 localPath 的 build_link 走 forwardMcpInvoke 转发而非 multipart
    const callCountBefore = forwardedCalls.length;
    await client.invoke("studio_upload_artifact", {
      name: "webgl-build",
      kind: "build_link",
      url: "https://builds.example.local/webgl",
    });
    expect(forwardedCalls).toHaveLength(callCountBefore + 1);
    expect(forwardedCalls.at(-1)?.toolName).toBe("studio_upload_artifact");
    expect(uploadReceiver.uploads).toHaveLength(2);

    // 7. 吊销 runId 后所有工具调用返回 403
    bridge.revokeRun("run-bridge-1");
    expect(bridge.isRevoked("run-bridge-1")).toBe(true);
    const revokedRes = await fetch(`${bridge.getBaseUrl()}/mcp/invoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        toolName: "studio_update_progress",
        runId: "run-bridge-1",
        args: { progressPct: 99, summary: "after revoke" },
      }),
    });
    expect(revokedRes.status).toBe(403);
  });

  it("resumeRun during warmClosing waits/kills closing child PID cleanly before spawning replacement without orphan processes", async () => {
    const root = makeTempDir("gs-warm-closing-race-");
    const repoDir = path.join(root, "repo");
    const artifactsRoot = path.join(root, "artifacts");
    const binDir = path.join(root, "bin");
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(binDir, { recursive: true });

    const pidLogPath = path.join(root, "pids.jsonl");
    const stickyClaude = writeExecutableScript(
      binDir,
      "fake-sticky-claude.mjs",
      `
import fs from "node:fs";
import readline from "node:readline";

const args = process.argv.slice(2);
const rIdx = args.indexOf("--resume");
const resumeSid = rIdx !== -1 ? args[rIdx + 1] : null;
const sid = resumeSid || "warm-close-sess-1";

fs.appendFileSync(${JSON.stringify(pidLogPath)}, JSON.stringify({
  pid: process.pid,
  resumeSid,
}) + "\\n");

// Keep event loop alive even after stdin EOF so warmClosing waits/kills cleanly
const keepAlive = setInterval(() => {}, 1000);
process.on("SIGTERM", () => {
  clearInterval(keepAlive);
  process.exit(0);
});

console.log(JSON.stringify({ type: "system", subtype: "init", session_id: sid }));
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  const promptText = msg?.message?.content ?? msg?.prompt ?? "";
  console.log(JSON.stringify({
    type: "assistant",
    session_id: sid,
    message: { content: [{ type: "text", text: "pid=" + process.pid + " resume=" + (resumeSid || "none") + " prompt=" + promptText }] },
  }));
  console.log(JSON.stringify({ type: "result", subtype: "success", session_id: sid, result: "ok" }));
});
      `.trim(),
    );

    const adapter = new NativeCliAdapter({
      artifactsRoot,
      cliPaths: { claude: stickyClaude },
      warmIdleTtlMs: 90,
      killGraceMs: 120,
    });
    activeCleanups.push(async () => {
      await adapter.dispose();
    });

    const t1Events: AgentStreamEvent[] = [];
    const startRes = await adapter.startRun(
      {
        runId: "run-warm-closing-1",
        agentId: "claude",
        localPath: repoDir,
        briefMd: "turn 1",
        skills: [],
      },
      (ev) => t1Events.push(ev),
    );
    const pid1 = startRes.pid!;
    await waitFor(() => t1Events.some((e) => e.eventKind === "turn_done"));

    // Wait until warmIdleTtlMs fires (warmAlive flips false while process is still alive in warmClosing)
    await waitFor(async () => {
      const snap = await adapter.inspectRun({ runId: "run-warm-closing-1" });
      return snap.found && !snap.warmAlive && snap.processAlive;
    });
    expect(isProcessAlive(pid1)).toBe(true);

    // Immediately invoke resumeRun while old child is still closing
    const t2Events: AgentStreamEvent[] = [];
    const resumeRes = await adapter.resumeRun(
      { runId: "run-warm-closing-1", messageMd: "turn 2 during warmClosing" },
      (ev) => t2Events.push(ev),
    );
    await waitFor(() => t2Events.some((e) => e.eventKind === "turn_done"));

    expect(resumeRes.warmReused).toBe(false);
    expect(resumeRes.pid).not.toBe(pid1);
    expect(isProcessAlive(pid1)).toBe(false);
    expect(isProcessAlive(resumeRes.pid!)).toBe(true);
    expect(
      t2Events.find((e) => e.eventKind === "assistant_delta")?.text,
    ).toContain("resume=warm-close-sess-1");
    expect(
      t2Events.find((e) => e.eventKind === "assistant_delta")?.text,
    ).toContain("turn 2 during warmClosing");

    await adapter.dispose();
    expect(isProcessAlive(resumeRes.pid!)).toBe(false);
    expect((await adapter.inspectRun({ runId: "run-warm-closing-1" })).found).toBe(false);
  });

  it("omits {{model}} flag-value pair cleanly in AntigravityDriver when model is unset and prunes finished adapter records", async () => {
    const root = makeTempDir("gs-ag-model-prune-");
    const repoDir = path.join(root, "repo");
    const artifactsRoot = path.join(root, "artifacts");
    const binDir = path.join(root, "bin");
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(binDir, { recursive: true });

    const driverSplit = new AntigravityDriver({
      bin: "ag",
      startArgs: ["run", "--mode", "stream", "--model", "{{model}}", "{{prompt}}"],
    });
    const noModelInv = driverSplit.buildInvocation({
      runId: "r-nomodel",
      prompt: "do work",
      cwd: repoDir,
      sandboxDir: root,
      briefPath: path.join(root, "brief.md"),
      skillsDir: path.join(root, "skills"),
      mcpConfigPath: path.join(root, "mcp.json"),
      bridgeUrl: "http://127.0.0.1:3910",
      isResume: false,
    });
    expect(noModelInv.args).toEqual(["run", "--mode", "stream", "do work"]);

    const emptyModelInv = driverSplit.buildInvocation({
      runId: "r-emptymodel",
      prompt: "do work",
      cwd: repoDir,
      sandboxDir: root,
      briefPath: path.join(root, "brief.md"),
      skillsDir: path.join(root, "skills"),
      mcpConfigPath: path.join(root, "mcp.json"),
      bridgeUrl: "http://127.0.0.1:3910",
      model: "  ",
      isResume: false,
    });
    expect(emptyModelInv.args).toEqual(["run", "--mode", "stream", "do work"]);

    const withModelInv = driverSplit.buildInvocation({
      runId: "r-withmodel",
      prompt: "do work",
      cwd: repoDir,
      sandboxDir: root,
      briefPath: path.join(root, "brief.md"),
      skillsDir: path.join(root, "skills"),
      mcpConfigPath: path.join(root, "mcp.json"),
      bridgeUrl: "http://127.0.0.1:3910",
      model: "gemini-2.5-pro",
      isResume: false,
    });
    expect(withModelInv.args).toEqual([
      "run",
      "--mode",
      "stream",
      "--model",
      "gemini-2.5-pro",
      "do work",
    ]);

    const driverEq = new AntigravityDriver({
      bin: "ag",
      startArgs: ["run", "--model={{model}}", "{{prompt}}"],
    });
    expect(
      driverEq.buildInvocation({
        runId: "r-eq",
        prompt: "hi",
        cwd: repoDir,
        sandboxDir: root,
        briefPath: path.join(root, "brief.md"),
        skillsDir: path.join(root, "skills"),
        mcpConfigPath: path.join(root, "mcp.json"),
        bridgeUrl: "http://127.0.0.1:3910",
        model: null,
        isResume: false,
      }).args,
    ).toEqual(["run", "hi"]);

    const fastCli = writeExecutableScript(
      binDir,
      "fast-echo.mjs",
      `console.log(JSON.stringify({ type: "turn_done", text: "ok" }));`,
    );
    const adapter = new NativeCliAdapter({
      artifactsRoot,
      cliTemplates: {
        fast: {
          bin: fastCli,
          startArgs: ["--model", "{{model}}", "{{prompt}}"],
        },
      },
      maxFinishedRunRecords: 2,
    });
    activeCleanups.push(async () => {
      await adapter.dispose();
    });

    for (let i = 1; i <= 4; i += 1) {
      let done = false;
      await adapter.startRun(
        {
          runId: `prune-run-${i}`,
          agentId: "fast",
          localPath: repoDir,
          briefMd: `msg-${i}`,
          skills: [],
          onExit: () => {
            done = true;
          },
        },
        () => {},
      );
      await waitFor(() => done);
    }

    expect((await adapter.inspectRun({ runId: "prune-run-1" })).found).toBe(false);
    expect((await adapter.inspectRun({ runId: "prune-run-2" })).found).toBe(false);
    expect((await adapter.inspectRun({ runId: "prune-run-3" })).found).toBe(true);
    expect((await adapter.inspectRun({ runId: "prune-run-4" })).found).toBe(true);
  });
});
