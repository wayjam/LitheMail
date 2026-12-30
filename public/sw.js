// Minimal privacy-first Service Worker for LitheMail PWA.
// Never caches /api/*, /jmap/*, /.well-known/*, or /mcp responses so private mail never persists in CacheStorage.

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="color-scheme" content="light dark" />
<title>Offline · LitheMail</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: #f3f2ef; color: #181816; padding: 24px; }
  @media (prefers-color-scheme: dark) { body { background: #111110; color: #eeeeec; } }
  main { max-width: 360px; text-align: center; }
  h1 { font-size: 18px; font-weight: 600; margin: 0 0 8px; }
  p { font-size: 14px; opacity: 0.72; margin: 0 0 18px; line-height: 1.5; }
  button { font: inherit; font-size: 14px; font-weight: 500; padding: 8px 16px; border-radius: 8px; border: 1px solid currentColor; background: transparent; color: inherit; cursor: pointer; }
</style>
</head>
<body>
<main>
  <h1>You’re offline</h1>
  <p>LitheMail requires a network connection to access your mailbox.</p>
  <button type="button" onclick="location.reload()">Try again</button>
</main>
</body>
</html>`;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate" || event.request.method !== "GET") {
    return;
  }
  const url = new URL(event.request.url);
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/jmap/") ||
    url.pathname.startsWith("/.well-known/") ||
    url.pathname === "/mcp"
  ) {
    return;
  }
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response(OFFLINE_HTML, {
          status: 503,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        }),
    ),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "./";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.focus();
          if (targetUrl && "navigate" in client && targetUrl !== "./") {
            return client.navigate(targetUrl);
          }
          return client;
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
