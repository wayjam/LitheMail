import type { Env } from "./env";

export interface RealtimeEvent {
  type: "mail.new" | "state.changed";
  accountId: number;
  messageId?: string;
  folder?: string;
  alias?: string;
  timestamp: number;
}

export async function notifyAccountRealtime(env: Env, event: RealtimeEvent): Promise<void> {
  if (!env.REALTIME) return;
  try {
    const id = env.REALTIME.idFromName(`account:${event.accountId}`);
    const stub = env.REALTIME.get(id);
    await stub.fetch("https://lithemail-realtime/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    });
  } catch (err) {
    console.error("Realtime notification failed", err);
  }
}
