import type { MailDetail } from "./types";

const AVATAR_TONES = ["mint", "peach", "sky", "lavender", "sand"] as const;
export type AvatarTone = (typeof AVATAR_TONES)[number];

export function avatarTone(value: string): AvatarTone {
  let hash = 0;
  for (const character of value) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

export function avatarInitial(value: string): string {
  const trimmed = value.trim();
  const first = trimmed.match(/[a-z0-9]/i)?.[0];
  return first ? first.toUpperCase() : "?";
}
const DAY_MS = 24 * 60 * 60 * 1000;

export function formatListDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const timestamp = parsed.getTime();

  if (timestamp >= startOfToday && timestamp < startOfToday + DAY_MS) {
    return parsed.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
  }
  if (parsed.getFullYear() === now.getFullYear()) {
    return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }
  return parsed.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

export function formatFullDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

export function extractEmailAddress(raw: string): string {
  const angleMatch = raw.match(/<([^<>\s]+@[^<>\s]+)>/);
  if (angleMatch) return angleMatch[1].trim();
  const bareMatch = raw.match(/([^\s,;<>"]+@[^\s,;<>"]+)/);
  return bareMatch ? bareMatch[1].trim() : raw.trim();
}

export function displayCorrespondent(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "Unknown";
  const angleIndex = trimmed.indexOf("<");
  if (angleIndex > 0) {
    const name = trimmed
      .slice(0, angleIndex)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (name) return name;
  }
  return extractEmailAddress(trimmed);
}

export function buildReplySubject(subject: string): string {
  const clean = subject.trim();
  if (!clean) return "Re:";
  return /^re:/i.test(clean) ? clean : `Re: ${clean}`;
}

export function buildReplyQuote(message: MailDetail): string {
  const body = (message.text ?? "").trim();
  if (!body) return "";
  const quoted = body
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join("\n");
  return `\n\nOn ${formatFullDate(message.date)}, ${message.from} wrote:\n${quoted}`;
}

export function formatTotpSecret(secret: string): string {
  return secret.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ");
}

export function readDeepLinkMailId(search: string): string | null {
  const params = new URLSearchParams(search);
  const value = params.get("mail")?.trim();
  return value ? value : null;
}

export function buildMailUrl(mailId: string | null): string {
  const url = new URL(window.location.href);
  if (mailId) {
    url.searchParams.set("mail", mailId);
  } else {
    url.searchParams.delete("mail");
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Prefix an app-relative API or asset path with Vite's configured `BASE_URL`. */
export function withBasePath(path: string): string {
  const base = import.meta.env.BASE_URL || "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  const normalizedPath = path.startsWith("/") ? path.slice(1) : path;
  return `${normalizedBase}${normalizedPath}`;
}

/** Resolve an app endpoint path to an absolute HTTP(S) URL for display or copy. */
export function resolveAppUrl(path: string): string {
  return new URL(withBasePath(path), window.location.href).toString();
}
