# LitheMail

LitheMail is a lightweight, invitation-only **personal & small-team mailbox + disposable burner email workbench** built on Hono, SolidJS, SQLite (Cloudflare D1 + FTS5), and R2. It combines a full-featured webmail client, standards-compliant JMAP server (RFC 8620 / RFC 8621), AI-ready MCP server, and 1-click temporary alias workflow in a single lightweight deployment.

## Why LitheMail (Product Positioning & Strengths)

- **Formal Mailbox + Burner Workbench in One**: Unlike single-purpose disposable email tools, LitheMail handles both permanent addresses and 1-click temporary aliases (`Temp` with TTL, notes, and optional auto-purge) plus optional admin **Catch-all Auto-Capture** (`Auto` aliases) with one-click burn/disable.
- **Zero-Click OTP & Verification Flow**: Automatically extracts verification codes across English, Chinese, and Japanese templates and surfaces a 1-click copy pill **directly on the message list row**—no need to open the email.
- **Built for AI Agents & Automation (MCP + Rules + Webhooks)**: Exposes a Streamable HTTP MCP server (`POST /mcp`, Bearer App Token auth) so AI clients (Claude, Cursor, scripts) can run the full loop: `create_temp_alias` → trigger signup → `search_emails(alias)` → `read_email` → `disable_alias`. Inbound rules also support pure-header bulk detection (`is_bulk`) and HMAC-signed webhooks.
- **Standards-Based JMAP + Modern Web UI**: Full RFC 8620 / RFC 8621 JMAP server with `header` filtering (`Message-ID`, `In-Reply-To`, `References`), FTS5 body search, and App Tokens (Bearer / Basic) for third-party clients (`aerc`, `Twake Mail`, `Ltt.rs`) alongside a fast, code-split SolidJS SPA.
- **Edge-Light Footprint**: Pure static SolidJS frontend + lightweight Hono backend (no heavy SSR framework overhead), D1 Read Replica bookmark sessions, throttled token writes, partial unread indexes, and optional Hibernatable Durable Object WebSocket push (`/api/realtime`).
- **Security-First by Default**: Mandatory TOTP 2FA + one-time recovery codes + WebAuthn Passkeys, encrypted notification/webhook secrets at rest, zero-permission sandboxed HTML iframe rendering with strict CSP, and same-origin CSRF protection.

## Features

- **Burner / Temporary Aliases**: Generate readable random aliases (`amber-fox-4821@domain`) from the sidebar with 1-click clipboard copy, purpose notes, TTL (`1h` / `24h` / `7d` / permanent), inline copy & burn actions, and optional **Auto-Purge after expiry** (configurable grace period `0h` / `24h` / `7d` that deletes expired D1 rows and R2 blobs via Cron).
- **Catch-all Auto-Capture**: Optional administrator toggle in **Settings → Aliases** to automatically capture mail sent to any unused prefix on configured domains as an `Auto` alias, with 1-click burn/reject at SMTP if spammed.
- **Webmail & Folders**: Inbox, Drafts, Sent, Archive, and Trash with `Cc`/`Bcc`, Reply/Forward, draft auto-save, multi-select batch actions, permanent delete, list-row & reader OTP copy, and `List-Unsubscribe` one-click unsubscribe.
- **Full-Text Search**: SQLite FTS5 search across subject, sender, recipients, and body text, plus unread and per-alias filtering.
- **JMAP Protocol (RFC 8620 / RFC 8621)**: Discovery (`/.well-known/jmap`), session, `Mailbox`, `Thread`, `Email`, `Identity`, `EmailSubmission`, `header` filtering, blob upload/download, and EventSource endpoints.
- **Multi-Domain Aliases & Cloudflare Sync**: Configure `MAIL_DOMAIN` / `MAIL_DOMAINS` in `wrangler.jsonc`. Optionally set `CF_API_TOKEN` to inspect Email Routing status and sync catch-all rules from **Settings → Aliases**.
- **Dual Outbound Providers**: Send via Resend (`RESEND_API_KEY`) or Cloudflare Email Sending (`send_email` binding `EMAIL`), selectable via `OUTBOUND_PROVIDER` (`auto` / `resend` / `cloudflare`), with deterministic RFC 5322 `Message-ID` headers for reply threading.
- **Inbound Routing Rules**: Match incoming mail by `from`, `domain`, `subject`, `to`, or pure-header bulk detection (`is_bulk`) to `skip_notify`, `mark_read`, `archive`, `trash`, `reject`, or signed `webhook`.
- **Notification Channels**: Webhook, Telegram, ntfy, and Bark with account defaults, per-alias `inherit`/`override`/`off` modes, delivery audit history, and automatic retries.
- **MCP Endpoint (`POST /mcp`)**: Streamable HTTP JSON-RPC 2.0 (MCP `2025-03-26`) with Bearer App Token auth exposing `list_mailboxes`, `search_emails`, `read_email`, `create_draft`, `list_aliases`, `create_temp_alias`, and `disable_alias`, with a dedicated setup guide under **Settings → MCP**.
- **`.eml` Batch Import**: Import up to 20 `.eml` files per request into Inbox or Archive from **Settings → General**.

## Try it locally

Use a Node.js release supported by Vite 8 and Wrangler. From the project root, run:

```sh
pnpm install --frozen-lockfile
pnpm setup:local
pnpm db:local
pnpm build
pnpm dev
```

`pnpm setup:local` generates `.dev.vars` (with restricted permissions) and prints the initial password and `SETUP_TOKEN` for `ADMIN_EMAIL` (default `admin@example.com` in `wrangler.jsonc`).

### Option A: Seed demo data (recommended for development)

With `pnpm dev` running on `http://127.0.0.1:8787`, run `seed:demo` using the credentials printed by `setup:local`:

```sh
INITIAL_PASSWORD="<printed-password>" SETUP_TOKEN="<printed-setup-token>" pnpm run seed:demo
```

This script completes initial admin enrollment (setting password to `demo-password-2026` by default unless `NEXT_PASSWORD` is provided, and printing the `TOTP secret`), creates sample aliases (`foo@example.com`, `bar@example.com`, `baz@example.com`, `hello@example.com`), delivers sample inbound emails (including attachments, unread/read states, Archive/Trash items, and `List-Unsubscribe`), and creates a sample draft.

If your account is already enrolled and you want to re-run `seed:demo`, pass your existing `TOTP_SECRET` and `NEXT_PASSWORD`:

```sh
TOTP_SECRET="<your-totp-secret>" NEXT_PASSWORD="demo-password-2026" pnpm run seed:demo
```

### Option B: Manual browser setup & simulated inbound mail

Open <http://127.0.0.1:8787>. Sign in as `admin@example.com` (or your configured `ADMIN_EMAIL`) using the initial password and setup token printed by `setup:local`. Add the displayed TOTP secret to an authenticator, enter its 6-digit code, choose a new password (at least 12 characters), and save the recovery codes offline.

Open **Settings → Security** as the administrator to create an invitation or generate **App Tokens** (`mw_jmap_...`) for JMAP clients and MCP. An unused invitation expires after 24 hours, and disabling an account revokes its active sessions.

Add a mailbox address in **Settings → Aliases** (or click **+ Temp** in the sidebar) before simulating inbound delivery:

```sh
printf '%s\r\n' \
  'From: Trial Sender <sender@example.org>' \
  'To: foo@example.com' \
  'Subject: LitheMail trial message' \
  'Message-ID: <lithemail-trial-1@example.org>' \
  'Content-Type: text/plain; charset=UTF-8' \
  '' \
  'Your verification code is 482910.' |
  curl --fail-with-body 'http://127.0.0.1:8787/cdn-cgi/local/email' \
    --url-query 'from=sender@example.org' \
    --url-query 'to=foo@example.com' \
    --data-binary @-
```

## JMAP & MCP integration

- **JMAP Discovery**: `GET /.well-known/jmap` (redirects to `/jmap/session`)
- **JMAP API**: `POST /jmap/api`
- **Authentication**: Browser session cookie, `Authorization: Bearer mw_jmap_...`, or HTTP Basic auth (`<email>:<app-token>`)
- **MCP Endpoint**: `POST /mcp` with `Authorization: Bearer mw_jmap_...` (copy-ready Claude Desktop / Cursor / Claude Code / curl snippets available in **Settings → MCP**)

## Verify changes

```sh
pnpm check
node --test scripts/properties.test.mjs
pnpm verify
```

The property test suite validates invariants for pure-header bulk detection, OTP extraction, and cursor-based pagination merging. The end-to-end verification script runs a Wrangler dry-run bundle and exercises isolated Miniflare D1/R2 storage across authentication, JMAP discovery/API/upload/download/changes, app token Bearer/Basic auth, multi-domain & temporary aliases, catch-all auto-capture, auto-purge after expiry, Resend idempotent retries, inbound rules, FTS5 body search, `.eml` import, all four notification channels, and the `/mcp` endpoint.

## Prepare production after acceptance

Create separate D1 and private R2 resources for LitheMail and set their identifiers, `MAIL_DOMAIN`, `MAIL_DOMAINS`, and `ADMIN_EMAIL` in `wrangler.jsonc`. Set `PUBLIC_URL` to the final HTTPS application origin. Provision these secrets through Wrangler or Cloudflare:

| Secret | Value |
| --- | --- |
| `ADMIN_PASSWORD_HASH` | `pbkdf2-sha256:100000:<hex salt>:<hex SHA-256 digest>` for the initial password |
| `SETUP_TOKEN` | A fresh random enrollment token |
| `NOTIFICATION_SECRET` | A fresh 32-byte random key encoded as 64 hexadecimal characters |
| `RESEND_API_KEY` | *(Optional if using Cloudflare Email Sending)* A Resend sending key for the verified sender domain |
| `OUTBOUND_PROVIDER` | *(Optional)* `auto` (default), `resend`, or `cloudflare` (requires `send_email` binding `EMAIL` in `wrangler.jsonc`) |
| `CF_API_TOKEN` | *(Optional)* Cloudflare API token with Zone/Email Routing permissions for status checks & catch-all sync |
| `INBOUND_RELAY_SECRET` | *(Optional)* Shared Bearer secret for Mode B streaming email relay (`POST /inbound/relay`) |
| `RELAY_TARGET_URL` | *(Optional, Worker only)* When set to `https://<your-server>/inbound/relay`, switches the CF Worker's `email()` handler into zero-buffer streaming relay mode |

Keep `NOTIFICATION_SECRET` stable across deployments so stored notification credentials remain decryptable.

### Mode A: Pure Cloudflare Workers (Zero-Ops)

Apply D1 migrations and deploy the frontend and Worker:

```sh
pnpm build
pnpm deploy
```

### Mode B: Self-Hosted Node.js / Docker + Cloudflare Email Relay (No CPU/RAM/D1 Limits)

Run the full LitheMail application on your own server using Node.js 22+ built-in SQLite (`node:sqlite`, WAL mode, automatic migrations) and local disk storage (`DATA_DIR/r2`), while keeping Cloudflare Email Routing as a zero-buffer streaming relay:

1. **Start LitheMail on your server** (Docker Compose or Node 22+):

```sh
# Docker
docker compose up -d --build

# Or directly with Node 22+
pnpm build
DATA_DIR=./data INBOUND_RELAY_SECRET="<random-secret>" pnpm start:node
```

2. **Deploy the Cloudflare Worker in streaming relay mode**: set `RELAY_TARGET_URL=https://<your-domain>/inbound/relay` and the same `INBOUND_RELAY_SECRET` on your Cloudflare Worker (`wrangler secret put INBOUND_RELAY_SECRET`), then point Cloudflare Email Routing Catch-All to that Worker. The Worker streams `message.raw` directly to your server (~0ms CPU, constant memory), turns `422` responses into SMTP `550` rejections, and throws on `5xx`/network errors so Cloudflare triggers temporary SMTP retries instead of permanent bounces.

Register the intended aliases and complete initial sign-in before changing Email Routing. Record the previous catch-all rule and validate the new Worker with a controlled recipient before switching the domain-wide rule.
