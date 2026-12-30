export type LogLevel = "debug" | "info" | "warn" | "error";

export interface RecentErrorEntry {
  ts: string;
  requestId: string;
  method: string;
  path: string;
  status: number;
  message: string;
}

export interface ObservabilitySnapshot {
  startedAt: string;
  requestsTotal: number;
  errors4xx: number;
  errors5xx: number;
  avgDurationMs: number;
  maxDurationMs: number;
  recentErrors: RecentErrorEntry[];
}

const SENSITIVE_KEY_RE = /secret|token|password|authorization|cookie|api_?key|passphrase/i;
const SAFE_REQ_ID_RE = /^[A-Za-z0-9._-]{4,64}$/;
const MAX_RECENT_ERRORS = 10;

let startedAt = new Date().toISOString();
let requestsTotal = 0;
let errors4xx = 0;
let errors5xx = 0;
let totalDurationMs = 0;
let maxDurationMs = 0;
let recentErrors: RecentErrorEntry[] = [];

export function resolveRequestId(incomingHeader?: string | null): string {
  const trimmed = incomingHeader?.trim() ?? "";
  if (trimmed && SAFE_REQ_ID_RE.test(trimmed)) return trimmed;
  return `req_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

export function sanitizeLogFields(
  fields: Record<string, unknown>,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (SENSITIVE_KEY_RE.test(key)) {
      out[key] = "[REDACTED]";
      continue;
    }
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      out[key] =
        typeof value === "string" && value.length > 240 ? `${value.slice(0, 240)}…` : value;
    } else {
      out[key] = String(value).slice(0, 240);
    }
  }
  return out;
}

export function logEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
): string {
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...sanitizeLogFields(fields),
  });
  if (level === "error") console.error(payload);
  else if (level === "warn") console.warn(payload);
  else console.log(payload);
  return payload;
}

export function recordRequestMetric(entry: {
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  errorMessage?: string;
}): void {
  const duration = Math.max(0, Math.round(entry.durationMs));
  requestsTotal += 1;
  totalDurationMs += duration;
  if (duration > maxDurationMs) maxDurationMs = duration;

  if (entry.status >= 500) {
    errors5xx += 1;
    recentErrors.unshift({
      ts: new Date().toISOString(),
      requestId: entry.requestId,
      method: entry.method,
      path: entry.path,
      status: entry.status,
      message: (entry.errorMessage || "Internal server error").slice(0, 160),
    });
    if (recentErrors.length > MAX_RECENT_ERRORS) {
      recentErrors = recentErrors.slice(0, MAX_RECENT_ERRORS);
    }
  } else if (entry.status >= 400) {
    errors4xx += 1;
  }
}

export function getObservabilitySnapshot(): ObservabilitySnapshot {
  return {
    startedAt,
    requestsTotal,
    errors4xx,
    errors5xx,
    avgDurationMs: requestsTotal > 0 ? Math.round(totalDurationMs / requestsTotal) : 0,
    maxDurationMs,
    recentErrors: [...recentErrors],
  };
}

export function resetObservabilityForTests(): void {
  startedAt = new Date().toISOString();
  requestsTotal = 0;
  errors4xx = 0;
  errors5xx = 0;
  totalDurationMs = 0;
  maxDurationMs = 0;
  recentErrors = [];
}
