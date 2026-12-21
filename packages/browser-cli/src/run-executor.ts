import util from "node:util";
import type { BrowserRpcClient } from "./rpc-client.js";
import { createScriptRuntimeApi, type PageHandle, type SpaceHandle } from "./script-api.js";
import { BrowserCliError, EXIT_CODES } from "./types.js";

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...fnArgs: unknown[]) => Promise<unknown>;

export interface RunScriptResult {
  logs: string[];
  result: unknown;
}

export interface RunScriptOptions {
  code: string;
  space?: string | null;
  timeoutMs?: number;
}

export async function runBrowserScript(
  client: BrowserRpcClient,
  options: RunScriptOptions,
): Promise<RunScriptResult> {
  const timeoutMs = Math.max(100, options.timeoutMs ?? 120_000);
  const logs: string[] = [];
  const api = createScriptRuntimeApi(client);

  let defaultSpace: SpaceHandle | undefined;
  let defaultPage: PageHandle | undefined;
  if (options.space?.trim()) {
    defaultSpace = await api.openSpace(options.space.trim());
    defaultPage = defaultSpace.page("p1");
  }

  const capturedConsole = {
    log: (...args: unknown[]) => logs.push(util.format(...args)),
    info: (...args: unknown[]) => logs.push(util.format(...args)),
    warn: (...args: unknown[]) => logs.push(util.format(...args)),
    error: (...args: unknown[]) => logs.push(util.format(...args)),
    debug: (...args: unknown[]) => logs.push(util.format(...args)),
  };

  const fn = new AsyncFunction(
    "listSpaces",
    "openSpace",
    "useSpace",
    "help",
    "space",
    "page",
    "console",
    options.code,
  );

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const execPromise = fn(
      api.listSpaces,
      api.openSpace,
      api.useSpace,
      api.help,
      defaultSpace,
      defaultPage,
      capturedConsole,
    );
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(
          new BrowserCliError(
            "SCRIPT_TIMEOUT",
            `gs-browser 脚本执行超时（${timeoutMs}ms）`,
            EXIT_CODES.ERROR,
          ),
        );
      }, timeoutMs);
      timer.unref?.();
    });
    const result = await Promise.race([execPromise, timeoutPromise]);
    return { logs, result };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
