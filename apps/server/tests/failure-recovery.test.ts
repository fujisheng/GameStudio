import { describe, expect, it } from "vitest";
import {
  RecoveryTracker,
  classifyFailure,
  evaluateRecoveryDecision,
  type ConnectivityProbe,
} from "../src/scheduling/failure-recovery.js";

describe("Failure Classification & Unified Recovery Policy (TDD)", () => {
  it("classifies transient network, ambiguous auth/network, terminal env errors, and retryable execution failures", () => {
    expect(
      classifyFailure(
        'Post "https://oauth2.googleapis.com/token": dial tcp: lookup oauth2.googleapis.com: no such host',
      ),
    ).toBe("transient_network");
    expect(classifyFailure("request failed: context deadline exceeded")).toBe(
      "transient_network",
    );
    expect(classifyFailure("read ECONNRESET (HTTP 503 upstream)")).toBe(
      "transient_network",
    );

    expect(
      classifyFailure("启动或运行异常：ACP error (-32000): Authentication required"),
    ).toBe("auth_or_network_ambiguous");
    expect(classifyFailure("Silent sign-in failed; token refresh failed")).toBe(
      "auth_or_network_ambiguous",
    );

    expect(
      classifyFailure("ACP executable 'foo' for provider 'custom' not found"),
    ).toBe("terminal_failure");
    expect(
      classifyFailure("ACP provider 'unknown' is not registered"),
    ).toBe("terminal_failure");
    expect(
      classifyFailure("Worktree base escapes project root: /tmp/bad"),
    ).toBe("terminal_failure");

    expect(
      classifyFailure("TypeScript compilation exited with status 2"),
    ).toBe("retryable_execution");
  });

  it("defers transient network errors with capped exponential backoff without consuming auto-heal rounds", async () => {
    const tracker = new RecoveryTracker();
    const offlineProbe: ConnectivityProbe = {
      check: async () => ({ reachable: false, detail: "dns offline" }),
    };

    const delays: number[] = [];
    for (let i = 0; i < 5; i++) {
      const d = await evaluateRecoveryDecision({
        key: "tkt-net-1",
        errorMessage: "dial tcp: lookup oauth2.googleapis.com: no such host",
        tracker,
        connectivityProbe: offlineProbe,
        maxAutoHealRounds: 2,
        networkBackoffBaseMs: 5_000,
        networkBackoffMaxMs: 60_000,
        maxNetworkWaitMs: 7_200_000,
        now: 1_000 + i * 1_000,
      });
      expect(d.action).toBe("wait_network");
      delays.push(d.delayMs);
    }

    expect(delays[0]).toBe(5_000);
    expect(delays[1]).toBe(10_000);
    expect(delays[2]).toBe(20_000);
    expect(delays[3]).toBe(40_000);
    expect(delays[4]).toBe(60_000);
    expect(tracker.get("tkt-net-1")).toMatchObject({
      state: "waiting_network",
      attempt: 5,
    });

    // Exceeding maxNetworkWaitMs converts into terminal failure
    const expired = await evaluateRecoveryDecision({
      key: "tkt-net-1",
      errorMessage: "dial tcp: lookup oauth2.googleapis.com: no such host",
      tracker,
      connectivityProbe: offlineProbe,
      maxAutoHealRounds: 2,
      maxNetworkWaitMs: 7_200_000,
      now: 1_000 + 7_200_001,
    });
    expect(expired.action).toBe("fail_terminal");
    expect(expired.category).toBe("network_timeout");
  });

  it("disambiguates ACP -32000 Authentication required using ConnectivityProbe + short buffer before failing", async () => {
    const tracker = new RecoveryTracker();
    let online = false;
    const probe: ConnectivityProbe = {
      check: async () =>
        online
          ? { reachable: true, detail: "ok" }
          : { reachable: false, detail: "ENOTFOUND" },
    };

    // Offline -> classified as waiting_network, never fatal auth
    const offlineAuth = await evaluateRecoveryDecision({
      key: "tkt-auth-1",
      errorMessage: "ACP error (-32000): Authentication required",
      tracker,
      connectivityProbe: probe,
      maxAutoHealRounds: 2,
      now: 10_000,
    });
    expect(offlineAuth.action).toBe("wait_network");
    expect(offlineAuth.userMessage).toContain("网络");

    // Online -> allows 2 short re-probe buffers to absorb post-reconnect OAuth/proxy jitter
    online = true;
    const buf1 = await evaluateRecoveryDecision({
      key: "tkt-auth-2",
      errorMessage: "ACP error (-32000): Authentication required",
      tracker,
      connectivityProbe: probe,
      maxAutoHealRounds: 0,
      now: 20_000,
    });
    expect(buf1.action).toBe("wait_network");
    expect(buf1.delayMs).toBe(5_000);

    const buf2 = await evaluateRecoveryDecision({
      key: "tkt-auth-2",
      errorMessage: "ACP error (-32000): Authentication required",
      tracker,
      connectivityProbe: probe,
      maxAutoHealRounds: 0,
      now: 25_000,
    });
    expect(buf2.action).toBe("wait_network");
    expect(buf2.delayMs).toBe(15_000);

    // 3rd failure while network IS online -> fatal_auth terminal error with clear instruction
    const fatal = await evaluateRecoveryDecision({
      key: "tkt-auth-2",
      errorMessage: "ACP error (-32000): Authentication required",
      tracker,
      connectivityProbe: probe,
      maxAutoHealRounds: 0,
      now: 40_000,
    });
    expect(fatal.action).toBe("fail_terminal");
    expect(fatal.category).toBe("fatal_auth");
    expect(fatal.userMessage).toContain("登录");
  });

  it("enforces maxAutoHealRounds for retryable execution failures before terminating", async () => {
    const tracker = new RecoveryTracker();
    const onlineProbe: ConnectivityProbe = {
      check: async () => ({ reachable: true }),
    };

    const r1 = await evaluateRecoveryDecision({
      key: "tkt-exec-1",
      errorMessage: "Worker crashed with exit code 1",
      tracker,
      connectivityProbe: onlineProbe,
      maxAutoHealRounds: 2,
      autoHealBackoffBaseMs: 1_000,
      now: 100,
    });
    expect(r1.action).toBe("retry_auto_heal");
    expect(r1.delayMs).toBe(1_000);

    const r2 = await evaluateRecoveryDecision({
      key: "tkt-exec-1",
      errorMessage: "Worker crashed with exit code 1",
      tracker,
      connectivityProbe: onlineProbe,
      maxAutoHealRounds: 2,
      autoHealBackoffBaseMs: 1_000,
      now: 200,
    });
    expect(r2.action).toBe("retry_auto_heal");
    expect(r2.delayMs).toBe(2_000);

    const r3 = await evaluateRecoveryDecision({
      key: "tkt-exec-1",
      errorMessage: "Worker crashed with exit code 1",
      tracker,
      connectivityProbe: onlineProbe,
      maxAutoHealRounds: 2,
      autoHealBackoffBaseMs: 1_000,
      now: 300,
    });
    expect(r3.action).toBe("fail_terminal");
    expect(r3.category).toBe("execution_failed");
  });
});
