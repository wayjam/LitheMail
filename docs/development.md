# Local Development Guide

This guide covers local setup, demo seeding, resetting local state/passwords, simulated inbound mail, and running verification checks for LitheMail.

## Prerequisites

- Node.js 22+ (supported by Vite 8, Wrangler, and `node:sqlite`)
- `pnpm` (matching `packageManager` in `package.json`)

## Quick Start

From the project root, run:

```sh
pnpm install --frozen-lockfile
pnpm setup:local
pnpm db:local
pnpm build
pnpm dev
```

`pnpm setup:local` generates `.dev.vars` (with restricted permissions) and prints the initial password and `SETUP_TOKEN` for `ADMIN_EMAIL` (default `admin@example.com` in `wrangler.jsonc`).

`pnpm dev` starts both the Wrangler Worker (`http://127.0.0.1:8787`) and the Vite UI dev server.

## Seeding Demo Data

### Fresh local database (first-time enrollment)

With `pnpm dev` running on `http://127.0.0.1:8787`, run `seed:demo` using the credentials printed by `pnpm setup:local`:

```sh
INITIAL_PASSWORD="<printed-password>" SETUP_TOKEN="<printed-setup-token>" pnpm run seed:demo
```

This script completes initial admin enrollment (setting password to `demo-password-2026` by default unless `NEXT_PASSWORD` is provided, and printing `TOTP secret: <BASE32_SECRET>`), creates sample aliases (`foo@example.com`, `bar@example.com`, `baz@example.com`, `hello@example.com`), delivers sample inbound emails (including attachments, unread/read states, Archive/Trash items, and `List-Unsubscribe`), and creates a sample draft.

**Sign in to the UI after `seed:demo` finishes:**
- **Email**: `admin@example.com` (or your `ADMIN_EMAIL`)
- **Password**: `demo-password-2026` (or the `NEXT_PASSWORD` you passed; the one-time `INITIAL_PASSWORD` and `SETUP_TOKEN` are no longer valid after enrollment)
- **2FA Code**: 6-digit TOTP generated from the `TOTP secret` printed at the end of `seed:demo` (add it to your authenticator app, or run `oathtool --totp -b "<TOTP_SECRET>"` / `node -e ...`)

### Already-enrolled database (re-running `seed:demo`)

Once the admin account is enrolled, its password hash and TOTP secret are stored in the local D1 database. To re-run `seed:demo`, pass your existing `TOTP_SECRET` (the Base32 secret printed during enrollment, **not** `SETUP_TOKEN`) and `NEXT_PASSWORD`:

```sh
TOTP_SECRET="<your-totp-secret>" NEXT_PASSWORD="demo-password-2026" pnpm run seed:demo
```

## Resetting Local Password & Database State

Removing `.dev.vars` and re-running `pnpm setup:local` only regenerates the initial bootstrap secrets; it does **not** reset an already-enrolled account in `.wrangler/state` (and `SETUP_TOKEN` cannot be used as `TOTP_SECRET`).

To completely reset the local admin password and database:

```sh
# 1. Stop `pnpm dev`, then remove local Wrangler D1/R2 state and `.dev.vars`
rm -rf .wrangler/state .dev.vars

# 2. Re-initialize secrets and apply migrations
pnpm setup:local
pnpm db:local

# 3. Start the dev server again
pnpm dev
```

Then, in another terminal, enroll with the newly printed `Initial password` and `Setup token`:

```sh
INITIAL_PASSWORD="<printed-password>" SETUP_TOKEN="<printed-setup-token>" pnpm run seed:demo
```

## Manual Browser Setup & Simulated Inbound Mail

1. Open <http://127.0.0.1:8787>.
2. Append `?setup=true` to the URL and sign in as `admin@example.com` (or your configured `ADMIN_EMAIL`) using the initial password and `SETUP_TOKEN` printed by `pnpm setup:local`.
3. Add the displayed TOTP secret to an authenticator app, enter its 6-digit code, choose a new password (at least 12 characters), and save the recovery codes offline.
4. Open **Settings → Security** as the administrator to create an invitation or generate **App Tokens** (`mw_jmap_...`) for JMAP clients and MCP. An unused invitation expires after 24 hours, and disabling an account revokes its active sessions.
5. Add a mailbox address in **Settings → Aliases** (or click **+ Temp** in the sidebar), then simulate inbound delivery:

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

## Static Demo Build

To build the backend-free static demo bundle (used by GitHub Pages):

```sh
pnpm build:demo
# Or for a subpath:
VITE_BASE=/LitheMail/ pnpm build:demo
```

Demo login credentials: `demo@example.com` (or `demo`) / `demo`.

## Verify Changes

```sh
pnpm lint
pnpm check
pnpm test:properties
pnpm verify
```

- `pnpm lint` runs Biome across the repository.
- `pnpm check` typechecks both the frontend (`tsconfig.json`) and Worker (`worker/tsconfig.json`).
- `pnpm test:properties` (`node --test scripts/properties.test.mjs`) validates invariants for pure-header bulk detection, OTP extraction, cursor-based pagination merging, router/PWA launch parsing, JMAP threading, per-domain Resend resolution, Svix webhooks, outbound rate limits, resilient deploy checks, admin readiness redaction, and the Node self-hosted SQLite/FS adapter.
- `pnpm deploy --dry-run` validates `wrangler.jsonc` before running migrations or `wrangler deploy`.
- `pnpm verify` runs `pnpm build`, `pnpm build:node`, property tests, and the end-to-end verification suite against isolated Miniflare D1/R2 storage (auth, JMAP discovery/API/upload/download/changes, app token Bearer/Basic auth, multi-domain & temporary aliases, catch-all auto-capture, auto-purge after expiry, Resend idempotent retries, inbound rules, FTS5 search, `.eml` import, all four notification channels, and `/mcp`).
