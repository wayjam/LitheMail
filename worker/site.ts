import type { Env } from "./env";

export const DEFAULT_SITE_NAME = "LitheMail";
const MAX_SITE_NAME_LENGTH = 64;

export function resolveSiteName(env: Pick<Env, "SITE_NAME">): string {
  const raw = env.SITE_NAME?.trim();
  if (!raw) return DEFAULT_SITE_NAME;
  return raw.slice(0, MAX_SITE_NAME_LENGTH);
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
