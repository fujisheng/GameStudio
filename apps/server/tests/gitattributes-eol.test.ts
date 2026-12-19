import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, "../../..");

describe(".gitattributes line-ending rules for Windows Vitest compatibility (TDD)", () => {
  it("enforces LF line endings for .mjs and .sh scripts so Vite SSR shebang stripping never breaks on Windows", () => {
    const gitattributesPath = path.join(REPO_ROOT, ".gitattributes");
    expect(fs.existsSync(gitattributesPath)).toBe(true);

    const content = fs.readFileSync(gitattributesPath, "utf8");
    expect(content).toMatch(/^\*\.mjs\s+text\s+eol=lf\b/m);
    expect(content).toMatch(/^\*\.sh\s+text\s+eol=lf\b/m);
  });
});
