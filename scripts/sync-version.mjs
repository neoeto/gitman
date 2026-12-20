#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const rawInput = args.find((arg) => !arg.startsWith("--"))?.trim() ?? "";

if (!rawInput) {
  console.error("Usage: node scripts/sync-version.mjs <tag-or-version> [--dry-run]");
  process.exit(1);
}

const version = rawInput.replace(/^[vV]/, "");
const semverRe = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
if (!semverRe.test(version)) {
  console.error(`Invalid SemVer version derived from "${rawInput}": "${version}"`);
  process.exit(1);
}

function updateJsonVersion(relPath) {
  const fullPath = path.join(repoRoot, relPath);
  const raw = fs.readFileSync(fullPath, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const parsed = JSON.parse(raw);
  const prev = parsed.version;
  parsed.version = version;
  const next = JSON.stringify(parsed, null, 2).replace(/\n/g, eol) + eol;
  if (!dryRun) {
    fs.writeFileSync(fullPath, next, "utf8");
  }
  console.log(`${dryRun ? "[dry-run] " : ""}${relPath}: ${prev} -> ${version}`);
}

function updateCargoTomlVersion(relPath) {
  const fullPath = path.join(repoRoot, relPath);
  const raw = fs.readFileSync(fullPath, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);

  let inPackage = false;
  let updated = false;
  let prev = "";

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("[")) {
      inPackage = trimmed === "[package]";
      continue;
    }
    if (inPackage) {
      const m = lines[i].match(/^(\s*version\s*=\s*")([^"]+)(".*)$/);
      if (m) {
        prev = m[2];
        lines[i] = `${m[1]}${version}${m[3]}`;
        updated = true;
        break;
      }
    }
  }

  if (!updated) {
    console.error(`Failed to find [package] version in ${relPath}`);
    process.exit(1);
  }

  if (!dryRun) {
    fs.writeFileSync(fullPath, lines.join(eol), "utf8");
  }
  console.log(`${dryRun ? "[dry-run] " : ""}${relPath}: ${prev} -> ${version}`);
}

function updateCargoLockVersion(relPath, pkgName) {
  const fullPath = path.join(repoRoot, relPath);
  if (!fs.existsSync(fullPath)) return;
  const raw = fs.readFileSync(fullPath, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);

  let inTargetPkg = false;
  let updated = false;
  let prev = "";

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === "[[package]]") {
      inTargetPkg = false;
      continue;
    }
    if (trimmed === `name = "${pkgName}"`) {
      inTargetPkg = true;
      continue;
    }
    if (inTargetPkg) {
      const m = lines[i].match(/^(\s*version\s*=\s*")([^"]+)(".*)$/);
      if (m) {
        prev = m[2];
        lines[i] = `${m[1]}${version}${m[3]}`;
        updated = true;
        break;
      }
    }
  }

  if (updated) {
    if (!dryRun) {
      fs.writeFileSync(fullPath, lines.join(eol), "utf8");
    }
    console.log(`${dryRun ? "[dry-run] " : ""}${relPath} (${pkgName}): ${prev} -> ${version}`);
  }
}

updateJsonVersion("package.json");
updateJsonVersion("src-tauri/tauri.conf.json");
updateCargoTomlVersion("src-tauri/Cargo.toml");
updateCargoLockVersion("src-tauri/Cargo.lock", "gitman");
