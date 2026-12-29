#!/usr/bin/env node
/**
 * Pure-Node Minisign Ed25519 signer compatible with Tauri / rsign secret keys
 * (`TAURI_SIGNING_PRIVATE_KEY` + optional `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`)
 * and `apps/desktop-electron/src/updater.ts` `verifyMinisignSignature`.
 *
 * Security invariant: NEVER print or log private key text, password, or seeds.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function decodeTextOrBase64(input, label) {
  const trimmed = String(input || "").trim();
  if (!trimmed) {
    throw new Error(`Empty ${label}`);
  }
  if (trimmed.startsWith("untrusted comment:")) {
    return trimmed;
  }
  const decoded = Buffer.from(trimmed, "base64").toString("utf8").trim();
  if (!decoded.startsWith("untrusted comment:")) {
    throw new Error(`Invalid ${label}: missing 'untrusted comment:' header`);
  }
  return decoded;
}

/**
 * Matches libsodium / rsign / minisign `scryptsalsa208sha256_pickparams(opslimit, memlimit)`
 * so both unencrypted-empty-password and password-protected Tauri keys decrypt identically.
 */
function pickScryptParams(opslimitBig, memlimitBig) {
  let opslimit = opslimitBig;
  let memlimit = memlimitBig;
  if (opslimit < 32768n) opslimit = 32768n;
  const r = 8n;
  let n = 1n;
  let p = 1n;
  if (opslimit < memlimit / 32n) {
    p = 1n;
    const maxN = opslimit / (r * 4n);
    for (n = 1n; n < 63n && (1n << n) <= maxN / 2n; n += 1n) {
      // advance
    }
  } else {
    const maxN = memlimit / (r * 128n);
    for (n = 1n; n < 63n && (1n << n) <= maxN / 2n; n += 1n) {
      // advance
    }
    const maxrp = (opslimit / 4n) / (1n << n);
    p = maxrp / r;
    if (p < 1n) p = 1n;
    if (p > 0x3fffffffn) p = 0x3fffffffn;
  }
  const N = Number(1n << n);
  return { N, r: Number(r), p: Number(p) };
}

// Pure-JS RFC 7693 BLAKE2b-256 (32-byte digest with parameter block outlen=32).
// Node's OpenSSL does not expose `outputLength: 32` for `blake2b512`, and truncating
// a 64-byte digest yields the wrong result because outlen enters the IV.
const BLAKE2B_IV = [
  0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn,
  0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n, 0x9b05688c2b3e6c1fn,
  0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
];
const BLAKE2B_SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
];
const MASK64 = 0xffffffffffffffffn;

function rotr64(x, n) {
  return ((x >> n) | (x << (64n - n))) & MASK64;
}

function blake2bCompress(h, block, tLo, isLast) {
  const m = new Array(16);
  for (let i = 0; i < 16; i += 1) {
    m[i] = block.readBigUInt64LE(i * 8);
  }
  const v = new Array(16);
  for (let i = 0; i < 8; i += 1) {
    v[i] = h[i];
    v[i + 8] = BLAKE2B_IV[i];
  }
  v[12] ^= tLo & MASK64;
  v[13] ^= (tLo >> 64n) & MASK64;
  if (isLast) {
    v[14] ^= MASK64;
  }
  const g = (a, b, c, d, x, y) => {
    v[a] = (v[a] + v[b] + x) & MASK64;
    v[d] = rotr64(v[d] ^ v[a], 32n);
    v[c] = (v[c] + v[d]) & MASK64;
    v[b] = rotr64(v[b] ^ v[c], 24n);
    v[a] = (v[a] + v[b] + y) & MASK64;
    v[d] = rotr64(v[d] ^ v[a], 16n);
    v[c] = (v[c] + v[d]) & MASK64;
    v[b] = rotr64(v[b] ^ v[c], 63n);
  };
  for (let round = 0; round < 12; round += 1) {
    const s = BLAKE2B_SIGMA[round];
    g(0, 4, 8, 12, m[s[0]], m[s[1]]);
    g(1, 5, 9, 13, m[s[2]], m[s[3]]);
    g(2, 6, 10, 14, m[s[4]], m[s[5]]);
    g(3, 7, 11, 15, m[s[6]], m[s[7]]);
    g(0, 5, 10, 15, m[s[8]], m[s[9]]);
    g(1, 6, 11, 12, m[s[10]], m[s[11]]);
    g(2, 7, 8, 13, m[s[12]], m[s[13]]);
    g(3, 4, 9, 14, m[s[14]], m[s[15]]);
  }
  for (let i = 0; i < 8; i += 1) {
    h[i] = (h[i] ^ v[i] ^ v[i + 8]) & MASK64;
  }
}

function hashBytesBlake2b256Exact(buf) {
  const outLen = 32;
  const h = BLAKE2B_IV.slice();
  h[0] ^= 0x01010000n ^ BigInt(outLen);
  const block = Buffer.alloc(128);
  let offset = 0;
  while (buf.length - offset > 128) {
    buf.copy(block, 0, offset, offset + 128);
    offset += 128;
    blake2bCompress(h, block, BigInt(offset), false);
  }
  block.fill(0);
  const rem = buf.length - offset;
  if (rem > 0) {
    buf.copy(block, 0, offset, buf.length);
  }
  blake2bCompress(h, block, BigInt(buf.length), true);
  const out = Buffer.alloc(outLen);
  for (let i = 0; i < 4; i += 1) {
    out.writeBigUInt64LE(h[i], i * 8);
  }
  return out;
}

function hashFileBlake2b512(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("blake2b512");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest()));
  });
}

export function generateMinisignKeypair(opts = {}) {
  const password = String(opts.password ?? "");
  const useScrypt = opts.encrypted !== undefined ? Boolean(opts.encrypted) : password.length > 0;
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" });
  const spki = publicKey.export({ format: "der", type: "spki" });
  const seed32 = pkcs8.subarray(pkcs8.length - 32);
  const pub32 = spki.subarray(spki.length - 32);
  const secretKey64 = Buffer.concat([seed32, pub32]);
  const keyId = crypto.randomBytes(8);
  const sigAlg = Buffer.from("Ed", "ascii");
  const checksum = hashBytesBlake2b256Exact(Buffer.concat([sigAlg, keyId, secretKey64]));
  const plain = Buffer.concat([keyId, secretKey64, checksum]);

  let kdfAlg;
  let kdfSalt;
  let opslimit;
  let memlimit;
  let keynumSkCksum;
  if (useScrypt) {
    kdfAlg = Buffer.from("Sc", "ascii");
    kdfSalt = crypto.randomBytes(32);
    opslimit = 65536n;
    memlimit = 33554432n;
    const { N, r, p } = pickScryptParams(opslimit, memlimit);
    const maxmem = Math.max(Number(memlimit) * 2, 128 * 1024 * 1024);
    const derived = crypto.scryptSync(Buffer.from(password, "utf8"), kdfSalt, 104, {
      N,
      r,
      p,
      maxmem,
    });
    keynumSkCksum = Buffer.alloc(104);
    for (let i = 0; i < 104; i += 1) {
      keynumSkCksum[i] = plain[i] ^ derived[i];
    }
  } else {
    kdfAlg = Buffer.from([0, 0]);
    kdfSalt = Buffer.alloc(32);
    opslimit = 0n;
    memlimit = 0n;
    keynumSkCksum = plain;
  }

  const raw = Buffer.alloc(158);
  sigAlg.copy(raw, 0);
  kdfAlg.copy(raw, 2);
  Buffer.from("B2", "ascii").copy(raw, 4);
  kdfSalt.copy(raw, 6);
  raw.writeBigUInt64LE(opslimit, 38);
  raw.writeBigUInt64LE(memlimit, 46);
  keynumSkCksum.copy(raw, 54);

  const secretKeyText = `untrusted comment: minisign ${useScrypt ? "encrypted " : ""}secret key\n${raw.toString("base64")}\n`;
  const pubBin = Buffer.concat([sigAlg, keyId, pub32]);
  const keyIdHex = keyId.toString("hex").toUpperCase();
  const publicKeyText = `untrusted comment: minisign public key: ${keyIdHex}\n${pubBin.toString("base64")}\n`;
  const publicKeyBase64 = Buffer.from(publicKeyText, "utf8").toString("base64");

  return {
    secretKeyText,
    publicKeyText,
    publicKeyBase64,
    keyIdHex,
  };
}

export function parseMinisignPrivateKey(keyInput, password = "") {
  const text = decodeTextOrBase64(keyInput, "minisign private key");
  const lines = text.split(/\r?\n/);
  if (lines.length < 2) {
    throw new Error("Minisign private key must have 2 lines");
  }
  const raw = Buffer.from(lines[1].trim(), "base64");
  if (raw.length !== 158) {
    throw new Error(`Unexpected Minisign private key length: ${raw.length} (expected 158)`);
  }

  const sigAlg = raw.subarray(0, 2);
  const kdfAlg = raw.subarray(2, 4).toString("ascii");
  const cksumAlg = raw.subarray(4, 6).toString("ascii");
  if (sigAlg.toString("ascii") !== "Ed") {
    throw new Error(`Unsupported Minisign secret key signature algorithm: ${sigAlg.toString("ascii")}`);
  }
  if (cksumAlg !== "B2") {
    throw new Error(`Unsupported Minisign checksum algorithm: ${cksumAlg}`);
  }

  const kdfSalt = raw.subarray(6, 38);
  const opslimit = raw.readBigUInt64LE(38);
  const memlimit = raw.readBigUInt64LE(46);
  const keynumSkCksum = Buffer.from(raw.subarray(54, 158));

  let plain;
  if (kdfAlg === "Sc") {
    const { N, r, p } = pickScryptParams(opslimit, memlimit);
    const maxmem = Math.max(Number(memlimit) * 2, 128 * 1024 * 1024);
    const derived = crypto.scryptSync(Buffer.from(String(password ?? ""), "utf8"), kdfSalt, 104, {
      N,
      r,
      p,
      maxmem,
    });
    plain = Buffer.alloc(104);
    for (let i = 0; i < 104; i += 1) {
      plain[i] = keynumSkCksum[i] ^ derived[i];
    }
  } else if (kdfAlg === "\0\0") {
    plain = keynumSkCksum;
  } else {
    throw new Error(`Unsupported Minisign KDF algorithm: ${JSON.stringify(kdfAlg)}`);
  }

  const keyId = Buffer.from(plain.subarray(0, 8));
  const secretKey64 = Buffer.from(plain.subarray(8, 72));
  const expectedChecksum = Buffer.from(plain.subarray(72, 104));

  const checksumInput = Buffer.concat([sigAlg, keyId, secretKey64]);
  // rsign / minisign uses BLAKE2b-256 (32-byte digest length, NOT truncated 64-byte BLAKE2b-512)
  const actualChecksum = hashBytesBlake2b256Exact(checksumInput);
  if (!actualChecksum.equals(expectedChecksum)) {
    throw new Error(
      "Minisign private key decryption failed (wrong password or corrupted key material)",
    );
  }

  const seed32 = secretKey64.subarray(0, 32);
  const pub32FromSecret = secretKey64.subarray(32, 64);
  const privateKey = crypto.createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed32]),
    format: "der",
    type: "pkcs8",
  });
  const derivedPubSpki = crypto.createPublicKey(privateKey).export({
    format: "der",
    type: "spki",
  });
  const derivedPub32 = derivedPubSpki.subarray(derivedPubSpki.length - 32);
  if (!derivedPub32.equals(pub32FromSecret)) {
    throw new Error("Minisign private key public-key verification failed");
  }

  const pubBin = Buffer.concat([Buffer.from("Ed", "ascii"), keyId, derivedPub32]);
  const keyIdHex = keyId.toString("hex").toUpperCase();
  const publicKeyText = `untrusted comment: minisign public key: ${keyIdHex}\n${pubBin.toString("base64")}\n`;
  const publicKeyBase64 = Buffer.from(publicKeyText, "utf8").toString("base64");
  const publicKeyObject = crypto.createPublicKey({
    key: Buffer.concat([SPKI_ED25519_PREFIX, derivedPub32]),
    format: "der",
    type: "spki",
  });

  return {
    keyId,
    keyIdHex: keyId.toString("hex"),
    privateKey,
    publicKeyObject,
    publicKeyBase64,
    publicKeyText,
  };
}

export async function signFileWithMinisign(filePath, opts = {}) {
  const absFile = path.resolve(filePath);
  if (!fs.existsSync(absFile)) {
    throw new Error(`File to sign does not exist: ${absFile}`);
  }
  const keyInput = opts.keyFile
    ? fs.readFileSync(path.resolve(opts.keyFile), "utf8")
    : opts.privateKey || process.env.TAURI_SIGNING_PRIVATE_KEY || "";
  if (!String(keyInput).trim()) {
    throw new Error("Missing Minisign private key (--key-file or TAURI_SIGNING_PRIVATE_KEY)");
  }
  const password =
    opts.password !== undefined
      ? opts.password
      : (process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "");

  const parsed = parseMinisignPrivateKey(keyInput, password);
  const prehash = opts.prehashed !== false;
  const algo = prehash ? "ED" : "Ed";
  const fileName = path.basename(absFile);
  const timestamp = Math.floor(Date.now() / 1000);
  const trustedComment =
    opts.trustedComment || `timestamp:${timestamp}\tfile:${fileName}`;

  const msg = prehash ? await hashFileBlake2b512(absFile) : fs.readFileSync(absFile);
  const sig64 = crypto.sign(null, msg, parsed.privateKey);
  const sigBin = Buffer.concat([Buffer.from(algo, "ascii"), parsed.keyId, sig64]);
  const globalSig64 = crypto.sign(
    null,
    Buffer.concat([sig64, Buffer.from(trustedComment, "utf8")]),
    parsed.privateKey,
  );

  const rawSigText = [
    "untrusted comment: signature from gamestudio-electron minisign",
    sigBin.toString("base64"),
    `trusted comment: ${trustedComment}`,
    globalSig64.toString("base64"),
    "",
  ].join("\n");

  // Match Tauri `signer sign` base64-wrapped .sig format (accepted by both Electron & Tauri updaters)
  const signature = Buffer.from(rawSigText, "utf8").toString("base64");

  if (opts.verifyPubkey) {
    const pubText = decodeTextOrBase64(opts.verifyPubkey, "minisign public key");
    const pubLines = pubText.split(/\r?\n/);
    const pubRaw = Buffer.from(pubLines[1].trim(), "base64");
    const pubKeyId = pubRaw.subarray(2, 10);
    if (!pubKeyId.equals(parsed.keyId)) {
      throw new Error(
        `Signing key ID (${parsed.keyIdHex}) does not match expected public key ID (${pubKeyId.toString("hex")})`,
      );
    }
  }

  // Self-verify primary & global signature before returning
  if (!crypto.verify(null, msg, parsed.publicKeyObject, sig64)) {
    throw new Error("Self-verification failed for primary Ed25519 signature");
  }
  if (
    !crypto.verify(
      null,
      Buffer.concat([sig64, Buffer.from(trustedComment, "utf8")]),
      parsed.publicKeyObject,
      globalSig64,
    )
  ) {
    throw new Error("Self-verification failed for global trusted-comment signature");
  }

  const outPath = opts.outPath ? path.resolve(opts.outPath) : `${absFile}.sig`;
  if (opts.writeFile !== false) {
    fs.writeFileSync(outPath, `${signature}\n`, "utf8");
  }

  return {
    sigPath: outPath,
    signature,
    keyIdHex: parsed.keyIdHex,
    publicKeyBase64: parsed.publicKeyBase64,
    algo,
  };
}

function parseCliArgs(argv) {
  const opts = {
    file: "",
    keyFile: "",
    outPath: "",
    verifyPubkey: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--key-file" && argv[i + 1]) {
      opts.keyFile = argv[++i];
    } else if ((arg === "--out" || arg === "-o") && argv[i + 1]) {
      opts.outPath = argv[++i];
    } else if (arg === "--verify-pubkey" && argv[i + 1]) {
      opts.verifyPubkey = argv[++i];
    } else if (!arg.startsWith("-") && !opts.file) {
      opts.file = arg;
    }
  }
  return opts;
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.file) {
    console.error(
      "Usage: node sign-minisign.mjs <file> [--key-file <path>] [--out <sigPath>] [--verify-pubkey <b64>]",
    );
    process.exit(1);
  }
  signFileWithMinisign(opts.file, {
    keyFile: opts.keyFile || undefined,
    outPath: opts.outPath || undefined,
    verifyPubkey: opts.verifyPubkey || undefined,
  })
    .then((res) => {
      console.log(
        JSON.stringify(
          {
            ok: true,
            sigPath: res.sigPath,
            keyIdHex: res.keyIdHex,
            algo: res.algo,
          },
          null,
          2,
        ),
      );
    })
    .catch((err) => {
      console.error("[sign-minisign] failed:", err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
