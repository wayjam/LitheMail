# LitheMail

**Lightweight personal & small-team webmail + disposable burner alias workbench.**
Built on Hono, SolidJS, SQLite (Cloudflare D1 + FTS5), and R2 — with full JMAP (RFC 8620 / 8621) & AI-ready MCP support.

[Live Demo](#try-the-live-demo) · [Highlights](#why-lithemail) · [Showcase](#interface-showcase) · [Deployment](#deployment-modes) · [Quick Start](#quick-start) · [JMAP & MCP](#jmap--mcp-integration)

![LitheMail 3-pane inbox and verification code reader in Light and Dark themes](docs/assets/hero-inbox.webp)

## Why LitheMail

- **Formal Mailbox + Burner Workbench in One**: Manage permanent multi-domain addresses alongside 1-click temporary aliases (`Temp` with TTL, notes, and optional auto-purge) plus optional admin **Catch-all Auto-Capture** (`Auto` aliases) with one-click burn/disable.
- **Fast, Fluid SolidJS Interface**: 3-pane desktop & responsive mobile webmail with Shared Element Transitions, right-click / mobile long-press context menus on aliases and message rows, reader-level 1-click OTP verification code copy (EN / ZH / JA), `List-Unsubscribe`, and drag-and-drop `.eml` batch import.
- **Built for AI Agents & Automation (MCP + Rules + Webhooks)**: Exposes a Streamable HTTP MCP server (`POST /mcp`, Bearer App Token auth) so AI clients (Claude, Cursor, scripts) can run the full loop: `create_temp_alias` → trigger signup → `search_emails(alias)` → `read_email` → `disable_alias`. Inbound rules also support pure-header bulk detection (`is_bulk`) and HMAC-signed webhooks.
- **Standards-Based JMAP + Modern Web UI**: Full RFC 8620 / RFC 8621 JMAP server with `header` filtering (`Message-ID`, `In-Reply-To`, `References`), FTS5 body search, and App Tokens (Bearer / Basic) for third-party clients (`aerc`, `Twake Mail`, `Ltt.rs`) alongside a fast, code-split SolidJS SPA.
- **Edge-Light Footprint**: Pure static SolidJS frontend + lightweight Hono backend (no heavy SSR framework overhead), D1 Read Replica bookmark sessions, throttled token writes, partial unread indexes, and optional Hibernatable Durable Object WebSocket push (`/api/realtime`).
- **Security-First by Default**: Mandatory TOTP 2FA + one-time recovery codes + WebAuthn Passkeys, encrypted notification/webhook secrets at rest, zero-permission sandboxed HTML iframe rendering with strict CSP, and same-origin CSRF protection.

## Interface Showcase

| Burner Workbench & Responsive Mobile | AI-Ready MCP & Multi-Domain Aliases |
| :---: | :---: |
| ![Burner alias workbench in Light mode paired with responsive Dark mobile inbox](docs/assets/feature-burner-mobile.webp) | ![MCP integration guide in Light mode and multi-domain Aliases settings in Dark mode](docs/assets/feature-mcp-aliases.webp) |
| 1-click readable temp aliases with TTL & auto-purge, plus a native-feeling mobile inbox. | Copy-ready Claude/Cursor MCP snippets alongside catch-all auto-capture and Cloudflare sync. |

## Try the Live Demo

Preview LitheMail instantly with zero backend setup using the static demo bundle (`pnpm build:demo`, auto-deployed to GitHub Pages via `.github/workflows/deploy-demo.yml`):

- **Email / Username**: `demo@example.com` (or `demo`)
- **Password**: `demo`

## Capabilities at a Glance

- **Burner & Catch-All Aliases**: Generate readable random aliases (`amber-fox-4821@domain`) from the sidebar with 1-click copy, purpose notes, TTL (`1h` / `24h` / `7d` / permanent), right-click / mobile long-press quick actions, optional **Auto-Purge after expiry** (`0h` / `24h` / `7d` grace period via Cron), optional admin **Catch-all Auto-Capture** (`Auto` aliases), and multi-domain Cloudflare Email Routing sync.
- **Full Webmail & FTS5 Search**: Inbox, Drafts, Sent, Archive, and Trash with `Cc`/`Bcc`, Reply/Forward, draft auto-save, multi-select batch actions, permanent delete, reader-level 1-click OTP copy, `List-Unsubscribe`, SQLite FTS5 full-text search across subject/sender/recipients/body, unread & per-alias filtering, and `.eml` batch import (up to 20 files per request).
- **Dual Outbound Providers**: Send via Resend (`RESEND_API_KEY`) or Cloudflare Email Sending (`send_email` binding `EMAIL`), selectable via `OUTBOUND_PROVIDER` (`auto` / `resend` / `cloudflare`), with deterministic RFC 5322 `Message-ID` headers for reply threading.
- **Inbound Rules & Notifications**: Match incoming mail by `from`, `domain`, `subject`, `to`, or pure-header bulk detection (`is_bulk`) to `skip_notify`, `mark_read`, `archive`, `trash`, `reject`, or signed `webhook`. Push alerts to Webhook, Telegram, ntfy, or Bark with account defaults, per-alias `inherit`/`override`/`off` modes, delivery audit history, and automatic retries.
- **JMAP & MCP Standards**: Full RFC 8620 / RFC 8621 JMAP server alongside a Streamable HTTP MCP server (`POST /mcp`, MCP `2025-03-26`) exposing `list_mailboxes`, `search_emails`, `read_email`, `create_draft`, `list_aliases`, `create_temp_alias`, and `disable_alias`.

## Deployment Modes

| | Mode A: Cloudflare Workers (Zero-Ops) | Mode B: Self-Hosted Node.js / Docker + CF Relay |
| --- | --- | --- |
| **Compute** | Cloudflare Workers | Node.js 22+ / Docker Compose |
| **Database & Blobs** | Cloudflare D1 (FTS5) + R2 | Built-in `node:sqlite` (WAL) + local disk (`DATA_DIR/r2`) |
| **Inbound Mail** | Direct Cloudflare Email Routing | Zero-buffer CF Worker streaming relay (`~0ms` CPU) |
| **Best For** | Zero maintenance, free/low-cost personal mail | Large mailboxes, no Worker CPU/RAM/D1 quotas |

## Quick Start

For full local setup, demo seeding, resetting local passwords/D1 state, simulated inbound mail, and verification commands, see [docs/development.md](docs/development.md).

```sh
pnpm install --frozen-lockfile
pnpm setup:local
pnpm db:local
pnpm build
pnpm dev
```

## JMAP & MCP Integration

| Interface | Endpoint | Authentication |
| --- | --- | --- |
| **JMAP Discovery** | `GET /.well-known/jmap` | Redirects to `/jmap/session` |
| **JMAP API** | `POST /jmap/api` | Session cookie, `Bearer mw_jmap_…`, or Basic (`<email>:<app-token>`) |
| **MCP Server** | `POST /mcp` | `Authorization: Bearer mw_jmap_…` (Streamable HTTP, MCP `2025-03-26`) |

Copy-ready snippets for Claude Desktop, Cursor, Claude Code CLI, and `curl` are built into **Settings → MCP**.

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

### Subpath Deployment (Optional)

To serve LitheMail under a URL subpath (for example `https://example.com/mail/`):

1. Set `VITE_BASE` when building the frontend bundle:

```sh
VITE_BASE=/mail/ pnpm build
# Or for the static demo bundle:
VITE_BASE=/mail/ pnpm build:demo
```

2. Strip the subpath prefix in your reverse proxy before forwarding requests to the Node server or Worker (because backend routes match from `/`). For example, in Nginx:

```nginx
location /mail/ {
  proxy_pass http://127.0.0.1:8787/;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
}
```

3. Set `PUBLIC_URL=https://example.com/mail` so deep links in notification messages point to the subpath.
