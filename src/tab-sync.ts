// Cross-tab leader election & state synchronization for LitheMail.
// Ensures only one open browser tab runs background polling/realtime connections,
// while broadcasting mail/alias updates instantaneously to all sibling tabs.

export type TabSyncMessage =
  | { type: "mail.changed"; senderId: string; timestamp: number }
  | { type: "addresses.changed"; senderId: string; timestamp: number }
  | {
      type: "realtime.event";
      senderId: string;
      eventType: "mail.new" | "state.changed";
      messageId?: string;
      alias?: string;
    };

export interface TabSyncController {
  isLeader: () => boolean;
  broadcastMailChanged: () => void;
  broadcastAddressesChanged: () => void;
  broadcastRealtimeEvent: (event: {
    eventType: "mail.new" | "state.changed";
    messageId?: string;
    alias?: string;
  }) => void;
  dispose: () => void;
}

const CHANNEL_NAME = "lithemail:tab-sync";
const LOCK_NAME = "lithemail:poll-leader";
const FALLBACK_LEASE_KEY = "lithemail.pollLeaderLease";
const FALLBACK_LEASE_TTL_MS = 15_000;
const FALLBACK_HEARTBEAT_MS = 5_000;

export function createTabSync(options: {
  onMessage: (msg: TabSyncMessage) => void;
  onLeaderChange?: (leader: boolean) => void;
}): TabSyncController {
  const tabId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `tab-${Math.random().toString(36).slice(2)}`;

  let disposed = false;
  let leader = false;
  let releaseLock: (() => void) | null = null;
  let fallbackTimer: number | undefined;

  const setLeader = (next: boolean) => {
    if (leader === next) return;
    leader = next;
    if (!disposed) {
      options.onLeaderChange?.(next);
    }
  };

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent<TabSyncMessage>) => {
        if (disposed) return;
        const data = event.data;
        if (!data || typeof data !== "object" || data.senderId === tabId) return;
        options.onMessage(data);
      };
    } catch {
      channel = null;
    }
  }

  const post = (msg: TabSyncMessage) => {
    if (disposed || !channel) return;
    try {
      channel.postMessage(msg);
    } catch {
      // Channel may already be closed.
    }
  };

  // Prefer Web Locks API for zero-jitter single-leader election across tabs.
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    void navigator.locks
      .request(LOCK_NAME, { mode: "exclusive" }, () => {
        if (disposed) return;
        setLeader(true);
        return new Promise<void>((resolve) => {
          releaseLock = resolve;
        });
      })
      .catch(() => {
        if (!disposed) setLeader(true);
      });
  } else {
    // Fallback lease via localStorage when Web Locks API is unavailable.
    const tryAcquireLease = () => {
      if (disposed) return;
      const now = Date.now();
      try {
        const raw = localStorage.getItem(FALLBACK_LEASE_KEY);
        const parsed = raw ? (JSON.parse(raw) as { id?: string; expiresAt?: number }) : null;
        if (!parsed || parsed.id === tabId || (parsed.expiresAt ?? 0) <= now) {
          localStorage.setItem(
            FALLBACK_LEASE_KEY,
            JSON.stringify({ id: tabId, expiresAt: now + FALLBACK_LEASE_TTL_MS }),
          );
          setLeader(true);
        } else {
          setLeader(false);
        }
      } catch {
        setLeader(true);
      }
    };
    tryAcquireLease();
    fallbackTimer = window.setInterval(tryAcquireLease, FALLBACK_HEARTBEAT_MS);
  }

  return {
    isLeader: () => leader,
    broadcastMailChanged: () =>
      post({ type: "mail.changed", senderId: tabId, timestamp: Date.now() }),
    broadcastAddressesChanged: () =>
      post({ type: "addresses.changed", senderId: tabId, timestamp: Date.now() }),
    broadcastRealtimeEvent: (event) => post({ type: "realtime.event", senderId: tabId, ...event }),
    dispose: () => {
      disposed = true;
      if (fallbackTimer !== undefined) {
        window.clearInterval(fallbackTimer);
        fallbackTimer = undefined;
      }
      if (leader && !releaseLock) {
        try {
          const raw = localStorage.getItem(FALLBACK_LEASE_KEY);
          const parsed = raw ? (JSON.parse(raw) as { id?: string }) : null;
          if (parsed?.id === tabId) localStorage.removeItem(FALLBACK_LEASE_KEY);
        } catch {
          // ignore storage cleanup errors
        }
      }
      if (releaseLock) {
        const release = releaseLock;
        releaseLock = null;
        release();
      }
      leader = false;
      if (channel) {
        channel.onmessage = null;
        channel.close();
        channel = null;
      }
    },
  };
}
