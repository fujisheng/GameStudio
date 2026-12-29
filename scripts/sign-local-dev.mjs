#!/usr/bin/env node
/**
 * GameStudio macOS 本机持久代码签名证书辅助工具（合规、非特权、零系统安全绕过）
 *
 * - `check`（默认，纯只读）：检查 `security find-identity -v -p codesigning` 与推荐配置。
 * - `setup`（默认仅打印步骤，显式 `--execute` 才生成并导入用户登录钥匙串）：
 *   生成自签「GameStudio Local Dev」代码签名证书，使本机重打包 `GameStudio.app` 具备稳定的
 *   Designated Requirement（certificate leaf），避免 ad-hoc `cdhash` 漂移导致 macOS 可移除宗卷重复弹窗。
 *   绝不调用 `tccutil`、`sudo` 或 `security add-trusted-cert` 强改系统信任设置。
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_LOCAL_CERT_NAME = "GameStudio Local Dev";

function defaultExec(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: opts.timeout ?? 15_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    status: res.status ?? (res.error ? 1 : 0),
    stdout: String(res.stdout || ""),
    stderr: String(res.stderr || (res.error ? res.error.message : "")),
  };
}

export function parseCodesignIdentitiesOutput(stdout) {
  const results = [];
  for (const rawLine of String(stdout || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = /^\d+\)\s+([0-9A-Fa-f]{40})\s+"([^"]+)"(.*)$/.exec(line);
    if (!match) continue;
    const trailing = (match[3] || "").trim();
    if (/CSSMERR_|REVOKED|EXPIRED|NOT_TRUSTED|INVALID/i.test(trailing)) continue;
    results.push({ sha1: match[1].toUpperCase(), name: match[2] });
  }
  return results;
}

export function checkLocalSigningStatus(opts = {}) {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const certName = String(opts.certName || DEFAULT_LOCAL_CERT_NAME).trim() || DEFAULT_LOCAL_CERT_NAME;
  const execFn = opts.execFn ?? defaultExec;
  const envIdentity = String(env.APPLE_SIGNING_IDENTITY || "").trim() || null;

  let identities = [];
  let queryError = null;
  if (platform === "darwin") {
    const res = execFn("security", ["find-identity", "-v", "-p", "codesigning"], { timeout: 5000 });
    if (res.status === 0) {
      identities = parseCodesignIdentitiesOutput(res.stdout);
    } else {
      queryError = (res.stderr || res.stdout || "security find-identity failed").trim();
    }
  }

  const localDevMatches = identities.filter((id) => id.name === certName);
  const appleDevMatches = identities.filter((id) =>
    /^(Developer ID Application|Apple Development|Apple Distribution):/i.test(id.name),
  );

  let effectiveMode = "adhoc";
  let effectiveIdentity = "-";
  let persistentTccReady = false;
  if (envIdentity) {
    effectiveMode = envIdentity === "-" ? "adhoc" : "env_identity";
    effectiveIdentity = envIdentity;
    persistentTccReady = envIdentity !== "-";
  } else if (localDevMatches.length > 0) {
    effectiveMode = "local_dev";
    effectiveIdentity = localDevMatches[0].sha1;
    persistentTccReady = true;
  }

  const recommendations = [];
  if (platform !== "darwin") {
    recommendations.push("当前平台非 macOS，持久代码签名证书检测仅适用于 macOS。");
  } else if (!persistentTccReady) {
    recommendations.push(
      `未发现可用于持久 TCC 授权的代码签名身份；当前打包将回退至 ad-hoc (-) 签名，每次重打包都会更换 cdhash。`,
    );
    recommendations.push(
      `运行 \`node scripts/sign-local-dev.mjs setup\` 查看创建「${certName}」本机代码签名证书的步骤，或确认后运行 \`node scripts/sign-local-dev.mjs setup --execute\`（仅导入当前用户登录钥匙串，不修改系统信任策略）。`,
    );
    recommendations.push(
      "正式对外发布仍需 Apple Developer ID Application 证书并设置 APPLE_SIGNING_IDENTITY + 公证。",
    );
  } else if (effectiveMode === "local_dev") {
    recommendations.push(
      `已检测到本机持久证书「${certName}」（SHA-1: ${effectiveIdentity}），package-mac.mjs 将自动优先使用它执行由内而外签名。`,
    );
  } else if (effectiveMode === "env_identity") {
    recommendations.push(
      `已通过 APPLE_SIGNING_IDENTITY 指定签名身份：${effectiveIdentity}。`,
    );
  }
  if (queryError) {
    recommendations.push(`Keychain 查询异常：${queryError}`);
  }

  return {
    platform,
    certName,
    envIdentity,
    identities,
    localDevMatches,
    appleDevMatches,
    effectiveIdentity,
    effectiveMode,
    persistentTccReady,
    queryError,
    recommendations,
  };
}

export function buildLocalCertOpensslConfig(certName = DEFAULT_LOCAL_CERT_NAME) {
  const safeCn = String(certName || DEFAULT_LOCAL_CERT_NAME)
    .replace(/[\r\n]/g, " ")
    .trim();
  return [
    "[ req ]",
    "default_bits = 2048",
    "prompt = no",
    "default_md = sha256",
    "distinguished_name = dn",
    "x509_extensions = v3_codesign",
    "",
    "[ dn ]",
    `CN = ${safeCn}`,
    "O = GameStudio Local Development",
    "",
    "[ v3_codesign ]",
    "basicConstraints = critical, CA:false",
    "keyUsage = critical, digitalSignature",
    "extendedKeyUsage = critical, codeSigning",
    "subjectKeyIdentifier = hash",
    "authorityKeyIdentifier = keyid:always",
    "",
  ].join("\n");
}

export function buildSetupPlan(opts = {}) {
  const certName = String(opts.certName || DEFAULT_LOCAL_CERT_NAME).trim() || DEFAULT_LOCAL_CERT_NAME;
  const homeDir = opts.homeDir || os.homedir();
  const keychainPath =
    opts.keychainPath || path.posix.join(homeDir, "Library", "Keychains", "login.keychain-db");
  const validityDays = Number.isInteger(opts.validityDays) && opts.validityDays > 0 ? opts.validityDays : 3650;

  return {
    certName,
    keychainPath,
    validityDays,
    guiSteps: [
      "1. 打开「钥匙串访问」(Keychain Access) → 菜单栏「钥匙串访问 → 证书助理 → 创建证书...」。",
      `2. 名称填写：${certName}；身份类型：自签名根证书；证书类型：代码签名 (Code Signing)。`,
      "3. 创建完成后，确保证书位于「登录」(login) 钥匙串，且无需修改系统根信任。",
      "4. 运行 `node scripts/sign-local-dev.mjs check` 确认出现在有效签名身份列表中。",
    ],
    commands: [
      `openssl req -x509 -newkey rsa:2048 -nodes -days ${validityDays} -config <temp>/openssl.cnf -keyout <temp>/local-dev.key -out <temp>/local-dev.crt`,
      "openssl pkcs12 -export -inkey <temp>/local-dev.key -in <temp>/local-dev.crt -out <temp>/local-dev.p12 -passout env:GS_CERT_PASS",
      `security import <temp>/local-dev.p12 -k "${keychainPath}" -P "$GS_CERT_PASS" -T /usr/bin/codesign`,
      "node scripts/sign-local-dev.mjs check",
    ],
    safetyNotes: [
      "本工具仅操作当前用户的登录钥匙串，不会调用 sudo、tccutil 或 security add-trusted-cert 强改系统信任设置。",
      "导入后若 `security find-identity -v -p codesigning` 暂未列出该证书，请在「钥匙串访问」中手动打开该证书的「信任 → 代码签名」并由本人确认设为「始终信任」。",
      "临时私钥与 .p12 文件仅存在于 0o700 临时目录并在导入完成后立即销毁。",
    ],
  };
}

export function runSetup(opts = {}) {
  const platform = opts.platform ?? process.platform;
  const execute = Boolean(opts.execute);
  const force = Boolean(opts.force);
  const certName = String(opts.certName || DEFAULT_LOCAL_CERT_NAME).trim() || DEFAULT_LOCAL_CERT_NAME;
  const homeDir = opts.homeDir || os.homedir();
  const keychainPath =
    opts.keychainPath || path.posix.join(homeDir, "Library", "Keychains", "login.keychain-db");
  const validityDays = Number.isInteger(opts.validityDays) && opts.validityDays > 0 ? opts.validityDays : 3650;
  const execFn = opts.execFn ?? defaultExec;
  const plan = buildSetupPlan({ certName, homeDir, keychainPath, validityDays });

  if (!execute) {
    return {
      ok: true,
      executed: false,
      skippedReason: "dry_run_requires_execute_flag",
      plan,
    };
  }

  if (platform !== "darwin") {
    throw new Error(`sign-local-dev.mjs setup --execute 仅支持 macOS（当前：${platform}）`);
  }

  const beforeStatus = checkLocalSigningStatus({
    platform,
    certName,
    env: opts.env ?? process.env,
    execFn,
  });
  if (beforeStatus.localDevMatches.length > 0 && !force) {
    return {
      ok: true,
      executed: false,
      skippedReason: "already_exists",
      status: beforeStatus,
      plan,
    };
  }

  const tmpBase = opts.tmpBase || process.env.TMPDIR?.trim() || os.tmpdir();
  fs.mkdirSync(tmpBase, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(tmpBase, "gs-local-cert-"));
  try {
    fs.chmodSync(tempDir, 0o700);
  } catch {
    // ignore fs chmod restriction
  }

  const cnfPath = path.join(tempDir, "openssl.cnf");
  const keyPath = path.join(tempDir, "local-dev.key");
  const crtPath = path.join(tempDir, "local-dev.crt");
  const p12Path = path.join(tempDir, "local-dev.p12");
  const passphrase = crypto.randomBytes(24).toString("base64url");

  try {
    fs.writeFileSync(cnfPath, buildLocalCertOpensslConfig(certName), {
      encoding: "utf8",
      mode: 0o600,
    });

    const reqRes = execFn(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        String(validityDays),
        "-config",
        cnfPath,
        "-keyout",
        keyPath,
        "-out",
        crtPath,
      ],
      { timeout: 30_000 },
    );
    if (reqRes.status !== 0) {
      throw new Error(`openssl req 失败：${reqRes.stderr || reqRes.stdout}`);
    }

    const p12Res = execFn(
      "openssl",
      [
        "pkcs12",
        "-export",
        "-inkey",
        keyPath,
        "-in",
        crtPath,
        "-out",
        p12Path,
        "-passout",
        `pass:${passphrase}`,
      ],
      { timeout: 30_000 },
    );
    if (p12Res.status !== 0) {
      throw new Error(`openssl pkcs12 失败：${p12Res.stderr || p12Res.stdout}`);
    }

    const importRes = execFn(
      "security",
      ["import", p12Path, "-k", keychainPath, "-P", passphrase, "-T", "/usr/bin/codesign"],
      { timeout: 30_000 },
    );
    if (importRes.status !== 0) {
      throw new Error(`security import 失败：${importRes.stderr || importRes.stdout}`);
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const afterStatus = checkLocalSigningStatus({
    platform,
    certName,
    env: opts.env ?? process.env,
    execFn,
  });

  return {
    ok: true,
    executed: true,
    certName,
    keychainPath,
    status: afterStatus,
    plan,
    nextStep: afterStatus.localDevMatches.length > 0
      ? "证书已就绪，可直接运行 macOS 打包脚本。"
      : "证书已导入登录钥匙串；如未显示在有效列表，请在「钥匙串访问」手动确认该证书的「代码签名」信任设置，再运行 `node scripts/sign-local-dev.mjs check`。",
  };
}

function parseCliArgs(argv) {
  const opts = {
    command: "check",
    certName: DEFAULT_LOCAL_CERT_NAME,
    execute: false,
    force: false,
    keychainPath: "",
    json: false,
    help: false,
  };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help" || arg === "help") {
      opts.help = true;
    } else if (arg === "--execute") {
      opts.execute = true;
    } else if (arg === "--force") {
      opts.force = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--name" && argv[i + 1]) {
      opts.certName = argv[++i];
    } else if (arg === "--keychain" && argv[i + 1]) {
      opts.keychainPath = argv[++i];
    } else {
      rest.push(arg);
    }
  }
  if (rest[0]) {
    opts.command = rest[0].trim().toLowerCase();
  }
  return opts;
}

function formatCheckText(status) {
  const lines = [
    `[sign-local-dev] 平台: ${status.platform}`,
    `[sign-local-dev] 目标本地证书: ${status.certName}`,
    `[sign-local-dev] APPLE_SIGNING_IDENTITY: ${status.envIdentity || "(未设置)"}`,
    `[sign-local-dev] 有效签名身份数量: ${status.identities.length}`,
  ];
  for (const id of status.identities) {
    lines.push(`  - ${id.sha1}  "${id.name}"`);
  }
  lines.push(
    `[sign-local-dev] 当前生效模式: ${status.effectiveMode} (${status.effectiveIdentity})`,
  );
  lines.push(
    `[sign-local-dev] 持久 TCC 授权就绪: ${status.persistentTccReady ? "YES" : "NO"}`,
  );
  for (const rec of status.recommendations) {
    lines.push(`[sign-local-dev] 建议: ${rec}`);
  }
  return lines.join("\n");
}

function formatSetupText(res) {
  const lines = [];
  if (res.executed) {
    lines.push(`[sign-local-dev] 已导入本机证书「${res.certName}」至 ${res.keychainPath}`);
    if (res.nextStep) lines.push(`[sign-local-dev] 下一步: ${res.nextStep}`);
  } else if (res.skippedReason === "already_exists") {
    lines.push(`[sign-local-dev] 已存在有效证书「${res.plan.certName}」，跳过重复创建（传 --force 可强制新建）。`);
  } else {
    lines.push(`[sign-local-dev] dry-run 模式：未对本机 Keychain 做任何修改。`);
    lines.push("方式 A（GUI 钥匙串访问，推荐）：");
    for (const step of res.plan.guiSteps) lines.push(`  ${step}`);
    lines.push("方式 B（命令行非特权导入，或加 --execute 由本脚本执行）：");
    for (const cmd of res.plan.commands) lines.push(`  ${cmd}`);
  }
  lines.push("安全说明：");
  for (const note of res.plan.safetyNotes) lines.push(`  - ${note}`);
  return lines.join("\n");
}

function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        "Usage: node scripts/sign-local-dev.mjs [check|setup] [--name <cn>] [--execute] [--force] [--keychain <path>] [--json]",
        "  check   纯只读检查本机可用代码签名证书与推荐配置（默认）",
        "  setup   输出非特权本机自签证书创建步骤；仅显式传 --execute 时写入用户登录钥匙串",
      ].join("\n"),
    );
    return;
  }

  if (opts.command === "check") {
    const status = checkLocalSigningStatus({ certName: opts.certName });
    console.log(opts.json ? JSON.stringify(status, null, 2) : formatCheckText(status));
    return;
  }

  if (opts.command === "setup") {
    const res = runSetup({
      certName: opts.certName,
      execute: opts.execute,
      force: opts.force,
      keychainPath: opts.keychainPath || undefined,
    });
    console.log(opts.json ? JSON.stringify(res, null, 2) : formatSetupText(res));
    return;
  }

  throw new Error(`未知子命令: ${opts.command}（支持 check / setup）`);
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  try {
    runCli();
  } catch (err) {
    console.error("[sign-local-dev] 失败:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
