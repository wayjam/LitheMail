export interface CloudflareEmailAttachment {
  filename: string;
  type: string;
  content: ArrayBuffer | Uint8Array;
  disposition: "attachment" | "inline";
  contentId?: string;
}

export interface CloudflareSendEmailRequest {
  from: string;
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  subject: string;
  text?: string;
  html?: string;
  headers?: Record<string, string>;
  attachments?: CloudflareEmailAttachment[];
}

export interface CloudflareSendEmail {
  send(message: CloudflareSendEmailRequest): Promise<{ messageId?: string }>;
}

export interface Env {
  DB: D1Database;
  /** Raw primary D1 binding preserved when DB is wrapped in a D1 read session. */
  DB_PRIMARY?: D1Database;
  MAIL: R2Bucket;
  ASSETS: Fetcher;
  /** Optional Cloudflare Email Sending binding (`send_email` in wrangler.jsonc). */
  EMAIL?: CloudflareSendEmail;
  /** Optional Hibernatable WebSocket Durable Object for realtime mailbox notifications. */
  REALTIME?: DurableObjectNamespace;
  /** Optional runtime realtime transport when DO is unavailable (e.g. "sse" in Node self-hosted mode). */
  REALTIME_TRANSPORT?: "ws" | "sse";
  /** Outbound provider override: 'auto' (default), 'resend', or 'cloudflare'. */
  OUTBOUND_PROVIDER?: string;
  /** Optional custom site/brand name displayed in the UI, titles, manifest, and TOTP/passkey prompts. */
  SITE_NAME?: string;
  MAIL_DOMAIN?: string;
  MAIL_DOMAINS?: string;
  ADMIN_EMAIL: string;
  ADMIN_PASSWORD_HASH?: string;
  SETUP_TOKEN?: string;
  RESEND_API_KEY?: string;
  NOTIFICATION_SECRET?: string;
  PUBLIC_URL?: string;
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  /** Optional shared secret enabling POST /inbound/relay from a thin CF Email Relay Worker. */
  INBOUND_RELAY_SECRET?: string;
  RELAY_TARGET_URL?: string;
}
