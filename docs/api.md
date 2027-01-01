# API & App Tokens

LitheMail exposes two standard programmatic interfaces authenticated by **App Tokens** (`mw_jmap_…`):

- **JMAP** (`/jmap/*`) — RFC 8620 / RFC 8621 for third-party mail clients, scripts, and automation.
- **MCP** (`/mcp`) — Streamable HTTP server for AI agents (tools are self-described via `tools/list`).

## Creating an App Token

1. Sign in to the web UI.
2. Open **Settings → Security → JMAP & App Tokens**.
3. Create a token and copy it immediately (it is shown only once).

## Authentication & Scope

App Tokens work in either format:

- **Bearer token** (recommended for scripts & MCP):
  ```http
  Authorization: Bearer mw_jmap_...
  ```
- **HTTP Basic** (for JMAP clients):
  - Username: your account email address
  - Password: `mw_jmap_...`

> **Scope boundary:** App Tokens only authorize `/jmap/*` and `/mcp`. Web management routes under `/api/*` (addresses, rules, notification channels, imports, accounts) require a browser session cookie and do not accept App Tokens.

## JMAP Endpoints

| Method & Path | Purpose |
| --- | --- |
| `GET /.well-known/jmap` | Discovery redirect (`307` → `/jmap/session`) |
| `GET /jmap/session` | JMAP session object (returns `accountId`, capabilities, and endpoint URLs) |
| `POST /jmap/api` | JMAP method calls (`methodCalls`, up to 16 calls per request) |
| `POST /jmap/upload/:accountId` | Upload a blob (returns `blobId` for attachments) |
| `GET /jmap/download/:accountId/:blobId/:name` | Download an attachment or raw message blob |
| `GET /jmap/eventsource` | EventSource change stream |

### Autodiscovery (RFC 8620 §2.2)

Clients that discover JMAP automatically from an email address (`user@example.com`) probe `https://example.com/.well-known/jmap` and the `_jmap._tcp.example.com` DNS `SRV` record.

When LitheMail is hosted on a subdomain (e.g., `mail.example.com`) rather than the apex domain:

- **Cloudflare Workers (proxied):** Add a Cloudflare Redirect Rule matching `https://example.com/.well-known/jmap` and returning `307` → `https://mail.example.com/jmap/session`. Do **not** point a `_jmap._tcp` SRV record at a proxied Cloudflare hostname, because Cloudflare rewrites the returned target to `_dc-srv.<hash>…`, which fails HTTPS TLS verification.
- **Self-hosted (DNS-only / grey cloud):** Add a DNS `SRV` record pointing to your mail host and port:

```text
_jmap._tcp.example.com  3600  IN  SRV  0 1 443 mail.example.com
```

Unauthenticated requests to `/jmap/session` return `401 Unauthorized` with `WWW-Authenticate: Basic realm="LitheMail JMAP", charset="UTF-8"`, allowing clients to verify JMAP support during discovery.

### Supported JMAP Methods

- **Core**: `Core/echo`
- **Mailbox**: `Mailbox/get`, `Mailbox/query`, `Mailbox/set`, `Mailbox/changes`
- **Thread**: `Thread/get`, `Thread/changes`
- **Email**: `Email/query` (including `anchor`/`anchorOffset`), `Email/get`, `Email/changes`, `Email/set`, `Email/import`
- **Identity**: `Identity/get`, `Identity/changes`
- **EmailSubmission**: `EmailSubmission/get`, `EmailSubmission/set`, `EmailSubmission/changes`

### Quick Verification

```bash
curl -sS https://mail.example.com/jmap/session \
  -H "Authorization: Bearer <YOUR_APP_TOKEN>" | jq '{accounts, primaryAccounts, apiUrl}'
```

### Common JMAP Examples

Replace `<ACCOUNT_ID>` with the value from `primaryAccounts["urn:ietf:params:jmap:mail"]` in `/jmap/session`.

#### List mailboxes

```bash
curl -sS -X POST https://mail.example.com/jmap/api \
  -H "Authorization: Bearer <YOUR_APP_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "using": ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"],
    "methodCalls": [
      ["Mailbox/get", { "accountId": "<ACCOUNT_ID>" }, "0"]
    ]
  }'
```

#### Query and fetch recent emails

```bash
curl -sS -X POST https://mail.example.com/jmap/api \
  -H "Authorization: Bearer <YOUR_APP_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "using": ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"],
    "methodCalls": [
      ["Email/query", {
        "accountId": "<ACCOUNT_ID>",
        "sort": [{ "property": "receivedAt", "isAscending": false }],
        "limit": 10
      }, "q"],
      ["Email/get", {
        "accountId": "<ACCOUNT_ID>",
        "#ids": { "resultOf": "q", "name": "Email/query", "path": "/ids" },
        "properties": ["id", "subject", "from", "to", "receivedAt", "preview", "keywords"]
      }, "g"]
    ]
  }'
```

#### Mark an email as read

```bash
curl -sS -X POST https://mail.example.com/jmap/api \
  -H "Authorization: Bearer <YOUR_APP_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "using": ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"],
    "methodCalls": [
      ["Email/set", {
        "accountId": "<ACCOUNT_ID>",
        "update": {
          "<EMAIL_ID>": { "keywords/$seen": true }
        }
      }, "u"]
    ]
  }'
```

## MCP Configuration

Point any Streamable HTTP MCP client (protocol `2025-03-26`) at:

- URL: `https://mail.example.com/mcp`
- Header: `Authorization: Bearer <YOUR_APP_TOKEN>`

Copy-ready client configuration snippets are available in **Settings → MCP**. Agents can discover available tools and schemas directly via `tools/list`.
