export type SyntaxTokenType =
  | "plain"
  | "keyword"
  | "type"
  | "string"
  | "number"
  | "comment"
  | "variable"
  | "function"
  | "operator"
  | "tag"
  | "attr"
  | "punctuation";

export interface SyntaxToken {
  type: SyntaxTokenType;
  value: string;
}

const SCRIPT_LANGS = new Set([
  "bash",
  "sh",
  "shell",
  "zsh",
  "fish",
  "powershell",
  "ps1",
  "pwsh",
  "bat",
  "cmd",
  "makefile",
  "dockerfile",
]);

export function isShellScriptLanguage(lang: string): boolean {
  return SCRIPT_LANGS.has(lang.trim().toLowerCase());
}

const LANG_EXTENSIONS: Readonly<Record<string, string>> = {
  bash: "sh",
  sh: "sh",
  shell: "sh",
  zsh: "zsh",
  powershell: "ps1",
  ps1: "ps1",
  pwsh: "ps1",
  bat: "bat",
  cmd: "cmd",
  typescript: "ts",
  ts: "ts",
  tsx: "tsx",
  javascript: "js",
  js: "js",
  jsx: "jsx",
  mjs: "mjs",
  cjs: "cjs",
  python: "py",
  py: "py",
  csharp: "cs",
  cs: "cs",
  lua: "lua",
  gdscript: "gd",
  gd: "gd",
  hlsl: "hlsl",
  glsl: "glsl",
  wgsl: "wgsl",
  shader: "shader",
  cpp: "cpp",
  c: "c",
  rust: "rs",
  rs: "rs",
  go: "go",
  json: "json",
  jsonc: "jsonc",
  yaml: "yaml",
  yml: "yml",
  toml: "toml",
  xml: "xml",
  html: "html",
  css: "css",
  sql: "sql",
  diff: "diff",
  patch: "patch",
};

export function inferScriptDownloadExtension(lang: string): string {
  return LANG_EXTENSIONS[lang.trim().toLowerCase()] ?? "txt";
}

const SHELL_KEYWORDS = new Set([
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "for",
  "in",
  "do",
  "done",
  "while",
  "until",
  "case",
  "esac",
  "function",
  "return",
  "exit",
  "export",
  "local",
  "readonly",
  "declare",
  "unset",
  "set",
  "source",
  "alias",
  "echo",
  "printf",
  "cd",
  "npm",
  "npx",
  "node",
  "git",
  "docker",
  "curl",
  "true",
  "false",
]);

const CODE_KEYWORDS = new Set([
  "import",
  "export",
  "from",
  "default",
  "const",
  "let",
  "var",
  "function",
  "return",
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "break",
  "continue",
  "try",
  "catch",
  "finally",
  "throw",
  "async",
  "await",
  "class",
  "interface",
  "type",
  "enum",
  "struct",
  "namespace",
  "using",
  "public",
  "private",
  "protected",
  "internal",
  "static",
  "readonly",
  "override",
  "virtual",
  "sealed",
  "extends",
  "implements",
  "new",
  "this",
  "super",
  "self",
  "def",
  "fn",
  "pub",
  "mod",
  "use",
  "match",
  "impl",
  "trait",
  "where",
  "local",
  "end",
  "then",
  "elseif",
  "func",
  "package",
  "select",
  "from",
  "join",
  "create",
  "table",
  "insert",
  "update",
  "delete",
  "null",
  "nil",
  "none",
  "None",
  "true",
  "false",
  "True",
  "False",
  "undefined",
  "void",
  "typeof",
  "keyof",
  "as",
  "is",
  "in",
  "of",
  "and",
  "or",
  "not",
]);

const TYPE_WORDS = new Set([
  "string",
  "number",
  "boolean",
  "unknown",
  "never",
  "any",
  "object",
  "int",
  "float",
  "double",
  "bool",
  "char",
  "byte",
  "uint",
  "usize",
  "i32",
  "i64",
  "u32",
  "u64",
  "f32",
  "f64",
  "vec2",
  "vec3",
  "vec4",
  "Vector2",
  "Vector3",
  "Quaternion",
  "GameObject",
  "MonoBehaviour",
  "ScriptableObject",
  "Promise",
  "Array",
  "Record",
  "Map",
  "Set",
  "ReactNode",
  "Partial",
]);

function normalizeLang(lang: string): string {
  const lower = lang.trim().toLowerCase();
  if (lower === "py") return "python";
  if (lower === "cs") return "csharp";
  if (lower === "ts" || lower === "tsx") return "typescript";
  if (lower === "js" || lower === "jsx" || lower === "mjs" || lower === "cjs") return "javascript";
  if (lower === "yml") return "yaml";
  if (lower === "sh" || lower === "zsh" || lower === "shell") return "bash";
  if (lower === "ps1" || lower === "pwsh") return "powershell";
  if (lower === "gd") return "gdscript";
  return lower;
}

/** 轻量零依赖语法高亮分词器（面向 Shell/脚本/TS/C#/Python/Lua/Shader/JSON/YAML） */
export function tokenizeCodeLine(line: string, rawLang: string): SyntaxToken[] {
  const lang = normalizeLang(rawLang);
  if (!line) return [];
  if (lang === "text" || lang === "plain" || lang === "txt") {
    return [{ type: "plain", value: line }];
  }

  const tokens: SyntaxToken[] = [];
  let i = 0;
  const push = (type: SyntaxTokenType, value: string) => {
    if (!value) return;
    const last = tokens[tokens.length - 1];
    if (last && last.type === type) {
      last.value += value;
    } else {
      tokens.push({ type, value });
    }
  };

  const isShell = isShellScriptLanguage(lang);
  const hashComment =
    isShell ||
    lang === "python" ||
    lang === "yaml" ||
    lang === "toml" ||
    lang === "gdscript" ||
    lang === "powershell";
  const slashComment =
    lang === "typescript" ||
    lang === "javascript" ||
    lang === "csharp" ||
    lang === "cpp" ||
    lang === "c" ||
    lang === "rust" ||
    lang === "go" ||
    lang === "hlsl" ||
    lang === "glsl" ||
    lang === "wgsl" ||
    lang === "shader" ||
    lang === "jsonc" ||
    lang === "css";
  const dashComment = lang === "lua" || lang === "sql";

  while (i < line.length) {
    const ch = line[i]!;
    const rest = line.slice(i);

    // Comments
    if (hashComment && ch === "#") {
      // Shebang or comment
      push(i === 0 && rest.startsWith("#!") ? "keyword" : "comment", rest);
      break;
    }
    if (slashComment && (rest.startsWith("//") || rest.startsWith("/*"))) {
      if (rest.startsWith("//")) {
        push("comment", rest);
        break;
      }
      const endIdx = rest.indexOf("*/", 2);
      if (endIdx >= 0) {
        push("comment", rest.slice(0, endIdx + 2));
        i += endIdx + 2;
        continue;
      }
      push("comment", rest);
      break;
    }
    if (dashComment && rest.startsWith("--")) {
      push("comment", rest);
      break;
    }

    // Strings
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\" && j + 1 < line.length) {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      const strSlice = line.slice(i, j);
      // JSON property keys
      if (lang === "json" || lang === "jsonc") {
        const after = line.slice(j).trimStart();
        if (after.startsWith(":")) {
          push("attr", strSlice);
          i = j;
          continue;
        }
      }
      push("string", strSlice);
      i = j;
      continue;
    }

    // Variables ($VAR, ${VAR}, @Decorator)
    if (ch === "$" && /^(\$[A-Za-z_][A-Za-z0-9_]*|\$\{[^}]+\})/.test(rest)) {
      const m = /^(\$[A-Za-z_][A-Za-z0-9_]*|\$\{[^}]+\})/.exec(rest)!;
      push("variable", m[0]);
      i += m[0].length;
      continue;
    }
    if (ch === "@" && /^@[A-Za-z_][A-Za-z0-9_]*/.test(rest)) {
      const m = /^@[A-Za-z_][A-Za-z0-9_]*/.exec(rest)!;
      push("attr", m[0]);
      i += m[0].length;
      continue;
    }

    // CLI flags in shell scripts (--flag or -euo)
    if (isShell && ch === "-" && (i === 0 || /\s/.test(line[i - 1]!))) {
      const m = /^--?[A-Za-z0-9_-]+/.exec(rest);
      if (m) {
        push("attr", m[0]);
        i += m[0].length;
        continue;
      }
    }

    // YAML keys at start of line / after `- `
    if (lang === "yaml") {
      const yamlKey = /^([A-Za-z0-9_.-]+)(\s*:)/.exec(rest);
      if (yamlKey && (i === 0 || /^[\s-]*$/.test(line.slice(0, i)))) {
        push("attr", yamlKey[1]!);
        push("punctuation", yamlKey[2]!);
        i += yamlKey[0].length;
        continue;
      }
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]!))) {
      const m = /^(?:0x[0-9a-fA-F_]+|0b[01_]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(rest);
      if (m) {
        push("number", m[0]);
        i += m[0].length;
        continue;
      }
    }

    // Identifiers / keywords / types / functions
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)!;
      const word = m[0];
      const nextChar = line[i + word.length];
      if (isShell && SHELL_KEYWORDS.has(word)) {
        push("keyword", word);
      } else if (!isShell && CODE_KEYWORDS.has(word)) {
        push("keyword", word);
      } else if (TYPE_WORDS.has(word) || (/^[A-Z][A-Za-z0-9_]*$/.test(word) && nextChar !== "(")) {
        push("type", word);
      } else if (nextChar === "(") {
        push("function", word);
      } else {
        push("plain", word);
      }
      i += word.length;
      continue;
    }

    // Operators & punctuation
    if (/[=<>!+\-*/%&|^~?:]/.test(ch)) {
      const m = /^[=<>!+\-*/%&|^~?:]+/.exec(rest)!;
      push("operator", m[0]);
      i += m[0].length;
      continue;
    }
    if (/[(){}[\].,;]/.test(ch)) {
      push("punctuation", ch);
      i += 1;
      continue;
    }

    push("plain", ch);
    i += 1;
  }

  return tokens;
}
