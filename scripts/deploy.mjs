#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const PLACEHOLDER_DB_IDS = new Set(["", "00000000-0000-0000-0000-000000000000"]);

export function stripJsoncComments(text) {
  let out = "";
  let inString = false;
  let quote = "";
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        inString = false;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      out += ch;
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 1;
      while (i + 1 < text.length && text[i + 1] !== "\n") i += 1;
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }

    out += ch;
  }

  return out.replace(/,\s*([}\]])/g, "$1");
}

export function validateWranglerConfig(rawJsonc) {
  const errors = [];
  let parsed;
  try {
    parsed = JSON.parse(stripJsoncComments(rawJsonc));
  } catch (err) {
    return {
      ok: false,
      errors: [
        `Invalid wrangler.jsonc syntax: ${err instanceof Error ? err.message : String(err)}`,
      ],
    };
  }

  const dbs = Array.isArray(parsed?.d1_databases) ? parsed.d1_databases : [];
  if (dbs.length === 0) {
    errors.push("Missing d1_databases configuration in wrangler.jsonc.");
  } else {
    for (const db of dbs) {
      const id = typeof db?.database_id === "string" ? db.database_id.trim() : "";
      if (
        PLACEHOLDER_DB_IDS.has(id) ||
        /^REPLACE_WITH/i.test(id) ||
        /^YOUR_/i.test(id) ||
        id.includes("<")
      ) {
        errors.push(
          `d1_databases[${db?.binding || "DB"}].database_id is still a placeholder ("${id || "(empty)"}").`,
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    databaseName: typeof dbs[0]?.binding === "string" ? dbs[0].binding : "DB",
  };
}

const FATAL_PATTERNS = [
  /SQLITE_ERROR/i,
  /syntax error/i,
  /no such table/i,
  /table .* already exists/i,
  /duplicate column name/i,
  /authentication error/i,
  /invalid access token/i,
  /not authenticated/i,
  /please run `wrangler login`/i,
  /invalid api token/i,
  /\b401\b.*unauthorized/i,
  /\b403\b.*forbidden/i,
  /wrangler\.jsonc/i,
  /invalid binding/i,
  /database_id/i,
];

const RETRYABLE_PATTERNS = [
  /\b429\b/i,
  /\b50[0234]\b/,
  /rate limit/i,
  /too many requests/i,
  /ECONNRESET/i,
  /ETIMEDOUT/i,
  /ENOTFOUND/i,
  /EAI_AGAIN/i,
  /ECONNREFUSED/i,
  /socket hang up/i,
  /fetch failed/i,
  /network error/i,
  /timed out/i,
  /temporarily unavailable/i,
  /internal server error/i,
  /bad gateway/i,
  /service unavailable/i,
  /gateway timeout/i,
  /upstream/i,
];

export function classifyDeployFailure(output, exitCode = 1) {
  if (exitCode === 0) return { retryable: false, reason: "ok" };
  const text = String(output ?? "");

  for (const pattern of FATAL_PATTERNS) {
    if (pattern.test(text)) {
      return { retryable: false, reason: `fatal:${pattern.source}` };
    }
  }

  for (const pattern of RETRYABLE_PATTERNS) {
    if (pattern.test(text)) {
      return { retryable: true, reason: `transient:${pattern.source}` };
    }
  }

  return { retryable: false, reason: "non_retryable" };
}

function resolveWranglerBin(cwd) {
  const localBin = resolve(cwd, "node_modules/.bin/wrangler");
  return existsSync(localBin) ? localBin : "wrangler";
}

function runCommandCapture(bin, args, cwd) {
  return new Promise((resolvePromise) => {
    const child = spawn(bin, args, { cwd, stdio: ["inherit", "pipe", "pipe"] });
    let combined = "";

    child.stdout?.on("data", (chunk) => {
      process.stdout.write(chunk);
      combined += chunk.toString();
    });
    child.stderr?.on("data", (chunk) => {
      process.stderr.write(chunk);
      combined += chunk.toString();
    });
    child.on("error", (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`${msg}\n`);
      resolvePromise({ exitCode: 1, output: `${combined}\n${msg}` });
    });
    child.on("close", (code) => {
      resolvePromise({ exitCode: code ?? 1, output: combined });
    });
  });
}

async function runWithRetries(label, bin, args, cwd, maxAttempts) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    console.log(`[deploy] (${attempt}/${maxAttempts}) ${label}: ${bin} ${args.join(" ")}`);
    const result = await runCommandCapture(bin, args, cwd);
    if (result.exitCode === 0) return;

    const classification = classifyDeployFailure(result.output, result.exitCode);
    if (!classification.retryable || attempt === maxAttempts) {
      console.error(
        `[deploy] ${label} failed (${classification.reason}, exit=${result.exitCode}).`,
      );
      process.exit(result.exitCode || 1);
    }

    const delayMs = Math.min(30_000, 2000 * 2 ** (attempt - 1));
    console.warn(
      `[deploy] ${label} hit transient error (${classification.reason}); retrying in ${delayMs / 1000}s…`,
    );
    await new Promise((r) => setTimeout(r, delayMs));
  }
}

function parseCliArgs(argv) {
  let dryRun = false;
  let skipMigrate = false;
  let envName = "";
  let configPath = "wrangler.jsonc";
  let maxAttempts = 5;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--skip-migrate") skipMigrate = true;
    else if (arg === "--env" && argv[i + 1]) {
      envName = argv[i + 1];
      i += 1;
    } else if (arg === "--config" && argv[i + 1]) {
      configPath = argv[i + 1];
      i += 1;
    } else if (arg === "--max-attempts" && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 10) maxAttempts = parsed;
      i += 1;
    }
  }

  return { dryRun, skipMigrate, envName, configPath, maxAttempts };
}

async function main() {
  const cwd = process.cwd();
  const opts = parseCliArgs(process.argv.slice(2));
  const fullConfigPath = resolve(cwd, opts.configPath);

  if (!existsSync(fullConfigPath)) {
    console.error(`[deploy] Config file not found: ${fullConfigPath}`);
    process.exit(1);
  }

  const rawConfig = await readFile(fullConfigPath, "utf8");
  const validation = validateWranglerConfig(rawConfig);

  if (!validation.ok) {
    for (const err of validation.errors) {
      console[opts.dryRun ? "warn" : "error"](`[deploy] ${err}`);
    }
    if (!opts.dryRun) {
      console.error("[deploy] Aborting before remote changes. Update wrangler.jsonc first.");
      process.exit(1);
    }
  }

  const wranglerBin = resolveWranglerBin(cwd);
  const envFlags = opts.envName ? ["--env", opts.envName] : [];
  const migrateArgs = [
    "d1",
    "migrations",
    "apply",
    validation.databaseName || "DB",
    "--remote",
    ...envFlags,
  ];
  const deployArgs = ["deploy", ...envFlags];

  if (opts.dryRun) {
    console.log("[deploy] Dry run mode — planned commands:");
    if (!opts.skipMigrate) {
      console.log(`  1. ${wranglerBin} ${migrateArgs.join(" ")}`);
    }
    console.log(`  ${opts.skipMigrate ? "1" : "2"}. ${wranglerBin} ${deployArgs.join(" ")}`);
    return;
  }

  if (!opts.skipMigrate) {
    await runWithRetries("D1 remote migrations", wranglerBin, migrateArgs, cwd, opts.maxAttempts);
  }
  await runWithRetries("Worker deploy", wranglerBin, deployArgs, cwd, opts.maxAttempts);
  console.log("[deploy] Deployment completed successfully.");
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err) => {
    console.error("[deploy] Unexpected error:", err);
    process.exit(1);
  });
}
