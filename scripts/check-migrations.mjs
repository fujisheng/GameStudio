import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_DIR = path.join(ROOT, "apps/server/src/db/migrations");

const files = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort();

if (files.length === 0) {
  console.error(`No .sql migrations found in ${MIGRATIONS_DIR}`);
  process.exit(1);
}

const byPrefix = new Map();
const invalidNames = [];

for (const file of files) {
  const m = /^(\d{3})_[a-z0-9_]+\.sql$/.exec(file);
  if (!m) {
    invalidNames.push(file);
    continue;
  }
  const prefix = m[1];
  const list = byPrefix.get(prefix) ?? [];
  list.push(file);
  byPrefix.set(prefix, list);
}

const duplicates = Array.from(byPrefix.entries()).filter(
  ([, list]) => list.length > 1,
);

if (invalidNames.length > 0 || duplicates.length > 0) {
  if (invalidNames.length > 0) {
    console.error("Invalid migration filename(s):", invalidNames.join(", "));
  }
  if (duplicates.length > 0) {
    for (const [prefix, list] of duplicates) {
      console.error(`Duplicate migration prefix ${prefix}: ${list.join(", ")}`);
    }
  }
  process.exit(1);
}

const sortedPrefixes = Array.from(byPrefix.keys()).sort();
const gaps = [];
for (let i = 0; i < sortedPrefixes.length; i += 1) {
  const expected = String(i + 1).padStart(3, "0");
  if (sortedPrefixes[i] !== expected) {
    gaps.push(`expected ${expected}, found ${sortedPrefixes[i]}`);
    break;
  }
}
if (gaps.length > 0) {
  console.error("Non-contiguous migration prefix sequence:", gaps.join(", "));
  process.exit(1);
}

console.log(
  `Migration check passed (${files.length} files, prefixes ${files[0].slice(0, 3)}..${files[files.length - 1].slice(0, 3)} all unique).`,
);
