import { describe, expect, it } from "vitest";
import {
  ALLOWED_NATIVE_APP_ORIGINS,
  resolveAllowedCorsOrigin,
} from "../src/http/middleware.js";

describe("Electron privileged origin CORS allowlist", () => {
  it("allows gamestudio://localhost alongside tauri://localhost and capacitor://localhost", () => {
    expect(ALLOWED_NATIVE_APP_ORIGINS.has("gamestudio://localhost")).toBe(true);
    expect(ALLOWED_NATIVE_APP_ORIGINS.has("tauri://localhost")).toBe(true);
    expect(ALLOWED_NATIVE_APP_ORIGINS.has("capacitor://localhost")).toBe(true);
    expect(resolveAllowedCorsOrigin("gamestudio://localhost")).toBe(
      "gamestudio://localhost",
    );
    expect(resolveAllowedCorsOrigin("https://evil.example.com")).toBeNull();
  });
});
