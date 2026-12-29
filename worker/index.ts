import { createApp, runScheduledTasks } from "./app";
import { authenticate, hashToken, readCookie, useSecureCookies } from "./auth";
import { withD1BookmarkCookie, withD1ReadSession } from "./d1-session";
import type { Env } from "./env";
import { HttpError } from "./http";
import { handleEmail } from "./mail";
import { drainNotifications } from "./notifications";
import { notifyAccountRealtime } from "./realtime";
import { drainRuleWebhooks } from "./rules";

export { RealtimeHub } from "./realtime";

const app = createApp({
  async onInboundDelivered(env, delivered) {
    await notifyAccountRealtime(env, {
      type: "mail.new",
      accountId: delivered.accountId,
      messageId: delivered.messageId,
      folder: delivered.folder,
      alias: delivered.alias,
      timestamp: Date.now(),
    });
  },
});

// Optional WebSocket realtime endpoint backed by Hibernatable Durable Object
app.get("/api/realtime", async (c) => {
  if (!c.env.REALTIME) {
    throw new HttpError(501, "Realtime notifications are not enabled on this deployment.");
  }
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    return c.text("Expected WebSocket upgrade", 426);
  }
  const url = new URL(c.req.url);
  if (c.req.header("origin") !== url.origin) {
    throw new HttpError(403, "Request origin does not match this mailbox.");
  }
  const account = await authenticate(c.req.raw, c.env);
  const rawToken = readCookie(c.req.raw, "session", useSecureCookies(url));
  if (!account || !rawToken) {
    throw new HttpError(401, "Sign in to continue.");
  }
  const id = c.env.REALTIME.idFromName(`account:${account.id}`);
  const hub = c.env.REALTIME.get(id);
  const hubRequest = new Request("https://lithemail-realtime/connect", c.req.raw);
  hubRequest.headers.set("X-LitheMail-Account-Id", String(account.id));
  hubRequest.headers.set("X-LitheMail-Session-Hash", await hashToken(rawToken));
  return hub.fetch(hubRequest);
});

let checkedInitialSetup = false;

export default {
  async fetch(request: Request, rawEnv: Env, ctx: ExecutionContext) {
    if (!checkedInitialSetup) {
      checkedInitialSetup = true;
      ctx.waitUntil(
        rawEnv.DB.prepare("SELECT 1 FROM auth_account WHERE id = 1")
          .first()
          .then((row) => {
            if (!row) {
              const setupBase =
                rawEnv.PUBLIC_URL?.trim().replace(/\/+$/, "") || new URL(request.url).origin;
              console.log(
                `[lithemail] admin account not initialized — open ${setupBase}/?setup=true to complete first-time setup`,
              );
            }
          })
          .catch(() => {}),
      );
    }
    const d1Session = withD1ReadSession(rawEnv, request);
    const env = d1Session?.env ?? rawEnv;
    const response = await app.fetch(request, env, ctx);
    return withD1BookmarkCookie(request, response, d1Session?.session);
  },
  async email(message, env, ctx) {
    if (env.RELAY_TARGET_URL) {
      if (!env.INBOUND_RELAY_SECRET) {
        throw new Error("INBOUND_RELAY_SECRET must be set when RELAY_TARGET_URL is configured.");
      }
      const response = await fetch(env.RELAY_TARGET_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.INBOUND_RELAY_SECRET}`,
          "Content-Type": "message/rfc822",
          "Content-Length": String(message.rawSize),
          "X-Mail-From": message.from,
          "X-Mail-To": message.to,
        },
        body: message.raw,
        redirect: "manual",
        signal: AbortSignal.timeout(25_000),
      });
      if (response.ok) {
        await response.body?.cancel();
        return;
      }
      if (response.status === 422) {
        let reason = "Rejected by mailbox.";
        try {
          const data = (await response.json()) as { reason?: string };
          if (typeof data.reason === "string" && data.reason.trim()) reason = data.reason.trim();
        } catch {
          // use default rejection reason
        }
        message.setReject(reason);
        return;
      }
      const errText = await response.text().catch(() => "");
      throw new Error(`Relay target returned HTTP ${response.status}: ${errText.slice(0, 200)}`);
    }

    const delivered = await handleEmail(message, env);
    ctx.waitUntil(
      Promise.all([
        drainNotifications(env),
        drainRuleWebhooks(env),
        delivered
          ? notifyAccountRealtime(env, {
              type: "mail.new",
              accountId: delivered.accountId,
              messageId: delivered.messageId,
              folder: delivered.folder,
              alias: delivered.alias,
              timestamp: Date.now(),
            })
          : Promise.resolve(),
      ]),
    );
  },
  async scheduled(_event, env) {
    await runScheduledTasks(env);
  },
} satisfies ExportedHandler<Env>;
