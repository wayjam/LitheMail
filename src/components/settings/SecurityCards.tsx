import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { Button } from "@ui-sdk/solid/button";
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/solid/field";
import { Input, InputGroup } from "@ui-sdk/solid/input";
import { For, Show, createEffect, createSignal } from "solid-js";
import {
  ApiError,
  createAppToken,
  createInvitation,
  deleteAppToken,
  deletePasskey,
  getAccounts,
  getAppTokens,
  getPasskeys,
  postPasskeyRegisterOptions,
  postPasskeyRegisterVerify,
  setAccountDisabled,
} from "../../api";
import { resolveAppUrl } from "../../format";
import type { AccountSummary, AppTokenItem, PasskeyItem } from "../../types";
import { IconCopy, IconPlus } from "../Icons";
import type { SettingsDialogProps } from "../SettingsDialog";

export function AccountAdministration(props: {
  active: boolean;
  onNotify: SettingsDialogProps["onNotify"];
}) {
  const [accounts, setAccounts] = createSignal<AccountSummary[]>();
  const [loadingAccounts, setLoadingAccounts] = createSignal(false);
  const [accountError, setAccountError] = createSignal<string>();
  const [accountBusy, setAccountBusy] = createSignal<number>();
  const [inviteEmail, setInviteEmail] = createSignal("");
  const [inviting, setInviting] = createSignal(false);
  const [inviteError, setInviteError] = createSignal<string>();
  const [invitation, setInvitation] = createSignal<{ email: string; token: string }>();

  async function loadAccounts() {
    if (loadingAccounts() || accountBusy() !== undefined) return;
    setLoadingAccounts(true);
    setAccountError(undefined);
    try {
      const response = await getAccounts();
      setAccounts(response.accounts);
    } catch (err) {
      setAccountError(err instanceof ApiError ? err.message : "Could not load accounts.");
    } finally {
      setLoadingAccounts(false);
    }
  }

  createEffect(
    () => props.active,
    (active) => {
      if (active) void loadAccounts();
    },
  );

  async function handleInvite(event: SubmitEvent) {
    event.preventDefault();
    if (inviting()) return;
    const email = inviteEmail().trim();
    if (!email) return;
    setInviteError(undefined);
    setInviting(true);
    try {
      const { token } = await createInvitation(email);
      setInvitation({ email, token });
      setInviteEmail("");
    } catch (err) {
      setInviteError(err instanceof ApiError ? err.message : "Could not create an invitation.");
    } finally {
      setInviting(false);
    }
  }

  async function copyInvitation(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      props.onNotify("Invitation token copied", "success");
    } catch {
      props.onNotify(
        "Could not copy the invitation token. Select and copy the token directly.",
        "error",
      );
    }
  }

  async function handleSetAccountDisabled(account: AccountSummary) {
    if (account.id === 1 || loadingAccounts() || accountBusy() !== undefined) return;
    const disabled = !account.disabled;
    setAccountError(undefined);
    setAccountBusy(account.id);
    try {
      await setAccountDisabled(account.id, disabled);
      setAccounts((current) =>
        current?.map((item) => (item.id === account.id ? { ...item, disabled } : item)),
      );
      props.onNotify(`${account.email} ${disabled ? "disabled" : "reactivated"}`, "success");
    } catch (err) {
      setAccountError(err instanceof ApiError ? err.message : "Could not update account status.");
    } finally {
      setAccountBusy(undefined);
    }
  }

  return (
    <section class="sp-card" aria-labelledby="settings-accounts-heading">
      <div class="sp-card-header">
        <div class="sp-card-head-text">
          <h2 id="settings-accounts-heading" class="sp-card-title">
            Accounts and Invitations
          </h2>
          <p class="sp-card-subtitle">Invite additional members and manage account access.</p>
        </div>
      </div>

      <form class="alias-create-form" onSubmit={handleInvite}>
        <Field name="invite-email">
          <FieldLabel>Invite by email address</FieldLabel>
          <div class="alias-input-row">
            <InputGroup class="alias-input-group">
              <Input
                type="email"
                autocomplete="off"
                placeholder="person@example.com"
                required
                disabled={inviting()}
                value={inviteEmail()}
                onValueChange={setInviteEmail}
              />
            </InputGroup>
            <Button type="submit" data-variant="solid" disabled={inviting()}>
              <IconPlus />
              {inviting() ? "Creating…" : "Create invitation"}
            </Button>
          </div>
          <FieldDescription>New accounts require an invitation token to enroll.</FieldDescription>
        </Field>
        <Show when={inviteError()}>
          {(message) => (
            <div class="alert-error" role="alert">
              {message()}
            </div>
          )}
        </Show>
      </form>

      <Show when={invitation()}>
        {(invite) => (
          <div class="invite-token-box">
            <div class="settings-subheading" role="status">
              Invitation created for {invite().email}
            </div>
            <p class="security-copy">
              Copy the token before closing settings. The recipient can enter the token and their
              email under “Join with invite” on the sign-in page.
            </p>
            <div class="invite-token-row">
              <code class="invite-token-value">{invite().token}</code>
              <Button type="button" onClick={() => void copyInvitation(invite().token)}>
                <IconCopy />
                Copy token
              </Button>
            </div>
          </div>
        )}
      </Show>

      <div class="settings-list-section">
        <h3 class="settings-subheading">Registered accounts</h3>
        <Show when={accountError()}>
          {(message) => (
            <div class="alert-error" role="alert">
              {message()}
              <Button type="button" onClick={() => void loadAccounts()}>
                Refresh accounts
              </Button>
            </div>
          )}
        </Show>
        <Show when={loadingAccounts() && !accounts()}>
          <div class="pane-status" role="status">
            Loading accounts…
          </div>
        </Show>
        <Show when={accounts()}>
          {(loaded) => (
            <ul class="settings-alias-list">
              <For
                each={loaded()}
                fallback={<li class="settings-alias-row">No registered accounts.</li>}
              >
                {(account) => (
                  <li class={["settings-alias-row", { "is-disabled": account.disabled }]}>
                    <div class="settings-alias-info">
                      <span class="settings-alias-address" title={account.email}>
                        {account.email}
                      </span>
                      <Show when={account.id === 1}>
                        <span class="status-badge">Admin</span>
                      </Show>
                      <Show when={account.disabled}>
                        <span class="status-badge status-badge-muted">Disabled</span>
                      </Show>
                    </div>
                    <Show when={account.id !== 1}>
                      <Button
                        type="button"
                        aria-label={`${account.disabled ? "Reactivate" : "Disable"} ${account.email}`}
                        disabled={loadingAccounts() || accountBusy() !== undefined}
                        onClick={() => void handleSetAccountDisabled(account)}
                      >
                        {accountBusy() === account.id
                          ? "Updating…"
                          : account.disabled
                            ? "Reactivate"
                            : "Disable"}
                      </Button>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          )}
        </Show>
      </div>
    </section>
  );
}

export function PasskeySettings(props: {
  active: boolean;
  onNotify: SettingsDialogProps["onNotify"];
}) {
  const [passkeys, setPasskeys] = createSignal<PasskeyItem[]>();
  const [loading, setLoading] = createSignal(false);
  const [registering, setRegistering] = createSignal(false);
  const [deletingId, setDeletingId] = createSignal<string | null>(null);
  const [label, setLabel] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  const supported = browserSupportsWebAuthn();

  async function loadPasskeys() {
    if (loading()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getPasskeys();
      setPasskeys(res.passkeys);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load passkeys.");
    } finally {
      setLoading(false);
    }
  }

  createEffect(
    () => props.active,
    (active) => {
      if (active) void loadPasskeys();
    },
  );

  async function handleRegister(event: SubmitEvent) {
    event.preventDefault();
    if (registering() || !supported) return;
    setError(null);
    setRegistering(true);
    try {
      const options = await postPasskeyRegisterOptions();
      const attestation = await startRegistration({ optionsJSON: options });
      const result = await postPasskeyRegisterVerify({
        response: attestation,
        label: label().trim() || "Passkey",
      });
      setLabel("");
      setPasskeys((current) => [result.passkey, ...(current ?? [])]);
      props.onNotify("Passkey added", "success");
    } catch (err) {
      if (err instanceof Error && err.name === "NotAllowedError") {
        setError("Passkey registration was cancelled.");
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else if (
        /^\d{1,3}(\.\d{1,3}){3}$/.test(window.location.hostname) ||
        window.location.hostname.includes(":")
      ) {
        setError(
          "Passkeys require a domain name (open http://localhost:8787 instead of 127.0.0.1).",
        );
      } else {
        setError(err instanceof Error && err.message ? err.message : "Could not register passkey.");
      }
    } finally {
      setRegistering(false);
    }
  }

  async function handleDelete(item: PasskeyItem) {
    if (deletingId()) return;
    setDeletingId(item.id);
    setError(null);
    try {
      await deletePasskey(item.id);
      setPasskeys((current) => current?.filter((p) => p.id !== item.id));
      props.onNotify("Passkey removed", "success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not remove passkey.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section class="sp-card" aria-labelledby="settings-passkeys-heading">
      <div class="sp-card-header">
        <div class="sp-card-head-text">
          <h2 id="settings-passkeys-heading" class="sp-card-title">
            Passkeys
          </h2>
          <p class="sp-card-subtitle">
            Sign in with Touch ID, Face ID, or a hardware security key without entering a password
            or TOTP code.
          </p>
        </div>
      </div>

      <Show
        when={supported}
        fallback={<p class="security-copy">This browser does not support WebAuthn passkeys.</p>}
      >
        <form class="alias-create-form" onSubmit={handleRegister}>
          <Field name="passkey-label">
            <FieldLabel>Device name (optional)</FieldLabel>
            <div class="alias-input-row">
              <InputGroup class="alias-input-group">
                <Input
                  type="text"
                  placeholder="MacBook Pro Touch ID"
                  autocomplete="off"
                  disabled={registering()}
                  value={label()}
                  onValueChange={setLabel}
                />
              </InputGroup>
              <Button type="submit" data-variant="solid" disabled={registering()}>
                <IconPlus />
                {registering() ? "Registering…" : "Add passkey"}
              </Button>
            </div>
          </Field>
        </form>
      </Show>

      <Show when={error()}>
        {(msg) => (
          <div class="alert-error" role="alert">
            {msg()}
          </div>
        )}
      </Show>

      <div class="settings-list-section">
        <h3 class="settings-subheading">Registered passkeys</h3>
        <Show when={loading() && !passkeys()}>
          <div class="pane-status" role="status">
            Loading passkeys…
          </div>
        </Show>
        <Show when={passkeys()}>
          {(loaded) => (
            <ul class="settings-alias-list">
              <For
                each={loaded()}
                fallback={<li class="settings-alias-row">No passkeys registered yet.</li>}
              >
                {(item) => (
                  <li class="settings-alias-row">
                    <div class="settings-alias-info">
                      <span class="settings-alias-address">{item.label}</span>
                      <Show when={item.backedUp}>
                        <span class="alias-badge">Synced</span>
                      </Show>
                    </div>
                    <Button
                      type="button"
                      class="nc-btn-sm"
                      disabled={deletingId() !== null}
                      onClick={() => void handleDelete(item)}
                    >
                      {deletingId() === item.id ? "Removing…" : "Remove"}
                    </Button>
                  </li>
                )}
              </For>
            </ul>
          )}
        </Show>
      </div>
    </section>
  );
}

export function JmapTokenSettings(props: {
  active: boolean;
  userEmail?: string;
  onNotify: SettingsDialogProps["onNotify"];
}) {
  const [tokens, setTokens] = createSignal<AppTokenItem[]>();
  const [loading, setLoading] = createSignal(false);
  const [creating, setCreating] = createSignal(false);
  const [deletingId, setDeletingId] = createSignal<string | null>(null);
  const [name, setName] = createSignal("");
  const [createdToken, setCreatedToken] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const sessionUrl = () => resolveAppUrl("/.well-known/jmap");

  async function loadTokens() {
    if (loading()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getAppTokens();
      setTokens(res.tokens);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load JMAP tokens.");
    } finally {
      setLoading(false);
    }
  }

  createEffect(
    () => props.active,
    (active) => {
      if (active) {
        setCreatedToken(null);
        void loadTokens();
      }
    },
  );

  async function handleCreate(event: SubmitEvent) {
    event.preventDefault();
    if (creating()) return;
    const trimmed = name().trim();
    if (!trimmed) return;
    setError(null);
    setCreating(true);
    try {
      const res = await createAppToken(trimmed);
      setName("");
      setCreatedToken(res.token);
      setTokens((current) => [res.item, ...(current ?? [])]);
      props.onNotify("JMAP app token created", "success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create JMAP token.");
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(item: AppTokenItem) {
    if (deletingId()) return;
    setDeletingId(item.id);
    setError(null);
    try {
      await deleteAppToken(item.id);
      setTokens((current) => current?.filter((t) => t.id !== item.id));
      props.onNotify("JMAP app token revoked", "success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not revoke JMAP token.");
    } finally {
      setDeletingId(null);
    }
  }

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      props.onNotify(`${label} copied`, "success");
    } catch {
      props.onNotify(`Could not copy ${label.toLowerCase()}.`, "error");
    }
  }

  return (
    <section class="sp-card" aria-labelledby="settings-jmap-heading">
      <div class="sp-card-header">
        <div class="sp-card-head-text">
          <h2 id="settings-jmap-heading" class="sp-card-title">
            JMAP &amp; App Tokens
          </h2>
          <p class="sp-card-subtitle">
            Connect third-party JMAP clients (such as aerc, Twake Mail, or Ltt.rs) using Bearer or
            Basic auth.
          </p>
        </div>
      </div>

      <dl class="settings-kv" style={{ "margin-bottom": "1rem" }}>
        <div class="settings-kv-row">
          <dt>JMAP Session URL</dt>
          <dd class="mono">
            <span>{sessionUrl()}</span>
          </dd>
        </div>
        <div class="settings-kv-row">
          <dt>MCP Server URL</dt>
          <dd class="mono">
            <span>{resolveAppUrl("/mcp")}</span>
          </dd>
        </div>
        <Show when={props.userEmail}>
          <div class="settings-kv-row">
            <dt>Username</dt>
            <dd class="mono">{props.userEmail}</dd>
          </div>
        </Show>
      </dl>

      <div class="security-copy" style={{ "margin-bottom": "0.75rem" }}>
        App tokens authorize <code>/jmap/*</code> and <code>/mcp</code> only (not browser-session{" "}
        <code>/api/*</code> routes).{" "}
        <a
          href="https://github.com/wayjam/LitheMail/blob/main/docs/api.md"
          target="_blank"
          rel="noopener noreferrer"
        >
          View API docs
        </a>
      </div>

      <div class="invite-token-row" style={{ "margin-bottom": "1rem" }}>
        <code class="invite-token-value">
          {`curl -sS ${sessionUrl()} -H "Authorization: Bearer <YOUR_APP_TOKEN>"`}
        </code>
        <Button
          type="button"
          onClick={() =>
            void copyText(
              `curl -sS ${sessionUrl()} -H "Authorization: Bearer <YOUR_APP_TOKEN>"`,
              "curl command",
            )
          }
        >
          <IconCopy />
          Copy curl
        </Button>
      </div>

      <form class="alias-create-form" onSubmit={handleCreate}>
        <Field name="jmap-token-name">
          <FieldLabel>Create app token</FieldLabel>
          <div class="alias-input-row">
            <InputGroup class="alias-input-group">
              <Input
                type="text"
                placeholder="aerc on MacBook"
                autocomplete="off"
                required
                disabled={creating()}
                value={name()}
                onValueChange={setName}
              />
            </InputGroup>
            <Button type="submit" data-variant="solid" disabled={creating()}>
              <IconPlus />
              {creating() ? "Creating…" : "Create token"}
            </Button>
          </div>
        </Field>
      </form>

      <Show when={createdToken()}>
        {(token) => (
          <div class="invite-token-box">
            <div class="settings-subheading" role="status">
              Copy your new JMAP app token
            </div>
            <p class="security-copy">
              This token is shown only once. Use it as a Bearer token or as the password in Basic
              auth.
            </p>
            <div class="invite-token-row">
              <code class="invite-token-value">{token()}</code>
              <Button type="button" onClick={() => void copyText(token(), "Token")}>
                <IconCopy />
                Copy token
              </Button>
            </div>
          </div>
        )}
      </Show>

      <Show when={error()}>
        {(msg) => (
          <div class="alert-error" role="alert">
            {msg()}
          </div>
        )}
      </Show>

      <div class="settings-list-section">
        <h3 class="settings-subheading">Active app tokens</h3>
        <Show when={loading() && !tokens()}>
          <div class="pane-status" role="status">
            Loading app tokens…
          </div>
        </Show>
        <Show when={tokens()}>
          {(loaded) => (
            <ul class="settings-alias-list">
              <For
                each={loaded()}
                fallback={<li class="settings-alias-row">No JMAP app tokens created yet.</li>}
              >
                {(item) => (
                  <li class="settings-alias-row">
                    <div class="settings-alias-info">
                      <span class="settings-alias-address">{item.name}</span>
                      <span class="status-badge status-badge-muted mono">{item.tokenPrefix}…</span>
                    </div>
                    <Button
                      type="button"
                      class="nc-btn-sm"
                      disabled={deletingId() !== null}
                      onClick={() => void handleDelete(item)}
                    >
                      {deletingId() === item.id ? "Revoking…" : "Revoke"}
                    </Button>
                  </li>
                )}
              </For>
            </ul>
          )}
        </Show>
      </div>
    </section>
  );
}
