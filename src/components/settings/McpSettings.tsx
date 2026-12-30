import { Button } from "@ui-sdk/solid/button";
import { createMemo, createSignal } from "solid-js";
import { resolveAppUrl } from "../../format";
import { siteName } from "../../site";
import { IconCopy, IconShield } from "../Icons";
import type { SettingsDialogProps } from "../SettingsDialog";

type McpClientKind = "json" | "claude-cli" | "curl";

export function McpSettings(props: {
  onOpenSecurity: () => void;
  onNotify: SettingsDialogProps["onNotify"];
}) {
  const [clientKind, setClientKind] = createSignal<McpClientKind>("json");
  const mcpUrl = () => resolveAppUrl("/mcp");

  const snippet = createMemo(() => {
    const url = mcpUrl();
    switch (clientKind()) {
      case "json":
        return JSON.stringify(
          {
            mcpServers: {
              lithemail: {
                type: "http",
                url,
                headers: {
                  Authorization: "Bearer <YOUR_APP_TOKEN>",
                },
              },
            },
          },
          null,
          2,
        );
      case "claude-cli": {
        const slug =
          siteName()
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, "-")
            .replace(/^-+|-+$/g, "") || "lithemail";
        return `claude mcp add --transport http ${slug} ${url} --header "Authorization: Bearer <YOUR_APP_TOKEN>"`;
      }
      case "curl":
        return [
          `curl -X POST ${url} \\`,
          `  -H "Authorization: Bearer <YOUR_APP_TOKEN>" \\`,
          `  -H "Content-Type: application/json" \\`,
          `  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
        ].join("\n");
    }
  });

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      props.onNotify(`${label} copied`, "success");
    } catch {
      props.onNotify(`Could not copy ${label.toLowerCase()}.`, "error");
    }
  }

  return (
    <>
      <section class="sp-card" aria-labelledby="mcp-connection-heading">
        <div class="sp-card-header sp-card-header-between">
          <div class="sp-card-head-text">
            <h2 id="mcp-connection-heading" class="sp-card-title">
              Connection &amp; Authentication
            </h2>
            <p class="sp-card-subtitle">
              Connect AI clients to your mailbox over Streamable HTTP using a Bearer App Token.
            </p>
          </div>
          <Button type="button" class="nc-btn-sm" onClick={() => props.onOpenSecurity()}>
            <IconShield />
            Manage App Tokens
          </Button>
        </div>

        <dl class="settings-kv">
          <div class="settings-kv-row">
            <dt>MCP Endpoint</dt>
            <dd class="mono">{mcpUrl()}</dd>
          </div>
          <div class="settings-kv-row">
            <dt>Transport</dt>
            <dd>Streamable HTTP (JSON-RPC 2.0, MCP 2025-03-26)</dd>
          </div>
          <div class="settings-kv-row">
            <dt>Auth Header</dt>
            <dd class="mono">Authorization: Bearer mw_jmap_…</dd>
          </div>
        </dl>

        <div class="sp-card-footer">
          <span class="sp-card-subtitle">
            Create a token under <strong>Security → JMAP &amp; App Tokens</strong> before
            connecting.
          </span>
          <Button
            type="button"
            class="nc-btn-sm"
            onClick={() => void copyText(mcpUrl(), "MCP URL")}
          >
            <IconCopy />
            Copy Endpoint
          </Button>
        </div>
      </section>

      <section class="sp-card" aria-labelledby="mcp-config-heading">
        <div class="sp-card-header sp-card-header-between">
          <div class="sp-card-head-text">
            <h2 id="mcp-config-heading" class="sp-card-title">
              Client Configuration
            </h2>
            <p class="sp-card-subtitle">
              Replace <code>&lt;YOUR_APP_TOKEN&gt;</code> with an App Token generated in Security.
            </p>
          </div>
        </div>

        <div class="mcp-code-wrap">
          <div class="mcp-code-header">
            <div class="deliveries-filter-row" role="group" aria-label="MCP client format">
              <button
                type="button"
                class={["deliveries-filter-pill", { "is-active": clientKind() === "json" }]}
                onClick={() => setClientKind("json")}
              >
                Claude Desktop / Cursor
              </button>
              <button
                type="button"
                class={["deliveries-filter-pill", { "is-active": clientKind() === "claude-cli" }]}
                onClick={() => setClientKind("claude-cli")}
              >
                Claude Code CLI
              </button>
              <button
                type="button"
                class={["deliveries-filter-pill", { "is-active": clientKind() === "curl" }]}
                onClick={() => setClientKind("curl")}
              >
                curl Test
              </button>
            </div>
            <Button
              type="button"
              class="nc-btn-sm"
              onClick={() => void copyText(snippet(), "MCP snippet")}
            >
              <IconCopy />
              Copy
            </Button>
          </div>
          <pre class="mcp-code-block">
            <code>{snippet()}</code>
          </pre>
        </div>
      </section>

      <section class="sp-card" aria-labelledby="mcp-tools-heading">
        <div class="sp-card-header">
          <div class="sp-card-head-text">
            <h2 id="mcp-tools-heading" class="sp-card-title">
              Available Tools
            </h2>
            <p class="sp-card-subtitle">
              Mailbox search, read/unread, move/delete, draft, and alias tools scoped strictly to
              your authenticated account.
            </p>
          </div>
        </div>

        <ul class="settings-alias-list">
          <li class="settings-alias-row">
            <div>
              <span class="settings-alias-address">list_mailboxes</span>
              <p class="mcp-tool-desc">
                List all folders (inbox, drafts, sent, archive, trash) with total and unread counts.
              </p>
            </div>
            <span class="status-badge status-badge-muted">Read</span>
          </li>
          <li class="settings-alias-row">
            <div>
              <span class="settings-alias-address">search_emails</span>
              <p class="mcp-tool-desc">
                Full-text FTS5 search across subject, sender, recipients, and body with folder,
                alias, and unread filters.
              </p>
            </div>
            <span class="status-badge status-badge-muted">Read</span>
          </li>
          <li class="settings-alias-row">
            <div>
              <span class="settings-alias-address">read_email</span>
              <p class="mcp-tool-desc">
                Fetch full headers and plain-text body for a specific message ID without changing
                its read state.
              </p>
            </div>
            <span class="status-badge status-badge-muted">Read</span>
          </li>
          <li class="settings-alias-row">
            <div>
              <span class="settings-alias-address">mark_email_read</span>
              <p class="mcp-tool-desc">Mark one or more emails (up to 50) as read or unread.</p>
            </div>
            <span class="status-badge">Write</span>
          </li>
          <li class="settings-alias-row">
            <div>
              <span class="settings-alias-address">move_email</span>
              <p class="mcp-tool-desc">
                Move emails to Archive or Trash, or restore them to their original folder.
              </p>
            </div>
            <span class="status-badge">Write</span>
          </li>
          <li class="settings-alias-row">
            <div>
              <span class="settings-alias-address">delete_email</span>
              <p class="mcp-tool-desc">
                Move emails to Trash by default, or permanently destroy them and their R2 storage
                when permanent=true.
              </p>
            </div>
            <span class="status-badge">Write</span>
          </li>
          <li class="settings-alias-row">
            <div>
              <span class="settings-alias-address">create_draft</span>
              <p class="mcp-tool-desc">
                Save a new draft in Drafts for review. Never sends outbound email automatically.
              </p>
            </div>
            <span class="status-badge">Draft</span>
          </li>
          <li class="settings-alias-row">
            <div>
              <span class="settings-alias-address">list_aliases</span>
              <p class="mcp-tool-desc">
                List all permanent, temporary, and auto-captured aliases with status, note, and
                expiry.
              </p>
            </div>
            <span class="status-badge status-badge-muted">Read</span>
          </li>
          <li class="settings-alias-row">
            <div>
              <span class="settings-alias-address">create_temp_alias</span>
              <p class="mcp-tool-desc">
                Generate a disposable alias (auto-random if local omitted) with optional note and
                TTL in minutes.
              </p>
            </div>
            <span class="status-badge">Write</span>
          </li>
          <li class="settings-alias-row">
            <div>
              <span class="settings-alias-address">disable_alias</span>
              <p class="mcp-tool-desc">
                Burn/disable an alias (or re-enable it) so it immediately stops accepting inbound
                mail.
              </p>
            </div>
            <span class="status-badge">Write</span>
          </li>
        </ul>
      </section>
    </>
  );
}
