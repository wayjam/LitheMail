import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

export function createFsAssets(distDir: string): Fetcher {
  const base = resolve(distDir);

  async function serveFile(filePath: string, cacheControl: string): Promise<Response> {
    const content = await readFile(filePath);
    const type = MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    return new Response(content, {
      status: 200,
      headers: {
        "Content-Type": type,
        "Cache-Control": cacheControl,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return {
    async fetch(input: RequestInfo | URL): Promise<Response> {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      let pathname = decodeURIComponent(url.pathname);
      if (pathname === "/") pathname = "/index.html";

      const target = resolve(base, pathname.replace(/^\/+/, ""));
      if (target === base || target.startsWith(base + sep)) {
        try {
          const info = await stat(target);
          if (info.isFile()) {
            const cache = pathname.startsWith("/assets/")
              ? "public, max-age=31536000, immutable"
              : "no-cache";
            return serveFile(target, cache);
          }
        } catch {
          // fall through to SPA index.html
        }
      }

      try {
        return await serveFile(resolve(base, "index.html"), "no-cache");
      } catch {
        return new Response("Frontend assets not built. Run `pnpm build` first.", { status: 404 });
      }
    },
  } as unknown as Fetcher;
}
