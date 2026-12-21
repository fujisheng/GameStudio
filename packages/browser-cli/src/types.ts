export const BROWSER_CLI_VERSION = "0.4.20";

export const EXIT_CODES = {
  OK: 0,
  ERROR: 1,
  USAGE: 2,
  UNAVAILABLE: 3,
  FORBIDDEN: 4,
  USER_CONTROL: 5,
} as const;

export type BrowserCliExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

export interface SpacePageSummary {
  label: string;
  tabId: string;
  title: string;
  url: string;
  active: boolean;
  openerLabel?: string | null;
}

export interface SpaceSummary {
  id: string;
  name: string;
  kind: "user" | "agent";
  status: "active" | "handoff_pending" | "finished";
  ownership: "user" | "agent" | "agentDelegatedToUser";
  isolated: boolean;
  pages: SpacePageSummary[];
}

export interface BrowserRpcResponse<T = unknown> {
  ok: boolean;
  data?: T;
  spacesSummary?: SpaceSummary[];
  error?: {
    code: string;
    message: string;
    status?: number;
  };
}

export interface BrowserCliConfig {
  endpoint: string | null;
  socketPath: string | null;
  token: string;
  defaultSpace: string | null;
  source: "env" | "file";
}

export class BrowserCliError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly exitCode: BrowserCliExitCode,
    readonly statusCode?: number,
  ) {
    super(message);
    this.name = "BrowserCliError";
  }
}

export function mapErrorCodeToExitCode(code: string, statusCode?: number): BrowserCliExitCode {
  if (
    code === "SPACE_DELEGATED_TO_USER" ||
    code === "WAIT_CONTROL_TIMEOUT"
  ) {
    return EXIT_CODES.USER_CONTROL;
  }
  if (
    code === "FORBIDDEN_ROLE" ||
    code === "USER_SPACE_PROTECTED" ||
    code === "AGENT_OPERATION_FORBIDDEN" ||
    code === "AGENT_CDP_METHOD_BLOCKED" ||
    code === "SCREENSHOT_PATH_FORBIDDEN" ||
    code === "BROWSER_TAB_SPACE_MISMATCH" ||
    code === "UNAUTHORIZED" ||
    statusCode === 401 ||
    statusCode === 403
  ) {
    return EXIT_CODES.FORBIDDEN;
  }
  if (
    code === "PLUGIN_DISABLED" ||
    code === "BROWSER_KERNEL_NOT_RUNNING" ||
    code === "RUNTIME_NOT_PROVISIONED" ||
    code === "RUNTIME_PROVISION_FAILED" ||
    code === "CONNECTION_REFUSED" ||
    code === "CONFIG_NOT_FOUND" ||
    code === "AGENT_CLI_PROVIDER_NOT_FOUND" ||
    statusCode === 503
  ) {
    return EXIT_CODES.UNAVAILABLE;
  }
  if (
    code === "INVALID_ARGS" ||
    code === "INVALID_AGENT_RPC_REQUEST" ||
    code === "MISSING_URL" ||
    code === "MISSING_TARGET" ||
    code === "MISSING_VALUE" ||
    code === "MISSING_HANDOFF_REASON"
  ) {
    return EXIT_CODES.USAGE;
  }
  return EXIT_CODES.ERROR;
}
