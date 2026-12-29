import { describe, expect, it } from "vitest";
import {
  ClassifiedSchedulingErrorSchema,
  SCHEDULING_ERROR_META,
  SchedulingErrorCategorySchema,
  classifySchedulingError,
  type SchedulingErrorCategory,
} from "../src/scheduling-errors.js";

const EXPECTED_CATEGORIES: SchedulingErrorCategory[] = [
  "network_error",
  "auth_failed",
  "credential_expired",
  "model_unavailable",
  "model_capability_mismatch",
  "rate_limited",
  "quota_exhausted",
  "cli_not_installed",
  "workspace_create_failed",
  "disk_space_low",
  "permission_denied",
  "execution_timeout",
];

describe("scheduling error taxonomy & classifier", () => {
  it("defines the exact 12 canonical error categories with complete metadata", () => {
    expect(SchedulingErrorCategorySchema.options).toEqual(EXPECTED_CATEGORIES);
    expect(Object.keys(SCHEDULING_ERROR_META).sort()).toEqual(
      [...EXPECTED_CATEGORIES].sort(),
    );

    for (const cat of EXPECTED_CATEGORIES) {
      const meta = SCHEDULING_ERROR_META[cat];
      expect(meta.labelZh.trim().length).toBeGreaterThan(0);
      expect(typeof meta.defaultRetryable).toBe("boolean");
      expect(typeof meta.requiresUserAction).toBe("boolean");
      expect(meta.defaultRecoveryHintZh.trim().length).toBeGreaterThan(0);
    }

    const immediateStop: SchedulingErrorCategory[] = [
      "auth_failed",
      "credential_expired",
      "model_capability_mismatch",
      "cli_not_installed",
      "disk_space_low",
      "permission_denied",
      "workspace_create_failed",
    ];
    for (const cat of immediateStop) {
      expect(SCHEDULING_ERROR_META[cat].defaultRetryable).toBe(false);
      expect(SCHEDULING_ERROR_META[cat].requiresUserAction).toBe(true);
    }
  });

  it("classifies ACP -32000 and auth errors as auth_failed, never network_error", () => {
    const cases = [
      {
        message: "ACP error (-32000): provider authentication required",
        code: -32000,
      },
      { message: "Authentication required" },
      { message: "HTTP 401 Unauthorized from provider" },
      { message: "invalid_api_key provided" },
    ];

    for (const input of cases) {
      const res = classifySchedulingError(input);
      expect(res.category).toBe("auth_failed");
      expect(res.retryable).toBe(false);
      expect(res.requiresUserAction).toBe(true);
      expect(ClassifiedSchedulingErrorSchema.safeParse(res).success).toBe(true);
    }
  });

  it("classifies all 12 categories deterministically", () => {
    const table: Array<{
      input: { message: string; code?: number | string | null; data?: unknown };
      expected: SchedulingErrorCategory;
    }> = [
      {
        input: { message: "OAuth token expired during refresh" },
        expected: "credential_expired",
      },
      {
        input: { message: "invalid_grant: token refresh failed" },
        expected: "credential_expired",
      },
      {
        input: { message: "expired api key" },
        expected: "credential_expired",
      },
      {
        input: { message: "read ETIMEDOUT connecting to host" },
        expected: "network_error",
      },
      {
        input: { message: "socket hang up: ECONNRESET" },
        expected: "network_error",
      },
      {
        input: { message: "TypeError: fetch failed" },
        expected: "network_error",
      },
      {
        input: { message: "turn timed out waiting for output" },
        expected: "execution_timeout",
      },
      {
        input: { message: "aborted due to inactivity" },
        expected: "execution_timeout",
      },
      {
        input: { message: "429 too many requests" },
        expected: "rate_limited",
      },
      {
        input: { message: "402 payment required" },
        expected: "quota_exhausted",
      },
      {
        input: { message: "insufficient_quota on current account" },
        expected: "quota_exhausted",
      },
      {
        input: { message: "model not found: foo/bar" },
        expected: "model_unavailable",
      },
      {
        input: { message: "strictCapabilityFloor: no model matches capability" },
        expected: "model_capability_mismatch",
      },
      {
        input: { message: "spawn opencode ENOENT", code: "ENOENT" },
        expected: "cli_not_installed",
      },
      {
        input: { message: "git worktree add failed: index.lock exists" },
        expected: "workspace_create_failed",
      },
      {
        input: { message: "ENOSPC: no space left on device", code: "ENOSPC" },
        expected: "disk_space_low",
      },
      {
        input: { message: "EACCES: permission denied opening path", code: "EACCES" },
        expected: "permission_denied",
      },
    ];

    for (const row of table) {
      const res = classifySchedulingError(row.input);
      expect(res.category, row.input.message).toBe(row.expected);
      expect(ClassifiedSchedulingErrorSchema.safeParse(res).success).toBe(true);
    }

    expect(classifySchedulingError({ message: "ETIMEDOUT" }).retryable).toBe(true);
    expect(classifySchedulingError({ message: "ETIMEDOUT" }).requiresUserAction).toBe(
      false,
    );
    expect(classifySchedulingError({ message: "turn timed out" }).retryable).toBe(true);
  });

  it("redacts embedded secrets from error summaries", () => {
    const res = classifySchedulingError({
      message: "ACP error (-32000): invalid header Bearer sk-ant-secret1234567890",
      code: -32000,
    });
    expect(res.category).toBe("auth_failed");
    expect(res.rpcCode).toBe(-32000);
    expect(res.summary).not.toContain("sk-ant-secret1234567890");
    expect(ClassifiedSchedulingErrorSchema.safeParse(res).success).toBe(true);
  });
});
