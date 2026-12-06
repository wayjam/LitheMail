import type { Env } from "./env";

export const D1_BOOKMARK_COOKIE = "mw-d1-bm";

const PRIMARY_ONLY_PREFIXES = ["/api/auth/", "/api/import/", "/api/realtime", "/jmap/eventsource"];

export interface D1SessionHandle {
  env: Env;
  session: D1DatabaseSession;
}

/** Always returns the primary D1 binding (bypassing any read-replica session). */
export function primaryDb(env: Env): D1Database {
  return env.DB_PRIMARY ?? env.DB;
}

export function readBookmarkCookie(request: Request): string | undefined {
  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    if (part.slice(0, eqIdx).trim() !== D1_BOOKMARK_COOKIE) continue;
    const raw = part.slice(eqIdx + 1).trim();
    if (!raw) return undefined;
    try {
      return decodeURIComponent(raw) || undefined;
    } catch {
      return raw;
    }
  }
  return undefined;
}

function shouldUseReadSession(request: Request): boolean {
  const { pathname } = new URL(request.url);
  return !PRIMARY_ONLY_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Wraps `env.DB` with a D1 read-replica session anchored at the client's bookmark cookie
 * while preserving the raw primary binding on `env.DB_PRIMARY` for auth/security reads.
 */
export function withD1ReadSession(env: Env, request: Request): D1SessionHandle | null {
  if (!shouldUseReadSession(request)) return null;
  const rawDb = env.DB;
  if (!rawDb || typeof rawDb.withSession !== "function") return null;

  const isRead = request.method === "GET" || request.method === "HEAD";
  const fallback = isRead ? "first-unconstrained" : "first-primary";
  const session = rawDb.withSession(readBookmarkCookie(request) ?? fallback);

  // Proxy preserves non-enumerable Cloudflare Worker bindings while redirecting DB reads to the session.
  const wrappedEnv = new Proxy(env, {
    get(target, prop, receiver) {
      if (prop === "DB") return session;
      if (prop === "DB_PRIMARY") return rawDb;
      return Reflect.get(target, prop, receiver);
    },
  });

  return { env: wrappedEnv, session };
}

/**
 * Writes the session's newest D1 bookmark back to the client on mutations and first visits
 * (skipping slow read requests that already have a bookmark so they cannot roll it backwards).
 */
export function withD1BookmarkCookie(
  request: Request,
  response: Response,
  session: D1DatabaseSession | null | undefined,
): Response {
  if (!session) return response;
  const isRead = request.method === "GET" || request.method === "HEAD";
  if (isRead && readBookmarkCookie(request)) return response;
  const bookmark = typeof session.getBookmark === "function" ? session.getBookmark() : null;
  if (!bookmark) return response;

  const url = new URL(request.url);
  const secure =
    url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  const next = new Response(response.body, response);
  next.headers.append(
    "Set-Cookie",
    `${D1_BOOKMARK_COOKIE}=${encodeURIComponent(bookmark)}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`,
  );
  return next;
}
