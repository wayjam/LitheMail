<div align="center">
  <img src="docs/assets/logo.svg" alt="LitheMail Logo" width="76" height="76" />
  <h1>LitheMail</h1>
  <p>
    <strong>Lightweight personal &amp; small-team webmail + disposable burner alias workbench.</strong><br />
    Built on Hono, SolidJS, SQLite (Cloudflare D1 + FTS5), and R2 — with full JMAP &amp; AI-ready MCP support.
  </p>

  <p>
    <a href="https://github.com/wayjam/LitheMail/stargazers"><img src="https://img.shields.io/github/stars/wayjam/LitheMail?style=flat-square&logo=github&color=181816" alt="GitHub Stars" /></a>
    <a href="https://github.com/wayjam/LitheMail/releases"><img src="https://img.shields.io/github/v/release/wayjam/LitheMail?style=flat-square&color=1e5aa8" alt="Latest Release" /></a>
    <a href="https://wayjam.github.io/LitheMail/"><img src="https://img.shields.io/badge/Live_Demo-Try_Now-0f172a?style=flat-square&logo=githubpages&logoColor=white" alt="Live Demo" /></a>
  </p>

  <p>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/wayjam/LitheMail?style=flat-square&color=2e7d32" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/JMAP-RFC_8620%2F8621-1e5aa8?style=flat-square" alt="JMAP RFC 8620/8621" />
    <img src="https://img.shields.io/badge/MCP-2025--03--26-6d28d9?style=flat-square" alt="MCP" />
  </p>

  <p>
    <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/wayjam/LitheMail">
      <img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare" />
    </a>
  </p>

  <p>
    <strong>English</strong> · <a href="README_zh.md">简体中文</a>
  </p>

  <p>
    <a href="https://wayjam.github.io/LitheMail/">Live Demo</a> ·
    <a href="#why-lithemail">Highlights</a> ·
    <a href="#interface-showcase">Showcase</a> ·
    <a href="#deployment-modes">Deployment</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#jmap--mcp-integration">JMAP &amp; MCP</a>
  </p>
</div>

<p align="center">
  <img src="docs/assets/hero-inbox.webp" alt="LitheMail 3-pane inbox and verification code reader in Light and Dark themes" width="100%" />
</p>

## Why LitheMail

- **Formal Mailbox + Burner Workbench in One** — Manage permanent multi-domain addresses alongside 1-click temporary aliases (`Temp` with TTL, purpose notes, and optional auto-purge) plus optional admin **Catch-all Auto-Capture** (`Auto` aliases) with instant burn/disable.
- **Fast, Fluid SolidJS Interface** — 3-pane desktop & responsive mobile webmail with Shared Element Transitions, right-click / mobile long-press context menus on aliases and message rows, reader-level 1-click OTP verification code copy (EN / ZH / JA), `List-Unsubscribe`, and drag-and-drop `.eml` batch import.
- **Built for AI Agents & Automation** — Exposes a Streamable HTTP **MCP server** (`POST /mcp`, Bearer App Token auth) so Claude, Cursor, or scripts can run the full loop (`create_temp_alias` → `search_emails` → `read_email` → `disable_alias`), paired with inbound routing rules (`is_bulk`, HMAC-signed webhooks) and multi-channel notifications.
- **Standards-Based JMAP** — Full RFC 8620 / RFC 8621 server (`Mailbox`, `Thread`, `Email`, `Identity`, `EmailSubmission`, `header` filtering, FTS5 search, blob upload/download, EventSource) compatible with `aerc`, `Twake Mail`, and `Ltt.rs`.
- **Edge-Light or Self-Hosted** — Deploy zero-ops on Cloudflare Workers + D1 + R2, or self-host on Node.js 22+ / Docker with built-in `node:sqlite` while keeping Cloudflare Email Routing as a zero-buffer streaming relay.
- **Security-First by Default** — Mandatory TOTP 2FA, one-time recovery codes, WebAuthn Passkeys, encrypted notification/webhook secrets at rest, zero-permission sandboxed HTML iframes with strict CSP, and same-origin CSRF protection.

## Interface Showcase

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/feature-burner-mobile.webp" alt="Burner alias workbench in Light mode paired with responsive Dark mobile inbox" width="100%" />
      <p align="center"><strong>Burner Workbench &amp; Responsive Mobile</strong><br /><sub>1-click readable temp aliases with TTL &amp; auto-purge, plus a native-feeling mobile inbox.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/feature-mcp-aliases.webp" alt="MCP integration guide in Light mode and multi-domain Aliases settings in Dark mode" width="100%" />
      <p align="center"><strong>AI-Ready MCP &amp; Multi-Domain Aliases</strong><br /><sub>Copy-ready Claude/Cursor MCP snippets alongside catch-all auto-capture and Cloudflare sync.</sub></p>
    </td>
  </tr>
</table>

## Try the Live Demo

Preview LitheMail instantly with zero backend setup on the static demo site (auto-deployed from `pnpm build:demo` via `.github/workflows/deploy-demo.yml`):

- **Demo URL**: [wayjam.github.io/LitheMail](https://wayjam.github.io/LitheMail/)
- **Email / Username**: `demo@example.com` (or `demo`)
- **Password**: `demo`

## Capabilities at a Glance

- **Burner & Catch-All Aliases**: Generate readable random aliases (`amber-fox-4821@domain`) from the sidebar with 1-click copy, purpose notes, TTL (`1h` / `24h` / `7d` / permanent), right-click / mobile long-press quick actions, optional **Auto-Purge after expiry** (`0h` / `24h` / `7d` grace period via Cron), optional admin **Catch-all Auto-Capture** (`Auto` aliases), and multi-domain Cloudflare Email Routing sync.
- **Full Webmail, Threading & PWA**: Inbox, Drafts, Sent, Archive, and Trash with optional conversation thread view, cross-tab polling sync, installable PWA (app shortcuts + `mailto:` protocol handler), `Cc`/`Bcc`, Reply/Forward, draft auto-save, multi-select batch actions, reader-level 1-click OTP copy, `List-Unsubscribe`, SQLite FTS5 full-text search, and `.eml` batch import (up to 20 files per request).
- **Dual Outbound Providers & Delivery Tracking**: Send via [Resend](https://resend.com/) (`RESEND_API_KEY` or per-domain `RESEND_DOMAIN_CONFIGS`) or Cloudflare Email Sending (`send_email` binding `EMAIL`), with Svix-verified Resend delivery webhooks (`POST /api/webhooks/resend`), per-account send rate limits (`OUTBOUND_LIMIT_PER_MINUTE` / `OUTBOUND_LIMIT_PER_DAY`), and deterministic RFC 5322 `Message-ID` headers.
- **Inbound Rules & Notifications**: Match incoming mail by `from`, `domain`, `subject`, `to`, or pure-header bulk detection (`is_bulk`) to `skip_notify`, `mark_read`, `archive`, `trash`, `reject`, or signed `webhook`. Push alerts to Webhook, Telegram, ntfy, or Bark with account defaults, per-alias `inherit` / `override` / `off` modes, delivery audit history, and automatic retries.
- **JMAP & MCP Standards**: Full RFC 8620 / RFC 8621 JMAP server alongside a Streamable HTTP MCP server (`POST /mcp`, MCP `2025-03-26`) exposing `list_mailboxes`, `search_emails`, `read_email`, `create_draft`, `list_aliases`, `create_temp_alias`, and `disable_alias`.

## Deployment Modes

Choose between zero-ops serverless on Cloudflare or unrestricted self-hosting with Node.js / Docker:

| | Mode A: Cloudflare Workers (Zero-Ops) | Mode B: Self-Hosted Node.js / Docker + CF Relay |
| --- | --- | --- |
| **Compute** | Cloudflare Workers | Node.js 22+ / Docker Compose |
| **Database & Blobs** | Cloudflare D1 (FTS5) + R2 | Built-in `node:sqlite` (WAL) + local disk (`DATA_DIR/r2`) |
| **Inbound Mail** | Direct Cloudflare Email Routing | Zero-buffer CF Worker streaming relay (`~0ms` CPU) |
| **Best For** | Zero maintenance, free/low-cost personal mail | Large mailboxes, no Worker CPU/RAM/D1 quotas |

## Quick Start

### Local Development

For full local setup, demo seeding, resetting local passwords/D1 state, simulated inbound mail, and verification commands, see [docs/development.md](docs/development.md).

```sh
pnpm install --frozen-lockfile
pnpm setup:local
pnpm db:local
pnpm build
pnpm dev
```

### Mode A: Pure Cloudflare Workers (Zero-Ops)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/wayjam/LitheMail)

Clicking **Deploy to Cloudflare** automatically forks the repository, provisions D1 (`DB`) and R2 (`MAIL`), and prompts for the bindings defined in `package.json`. Generate `ADMIN_PASSWORD_HASH` locally with Node.js:

```sh
node -e 'const c=require("crypto"),s=c.randomBytes(16),p=process.argv[1];console.log(`pbkdf2-sha256:100000:${s.toString("hex")}:${c.pbkdf2Sync(p,s,100000,32,"sha256").toString("hex")}`)' "YOUR_STRONG_PASSWORD"
```

Or deploy manually via Wrangler after setting your D1/R2 IDs, `MAIL_DOMAIN`, `MAIL_DOMAINS`, `ADMIN_EMAIL`, and `PUBLIC_URL` in `wrangler.jsonc`:

```sh
pnpm build
pnpm deploy           # validates wrangler.jsonc, retries transient CF API errors
pnpm deploy --dry-run # pre-flight config check only
```

Administrators can also inspect live runtime health, D1 migration status, storage, outbound config, and security posture under **Settings → About → System Readiness** (`GET /api/admin/status`).

### Mode B: Self-Hosted Node.js / Docker + Cloudflare Email Relay

Run the full LitheMail application on your own server using Node.js 22+ built-in SQLite (`node:sqlite`, WAL mode, automatic migrations) and local disk storage (`DATA_DIR/r2`), while keeping Cloudflare Email Routing as a zero-buffer streaming relay:

```sh
# Docker Compose
docker compose up -d --build

# Or directly with Node.js 22+
pnpm build
DATA_DIR=./data INBOUND_RELAY_SECRET="<random-secret>" pnpm start:node
```

Then set `RELAY_TARGET_URL=https://<your-domain>/inbound/relay` and the matching `INBOUND_RELAY_SECRET` on your Cloudflare Worker (`wrangler secret put INBOUND_RELAY_SECRET`), and point Cloudflare Email Routing Catch-All to that Worker.

## JMAP & MCP Integration

| Interface | Endpoint | Authentication |
| --- | --- | --- |
| **JMAP Discovery** | `GET /.well-known/jmap` | Redirects to `/jmap/session` |
| **JMAP API** | `POST /jmap/api` | Session cookie, `Bearer mw_jmap_…`, or Basic (`<email>:<app-token>`) |
| **MCP Server** | `POST /mcp` | `Authorization: Bearer mw_jmap_…` (Streamable HTTP, MCP `2025-03-26`) |

Copy-ready snippets for Claude Desktop, Cursor, Claude Code CLI, and `curl` are built into **Settings → MCP**. See [docs/api.md](docs/api.md) for App Token authentication, scope boundaries, and JMAP examples.

> **Client authentication:** Third-party JMAP clients (such as Hyperbox, `aerc`, `Twake Mail`, or `Ltt.rs`) do **not** accept your web login password (because 2FA/Passkeys are not used over HTTP Basic). Create an **App Token** (`mw_jmap_…`) in **Settings → Security → JMAP & App Tokens** and paste it as the client's password.

> **JMAP Autodiscovery (RFC 8620 §2.2):** If LitheMail is hosted on a subdomain (e.g. `mail.example.com`) while your email addresses use the apex domain (`user@example.com`), expose discovery on the apex domain so clients like Hyperbox can auto-discover JMAP:
> - **Cloudflare Workers (proxied):** Add a Redirect Rule redirecting `https://example.com/.well-known/jmap` (`307`) → `https://mail.example.com/jmap/session` (recommended — Cloudflare rewrites SRV targets pointing to proxied hosts to `_dc-srv.…`, breaking TLS checks).
> - **Self-hosted (DNS-only / grey cloud):** Add a DNS `SRV` record:
>   ```text
>   _jmap._tcp.example.com  3600  IN  SRV  0 1 443 mail.example.com
>   ```

<details>
<summary><strong>Production Secrets &amp; Environment Variables</strong></summary>

Provision these secrets through Wrangler (`wrangler secret put <NAME>`) or your server environment. Keep `NOTIFICATION_SECRET` stable across deployments so stored notification credentials remain decryptable.

| Secret | Value |
| --- | --- |
| `ADMIN_PASSWORD_HASH` | `pbkdf2-sha256:100000:<hex salt>:<hex SHA-256 digest>` for the initial password |
| `SETUP_TOKEN` | Fresh random enrollment token (`openssl rand -hex 24`); open `/?setup=true` on first sign-in to enter it |
| `NOTIFICATION_SECRET` | Fresh 32-byte random key encoded as 64 hex chars (`openssl rand -hex 32`) |
| `RESEND_API_KEY` | *(Optional if using Cloudflare Email Sending)* Default Resend API key for your verified sender domain |
| `RESEND_DOMAIN_CONFIGS` | *(Optional)* JSON map of per-domain Resend keys/overrides, e.g. `{"a.com":"re_...","b.com":{"apiKey":"re_...","from":"relay@b.com"}}` |
| `RESEND_WEBHOOK_SECRET` | *(Optional)* Resend Svix webhook signing secret (`whsec_...`) for `POST /api/webhooks/resend` (or comma-separated `RESEND_WEBHOOK_SECRETS`) |
| `OUTBOUND_PROVIDER` | *(Optional)* `auto` (default), `resend`, or `cloudflare` (requires `send_email` binding `EMAIL` in `wrangler.jsonc`) |
| `OUTBOUND_LIMIT_PER_MINUTE` | *(Optional)* Per-account outbound send cap per minute (default `10`, set `0` to disable) |
| `OUTBOUND_LIMIT_PER_DAY` | *(Optional)* Per-account outbound send cap per UTC day (default `200`, set `0` to disable) |
| `CF_API_TOKEN` | *(Optional)* Cloudflare API token with Zone/Email Routing permissions for status checks & catch-all sync |
| `INBOUND_RELAY_SECRET` | *(Optional)* Shared Bearer secret for Mode B streaming email relay (`POST /inbound/relay`) |
| `RELAY_TARGET_URL` | *(Optional, Worker only)* `https://<your-server>/inbound/relay` to switch `email()` into zero-buffer streaming relay mode |

</details>

<details>
<summary><strong>Mode B Streaming Relay Notes</strong></summary>

When `RELAY_TARGET_URL` is configured on the Cloudflare Worker, `email()` streams `message.raw` directly to your server (~0ms CPU, constant memory):

- `422` responses from your server are translated into SMTP `550` permanent rejections.
- `5xx` or network errors throw so Cloudflare triggers temporary SMTP retries instead of permanent bounces.
- Register your intended aliases and complete initial sign-in before changing Email Routing. Record the previous catch-all rule and validate the new Worker with a controlled recipient before switching the domain-wide rule.

</details>

<details>
<summary><strong>Subpath Deployment (e.g. <code>https://example.com/mail/</code>)</strong></summary>

1. Build the frontend bundle with `VITE_BASE`:

```sh
VITE_BASE=/mail/ pnpm build
# Or for the static demo bundle:
VITE_BASE=/mail/ pnpm build:demo
```

2. Strip the subpath prefix in your reverse proxy before forwarding to the Node server or Worker (backend routes match from `/`):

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

</details>

## License

[MIT](LICENSE)

