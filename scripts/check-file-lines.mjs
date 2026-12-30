#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_MAX_LINES = 800;

export const SOURCE_DIRS = ["src", "worker", "server", "scripts"];

const ALLOWED_EXTENSIONS = new Set([".ts", ".tsx", ".mjs", ".js"]);

const DEFAULT_IGNORED_FILES = new Set(["scripts/verify.mjs"]);

/**
 * Legacy ratchet ceilings for pre-existing files over DEFAULT_MAX_LINES.
 * Files listed here must NEVER grow beyond their recorded ceiling.
 * Once a file is refactored down to <= DEFAULT_MAX_LINES, remove it from this map.
 */
export const LEGACY_MAX_LINES = {
  "worker/jmap.ts": 2127,
  "src/App.tsx": 1810,
  "src/components/SettingsDialog.tsx": 1504,
  "worker/mail.ts": 1291,
  "src/components/MessageList.tsx": 1146,
  "src/api.ts": 937,
  "src/demo-api.ts": 837,
  "worker/notifications.ts": 820,
  "worker/mcp.ts": 801,
};

export function countLines(text) {
  if (!text) return 0;
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) count += 1;
  }
  if (!text.endsWith("\n")) count += 1;
  return count;
}

function collectFiles(rootDir, dirs) {
  const results = [];
  const walk = (absDir) => {
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const fullPath = join(absDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && ALLOWED_EXTENSIONS.has(extname(entry.name))) {
        results.push(fullPath);
      }
    }
  };

  for (const dir of dirs) {
    const abs = resolve(rootDir, dir);
    try {
      if (statSync(abs).isDirectory()) walk(abs);
    } catch {
      // ignore missing dirs
    }
  }
  return results.sort();
}

export function checkFileLines(options = {}) {
  const rootDir = resolve(options.rootDir ?? process.cwd());
  const dirs = options.dirs ?? SOURCE_DIRS;
  const defaultLimit = options.defaultLimit ?? DEFAULT_MAX_LINES;
  const legacyLimits = options.legacyLimits ?? LEGACY_MAX_LINES;
  const ignoredFiles = options.ignoredFiles ?? DEFAULT_IGNORED_FILES;

  const files = collectFiles(rootDir, dirs);
  const violations = [];
  const staleRatchets = [];
  const seen = new Set();

  for (const absPath of files) {
    const relPath = relative(rootDir, absPath).split("\\").join("/");
    if (
      ignoredFiles.has(relPath) ||
      relPath.endsWith(".test.mjs") ||
      relPath.endsWith(".test.ts")
    ) {
      continue;
    }
    seen.add(relPath);
    const lines = countLines(readFileSync(absPath, "utf8"));
    const legacyLimit = legacyLimits[relPath];
    const limit = legacyLimit ?? defaultLimit;

    if (lines > limit) {
      violations.push({
        file: relPath,
        lines,
        limit,
        isLegacy: legacyLimit !== undefined,
      });
    } else if (legacyLimit !== undefined && lines <= defaultLimit) {
      staleRatchets.push({
        file: relPath,
        lines,
        recordedLimit: legacyLimit,
      });
    }
  }

  for (const recorded of Object.keys(legacyLimits)) {
    if (!seen.has(recorded)) {
      staleRatchets.push({
        file: recorded,
        lines: 0,
        recordedLimit: legacyLimits[recorded],
      });
    }
  }

  return {
    ok: violations.length === 0 && staleRatchets.length === 0,
    checkedCount: seen.size,
    defaultLimit,
    violations,
    staleRatchets,
  };
}

function main() {
  const result = checkFileLines();
  if (!result.ok) {
    for (const v of result.violations) {
      console.error(
        `[check-file-lines] FAIL ${v.file}: ${v.lines} lines exceeds ${v.isLegacy ? "ratchet ceiling" : "limit"} of ${v.limit} lines.`,
      );
    }
    for (const s of result.staleRatchets) {
      console.error(
        `[check-file-lines] STALE RATCHET ${s.file}: now ${s.lines} lines (<= ${result.defaultLimit}); remove it from LEGACY_MAX_LINES in scripts/check-file-lines.mjs.`,
      );
    }
    process.exit(1);
  }

  console.log(
    `[check-file-lines] OK: ${result.checkedCount} source files within line limits (default <= ${result.defaultLimit}).`,
  );
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  main();
}
