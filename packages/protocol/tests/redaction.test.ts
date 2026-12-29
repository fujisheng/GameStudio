import { describe, expect, it } from "vitest";
import { redactSensitiveText, redactSensitiveUnknown } from "../src/redaction.js";

describe("redactSensitiveText", () => {
  it("handles null, undefined, and empty string safely", () => {
    expect(redactSensitiveText(null)).toBe("");
    expect(redactSensitiveText(undefined)).toBe("");
    expect(redactSensitiveText("")).toBe("");
  });

  it("masks PEM private key blocks", () => {
    const pem = [
      "before",
      "-----BEGIN RSA PRIVATE KEY-----",
      "MIIEpAIBAAKCAQEA0Z3VS5JJcds3xfn/ygWyF8PbnGy0AHB7MhgHcHcPzQg=",
      "-----END RSA PRIVATE KEY-----",
      "after",
    ].join("\n");
    const redacted = redactSensitiveText(pem);
    expect(redacted).toContain("[REDACTED_PRIVATE_KEY]");
    expect(redacted).not.toContain("MIIEpAIBAAKCAQEA");
    expect(redacted).toContain("before");
    expect(redacted).toContain("after");
  });

  it("masks Bearer tokens and prefixed API/provider tokens", () => {
    const input = [
      "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc123",
      "openai=sk-proj-1234567890abcdef123456",
      "anthropic=sk-ant-api03-abcdef1234567890",
      "generic=sk-1234567890abcdef",
      "google=AIzaSyDummyKey1234567890abcdef",
      "ghp=ghp_1234567890abcdefghij123456",
      "gho=gho_1234567890abcdefghij123456",
      "pat=github_pat_1234567890abcdefghij1234",
      "slackBot=xoxb-1234567890-abcdef1234",
      "slackUser=xoxp-1234567890-abcdef1234",
    ].join("\n");

    const out = redactSensitiveText(input);
    expect(out).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
    expect(out).not.toContain("sk-proj-1234567890abcdef123456");
    expect(out).not.toContain("sk-ant-api03-abcdef1234567890");
    expect(out).not.toContain("sk-1234567890abcdef");
    expect(out).not.toContain("AIzaSyDummyKey1234567890abcdef");
    expect(out).not.toContain("ghp_1234567890abcdefghij123456");
    expect(out).not.toContain("gho_1234567890abcdefghij123456");
    expect(out).not.toContain("github_pat_1234567890abcdefghij1234");
    expect(out).not.toContain("xoxb-1234567890-abcdef1234");
    expect(out).not.toContain("xoxp-1234567890-abcdef1234");
    expect(out).toContain("[REDACTED");
  });

  it("masks URL basic auth credentials", () => {
    const out = redactSensitiveText(
      "clone failed: https://alice:superSecretPass@git.example.com/repo.git",
    );
    expect(out).not.toContain("superSecretPass");
    expect(out).toContain("https://alice:[REDACTED]@git.example.com/repo.git");
  });

  it("masks key-value pairs, headers, and JSON auth fields", () => {
    const kv = [
      "api_key=my_secret_value_123",
      "apiKey: anotherSecret456",
      "authorization: Basic dXNlcjpwYXNz",
      "access_token=tok_access_987654",
      "refresh_token=tok_refresh_112233",
      "secret=top_secret_xyz",
      "password=hunter2password",
      "cookie: session=abc123; theme=dark",
      "x-api-key: header-secret-value-999",
    ].join("\n");
    const outKv = redactSensitiveText(kv);
    for (const leaked of [
      "my_secret_value_123",
      "anotherSecret456",
      "dXNlcjpwYXNz",
      "tok_access_987654",
      "tok_refresh_112233",
      "top_secret_xyz",
      "hunter2password",
      "session=abc123",
      "header-secret-value-999",
    ]) {
      expect(outKv).not.toContain(leaked);
    }

    const json = JSON.stringify({
      apiKey: "secret-json-key-123",
      authorization: "Bearer abc1234567890",
      cookie: "sid=xyz987",
      safeField: "ok",
    });
    const outJson = redactSensitiveText(json);
    expect(outJson).not.toContain("secret-json-key-123");
    expect(outJson).not.toContain("abc1234567890");
    expect(outJson).not.toContain("sid=xyz987");
    expect(outJson).toContain('"safeField":"ok"');
  });

  it("preserves diagnostic messages without actual secrets and is idempotent", () => {
    const authErr = "ACP error (-32000): provider authentication required";
    expect(redactSensitiveText(authErr)).toBe(authErr);

    const codeOnly = "Error code: invalid_api_key (please check provider settings)";
    expect(redactSensitiveText(codeOnly)).toBe(codeOnly);

    const mixed = "Failed with Bearer sk-ant-secret1234567890 and api_key=fooBarBaz123";
    const once = redactSensitiveText(mixed);
    const twice = redactSensitiveText(once);
    expect(twice).toBe(once);
    expect(once).not.toContain("sk-ant-secret1234567890");
    expect(once).not.toContain("fooBarBaz123");
  });
});

describe("redactSensitiveUnknown", () => {
  it("redacts nested objects, arrays, Error instances, and sensitive keys", () => {
    const err = new Error("upstream failed with sk-ant-secret1234567890");
    const payload = {
      apiKey: "plain-key-should-hide",
      authorization: "Basic Zm9vOmJhcg==",
      password: "pw",
      token: "tok",
      cookie: "sid=1",
      secret: "shh",
      "x-api-key": "hdr",
      nested: [{ detail: "Bearer secretToken1234567890" }, { ok: true, count: 3 }],
      error: err,
    };

    const result = redactSensitiveUnknown(payload) as Record<string, unknown>;
    expect(result.apiKey).toBe("[REDACTED]");
    expect(result.authorization).toBe("[REDACTED]");
    expect(result.password).toBe("[REDACTED]");
    expect(result.token).toBe("[REDACTED]");
    expect(result.cookie).toBe("[REDACTED]");
    expect(result.secret).toBe("[REDACTED]");
    expect(result["x-api-key"]).toBe("[REDACTED]");
    expect((result.nested as Array<Record<string, unknown>>)[0]?.detail).not.toContain(
      "secretToken1234567890",
    );
    expect((result.nested as Array<Record<string, unknown>>)[1]).toEqual({
      ok: true,
      count: 3,
    });
    const outErr = result.error as Record<string, unknown>;
    expect(String(outErr.message)).not.toContain("sk-ant-secret1234567890");
  });

  it("handles circular object references and maxDepth without throwing", () => {
    const circ: Record<string, unknown> = { ok: "value" };
    circ.self = circ;
    const out = redactSensitiveUnknown(circ) as Record<string, unknown>;
    expect(out.ok).toBe("value");
    expect(out.self).toBe("[CIRCULAR]");

    const deep = { a: { b: { c: { d: "x" } } } };
    const truncated = redactSensitiveUnknown(deep, 2) as Record<string, unknown>;
    expect(((truncated.a as Record<string, unknown>).b as unknown)).toBe("[TRUNCATED]");
  });
});
