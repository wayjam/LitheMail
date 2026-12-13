#!/usr/bin/env node
// Generates categorized release notes from native `git log` (SHA-256 repo safe),
// matching the commit_parsers and layout previously defined in cliff.toml.

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const tag = process.env.RELEASE_TAG || "";
const commit = process.env.RELEASE_COMMIT || "HEAD";
const repo = process.env.REPOSITORY || process.env.GITHUB_REPOSITORY || "";
const output = process.env.OUTPUT || "";

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

let prevTag = "";
try {
  prevTag = execFileSync(
    "git",
    ["describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", `${commit}^`],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
} catch {
  prevTag = "";
}

const range = prevTag ? `${prevTag}..${commit}` : commit;
const sep = "\x1f";
const rec = "\x1e";
const raw = git(["log", range, `--format=%H${sep}%s${sep}%b${rec}`]);

const groupOrder = [
  "Features",
  "Bug Fixes",
  "Performance",
  "Documentation",
  "Improvements",
  "Maintenance",
  "Other Changes",
];

const parsers = [
  { re: /^feat\b/i, group: "Features" },
  { re: /^fix\b/i, group: "Bug Fixes" },
  { re: /^perf\b/i, group: "Performance" },
  { re: /^docs?\b/i, group: "Documentation" },
  { re: /^refactor\b/i, group: "Improvements" },
  { re: /^(?:build|ci|chore)\b/i, group: "Maintenance" },
  { re: /^(?:test|style)\b/i, skip: true },
];

const grouped = new Map(groupOrder.map((g) => [g, []]));
const ccRe = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i;

for (const entry of raw.split(rec)) {
  const trimmed = entry.trim();
  if (!trimmed) continue;
  const [, subject = "", body = ""] = trimmed.split(sep);
  const line = subject.trim();
  if (!line) continue;

  let group = "Other Changes";
  let skip = false;
  for (const parser of parsers) {
    if (parser.re.test(line)) {
      if (parser.skip) skip = true;
      else group = parser.group;
      break;
    }
  }
  if (skip) continue;

  const match = line.match(ccRe);
  const scope = match?.[2]?.trim() || "";
  const breaking = Boolean(match?.[3]) || /^BREAKING CHANGE:/m.test(body);
  const message = (match?.[4] || line).trim();
  const formattedMsg = message ? message[0].toUpperCase() + message.slice(1) : message;

  const prefix = `${breaking ? "**BREAKING:** " : ""}${scope ? `**${scope}:** ` : ""}`;
  grouped.get(group).push(`- ${prefix}${formattedMsg}`);
}

const version = tag ? tag.replace(/^v/, "") : "";
const date = new Date().toISOString().slice(0, 10);
const lines = [version ? `## ${version} - ${date}` : "## Unreleased"];

for (const group of groupOrder) {
  const items = grouped.get(group);
  if (!items || items.length === 0) continue;
  lines.push("", `### ${group}`, "", ...items);
}

if (repo && tag) {
  const url = prevTag
    ? `https://github.com/${repo}/compare/${prevTag}...${tag}`
    : `https://github.com/${repo}/commits/${tag}`;
  lines.push("", `Full Changelog: ${url}`);
}

const markdown = `${lines.join("\n").trim()}\n`;

if (output) {
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, markdown, "utf8");
} else {
  process.stdout.write(markdown);
}
