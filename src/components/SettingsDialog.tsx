import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { Button } from "@ui-sdk/solid/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/solid/checkbox";
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/solid/field";
import { Input, InputGroup } from "@ui-sdk/solid/input";
import {
  PasswordInput,
  PasswordInputControl,
  PasswordInputToggle,
} from "@ui-sdk/solid/password-input";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/solid/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/solid/select";
import { Switch, SwitchThumb } from "@ui-sdk/solid/switch";
import { For, Show, createEffect, createMemo, createSignal, onSettled } from "solid-js";
import {
  ApiError,
  createAddress,
  createAppToken,
  createInvitation,
  createRule,
  deleteAppToken,
  deletePasskey,
  deleteRule,
  getAccounts,
  getAdminStatus,
  getAppTokens,
  getCfStatus,
  getNotificationDeliveries,
  getNotifications,
  getPasskeys,
  getRules,
  importEmlFiles,
  postPasskeyRegisterOptions,
  postPasskeyRegisterVerify,
  setAccountDisabled,
  setAddressEnabled,
  setCatchAllEnabled,
  setDefaultAddress,
  setTempPurgePolicy,
  syncCfDomain,
  testNotificationChannel,
  testRuleWebhook,
  updateAddressMeta,
  updateNotificationChannel,
  updateRule,
} from "../api";
import { resolveAppUrl } from "../format";
import {
  type BodyFormatPreference,
  bodyFormatPreference,
  browserNotifications,
  setBodyFormatPreference,
  setBrowserNotifications,
  setThreadView,
  setTitleFlashOnNew,
  setTitleUnreadBadge,
  supportsBrowserNotifications,
  threadView,
  titleFlashOnNew,
  titleUnreadBadge,
} from "../preferences";
import { siteName } from "../site";
import { type ThemePreference, setThemePreference, themePreference } from "../theme";
import type {
  AccountSummary,
  AddressItem,
  AdminStatusResponse,
  AppTokenItem,
  CfDomainStatus,
  DeliveryOutcome,
  MailRule,
  NotificationChannel,
  NotificationDelivery,
  NotificationKind,
  NotificationMode,
  NotificationUpdatePayload,
  PasskeyItem,
  RuleAction,
  RuleMatchField,
  RuleMatchOperator,
  SettingsTab,
} from "../types";
import {
  IconBack,
  IconBell,
  IconBrand,
  IconChannels,
  IconCheck,
  IconCheckCircle,
  IconChevronDown,
  IconChevronUp,
  IconClock,
  IconCopy,
  IconEye,
  IconEyeOff,
  IconHelpCircle,
  IconInbox,
  IconInfo,
  IconLogout,
  IconMail,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSent,
  IconSettings,
  IconShield,
  IconSlashCircle,
  IconTerminal,
  IconUpload,
  IconWebhook,
  IconXCircle,
} from "./Icons";

export interface SettingsDialogProps {
  open: boolean;
  initialTab: SettingsTab;
  addresses: AddressItem[];
  domain: string;
  domains?: string[];
  catchAllEnabled?: boolean;
  tempAutoPurge?: boolean;
  tempPurgeGraceSeconds?: number;
  isAdmin: boolean;
  userEmail?: string;
  recoveryCodesRemaining?: number;
  onOpenChange: (open: boolean) => void;
  onTabChange?: (tab: SettingsTab) => void;
  onAddressesChanged: () => Promise<void>;
  onLogout: () => Promise<void>;
  onNotify: (message: string, kind?: "success" | "error") => void;
}

interface ChannelMeta {
  kind: NotificationKind;
  name: string;
  shortSummary: string;
  summary: string;
  hasUrl: boolean;
  urlRequired: boolean;
  urlLabel: string;
  urlPlaceholder: string;
  hasTopic: boolean;
  topicPlaceholder?: string;
  hasChatId: boolean;
  secretLabel: string;
  secretPlaceholder: string;
  secretRequired: boolean;
}

const CHANNEL_SPECS: readonly ChannelMeta[] = [
  {
    kind: "webhook",
    name: "Webhook",
    shortSummary: "POST to your endpoint when a new email arrives.",
    summary: "POST JSON event payloads to your HTTPS endpoint, optionally signed with HMAC.",
    hasUrl: true,
    urlRequired: true,
    urlLabel: "Webhook HTTPS URL",
    urlPlaceholder: "https://hooks.example.com/mailworker",
    hasTopic: false,
    hasChatId: false,
    secretLabel: "HMAC signing secret (optional)",
    secretPlaceholder: "Enter new signing secret",
    secretRequired: false,
  },
  {
    kind: "telegram",
    name: "Telegram",
    shortSummary: "Send notifications to a Telegram bot or chat.",
    summary: "Send new-mail alerts through a Telegram bot to a specific chat ID.",
    hasUrl: false,
    urlRequired: false,
    urlLabel: "",
    urlPlaceholder: "",
    hasTopic: false,
    hasChatId: true,
    secretLabel: "Bot token",
    secretPlaceholder: "123456:ABC-DEF…",
    secretRequired: true,
  },
  {
    kind: "ntfy",
    name: "ntfy",
    shortSummary: "Push notifications via an ntfy server.",
    summary: "Push notifications to an ntfy topic over HTTPS with optional bearer token.",
    hasUrl: true,
    urlRequired: false,
    urlLabel: "ntfy server URL (optional, defaults to https://ntfy.sh)",
    urlPlaceholder: "https://ntfy.sh",
    hasTopic: true,
    topicPlaceholder: "private-mailbox-alerts",
    hasChatId: false,
    secretLabel: "Access token (optional)",
    secretPlaceholder: "tk_…",
    secretRequired: false,
  },
  {
    kind: "bark",
    name: "Bark",
    shortSummary: "Push to your iOS device using Bark.",
    summary: "Push iOS alerts via a Bark HTTPS server and your private device key.",
    hasUrl: true,
    urlRequired: false,
    urlLabel: "Bark server URL (optional, defaults to https://api.day.app)",
    urlPlaceholder: "https://api.day.app",
    hasTopic: false,
    hasChatId: false,
    secretLabel: "Device key",
    secretPlaceholder: "Enter Bark device key",
    secretRequired: true,
  },
];

function ChannelBrandIcon(props: { kind: NotificationKind; class?: string }) {
  switch (props.kind) {
    case "webhook":
      return <IconWebhook class={props.class} />;
    case "telegram":
      return <IconSent class={props.class} />;
    case "ntfy":
      return <IconTerminal class={props.class} />;
    case "bark":
      return <IconBell class={props.class} />;
  }
}

function isChannelConfigured(spec: ChannelMeta, channel: NotificationChannel): boolean {
  if (spec.kind === "webhook") return Boolean(channel.url);
  if (spec.kind === "telegram") return Boolean(channel.chatId && channel.hasSecret);
  if (spec.kind === "ntfy") return Boolean(channel.topic);
  if (spec.kind === "bark") return Boolean(channel.hasSecret);
  return false;
}

function formatDeliveryTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function DeliveryStatusBadge(props: { delivery: NotificationDelivery }) {
  const outcome = (): DeliveryOutcome => props.delivery.outcome;
  const label = () => {
    switch (outcome()) {
      case "sent":
        return "Success";
      case "retrying":
        return "Retry scheduled";
      case "failed":
        return props.delivery.httpStatus ? `Failed (HTTP ${props.delivery.httpStatus})` : "Failed";
      case "unknown":
        return "Unknown";
      case "cancelled":
        return "Canceled";
    }
  };
  const dotClass = () => {
    switch (outcome()) {
      case "sent":
        return "status-dot-green";
      case "retrying":
        return "status-dot-amber";
      case "failed":
        return "status-dot-red";
      default:
        return "status-dot-muted";
    }
  };
  return (
    <span class={`delivery-pill delivery-pill-${outcome()}`} title={props.delivery.statusLabel}>
      <span class={`status-dot ${dotClass()}`} aria-hidden="true" />
      <span>{label()}</span>
    </span>
  );
}

interface ChannelRowProps {
  spec: ChannelMeta;
  channel: NotificationChannel;
  address: string;
  aliasDisabled: boolean;
  pending: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  onPendingChange: (pending: boolean) => void;
  lastStatus?: string;
  onChanged: (address: string, kind: NotificationKind, action: "save" | "test") => Promise<void>;
  onNotify: (message: string, kind?: "success" | "error") => void;
}

function NotificationChannelRow(props: ChannelRowProps) {
  const [mode, setMode] = createSignal<NotificationMode>("inherit");
  const [enabled, setEnabled] = createSignal(false);
  const [url, setUrl] = createSignal("");
  const [topic, setTopic] = createSignal("");
  const [chatId, setChatId] = createSignal("");
  const [secret, setSecret] = createSignal("");
  const [clearSecret, setClearSecret] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [testing, setTesting] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const editingConfiguration = createMemo(() => !props.address || mode() === "override");
  const hasStoredSecret = () =>
    props.channel.hasSecret && (!props.address || props.channel.source === "alias");
  const formDisabled = createMemo(() => props.pending || props.aliasDisabled);
  const configured = createMemo(() => isChannelConfigured(props.spec, props.channel));
  const testDisabled = createMemo(
    () =>
      formDisabled() ||
      !configured() ||
      (Boolean(props.address) && (mode() === "off" || mode() !== props.channel.mode)),
  );

  createEffect(
    () => props.channel,
    (ch) => {
      const savedMode = ch.mode ?? "inherit";
      const hasScopedFields = !props.address || ch.source === "alias";
      setMode(savedMode);
      setEnabled(props.address && savedMode !== "override" ? true : ch.enabled);
      setUrl(hasScopedFields ? (ch.url ?? "") : "");
      setTopic(hasScopedFields ? (ch.topic ?? "") : "");
      setChatId(hasScopedFields ? (ch.chatId ?? "") : "");
      setSecret("");
      setClearSecret(false);
      setError(null);
    },
  );

  async function handleSave(event: SubmitEvent) {
    event.preventDefault();
    if (formDisabled()) return;
    setError(null);

    const address = props.address;
    const kind = props.spec.kind;
    const payload: NotificationUpdatePayload = address ? { mode: mode() } : {};
    if (editingConfiguration()) {
      payload.enabled = enabled();
      if (props.spec.hasUrl) payload.url = url().trim();
      if (props.spec.hasTopic) payload.topic = topic().trim();
      if (props.spec.hasChatId) payload.chatId = chatId().trim();

      const credential = secret().trim();
      if (
        enabled() &&
        props.spec.secretRequired &&
        !credential &&
        (!hasStoredSecret() || clearSecret())
      ) {
        setError(`Enter a ${props.spec.secretLabel.toLowerCase()} to enable ${props.spec.name}.`);
        return;
      }
      if (clearSecret()) payload.secret = "";
      else if (credential) payload.secret = credential;
    }

    setSaving(true);
    props.onPendingChange(true);
    try {
      await updateNotificationChannel(kind, payload, address);
      setSecret("");
      setClearSecret(false);
      await props.onChanged(address, kind, "save");
      props.onNotify(
        `${props.spec.name} settings saved${address ? ` for ${address}` : ""}`,
        "success",
      );
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : `Could not save ${props.spec.name} settings.`;
      setError(message);
      props.onNotify(message, "error");
    } finally {
      setSaving(false);
      props.onPendingChange(false);
    }
  }

  async function handleTest() {
    if (testDisabled()) return;
    const address = props.address;
    const kind = props.spec.kind;
    setError(null);
    setTesting(true);
    props.onPendingChange(true);
    try {
      await testNotificationChannel(kind, address);
      props.onNotify(
        `${props.spec.name} test notification delivered${address ? ` for ${address}` : ""}`,
        "success",
      );
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : `${props.spec.name} test notification failed.`;
      setError(message);
      props.onNotify(message, "error");
    } finally {
      await props.onChanged(address, kind, "test");
      setTesting(false);
      props.onPendingChange(false);
    }
  }

  const stateBadgeLabel = () => {
    if (props.address && props.channel.mode === "off") return "Off";
    return props.channel.enabled ? "Enabled" : "Disabled";
  };

  return (
    <div class={["nc-row-wrap", { "is-expanded": props.expanded }]}>
      <div class="nc-row-summary">
        <div class={`nc-row-icon nc-icon-${props.spec.kind}`} aria-hidden="true">
          <ChannelBrandIcon kind={props.spec.kind} />
        </div>
        <div class="nc-row-info">
          <div class="nc-row-title-line">
            <span class="nc-row-name">{props.spec.name}</span>
            <span class={["nc-state-pill", props.channel.enabled ? "is-on" : "is-off"]}>
              <span
                class={[
                  "status-dot",
                  props.channel.enabled ? "status-dot-green" : "status-dot-muted",
                ]}
                aria-hidden="true"
              />
              <span>{stateBadgeLabel()}</span>
            </span>
            <Show when={props.address && props.channel.mode === "inherit"}>
              <span class="nc-scope-pill">Inherited</span>
            </Show>
            <Show when={props.address && props.channel.mode === "override"}>
              <span class="nc-scope-pill is-override">Override</span>
            </Show>
          </div>
          <p class="nc-row-desc">{props.spec.shortSummary}</p>
        </div>
        <div class="nc-row-right">
          <span class={["nc-config-state", configured() ? "is-configured" : "is-unconfigured"]}>
            <span>{configured() ? "Configured" : "Not configured"}</span>
          </span>
          <div class="nc-row-buttons">
            <Show when={configured()}>
              <Button
                type="button"
                class="nc-btn-sm"
                onClick={handleTest}
                disabled={testDisabled()}
              >
                <IconPlay />
                {testing() ? "Testing…" : "Test"}
              </Button>
            </Show>
            <Button
              type="button"
              class="nc-btn-sm"
              onClick={() => props.onToggleExpand()}
              aria-expanded={props.expanded ? "true" : "false"}
            >
              {props.expanded ? "Close" : "Edit"}
            </Button>
          </div>
        </div>
      </div>

      <Show when={props.expanded}>
        <form class="nc-row-editor" onSubmit={handleSave}>
          <div class="nc-editor-top">
            <p class="nc-editor-summary">{props.spec.summary}</p>
            <Show when={!props.address}>
              <label class="channel-toggle">
                <span>{enabled() ? "Enabled" : "Off"}</span>
                <Switch
                  checked={enabled()}
                  disabled={formDisabled()}
                  onCheckedChange={(next) => setEnabled(next)}
                  aria-label={`Enable ${props.spec.name} notifications`}
                >
                  <SwitchThumb />
                </Switch>
              </label>
            </Show>
          </div>

          <Show when={props.address}>
            <div class="channel-mode-bar">
              <SegmentedControl<NotificationMode>
                value={mode()}
                disabled={formDisabled()}
                aria-label={`${props.spec.name} notification mode for ${props.address}`}
                onValueChange={(next) => {
                  if (next) setMode(next);
                  setError(null);
                }}
              >
                <SegmentedControlIndicator />
                <SegmentedControlItem value="inherit">Inherit</SegmentedControlItem>
                <SegmentedControlItem value="override">Override</SegmentedControlItem>
                <SegmentedControlItem value="off">Off</SegmentedControlItem>
              </SegmentedControl>
              <Show when={mode() === "override" && !props.aliasDisabled}>
                <label class="channel-toggle">
                  <span>{enabled() ? "Enabled" : "Disabled"}</span>
                  <Switch
                    checked={enabled()}
                    disabled={formDisabled()}
                    onCheckedChange={(next) => setEnabled(next)}
                    aria-label={`Enable ${props.spec.name} override`}
                  >
                    <SwitchThumb />
                  </Switch>
                </label>
              </Show>
            </div>
            <Show when={mode() === "inherit"}>
              <div class="channel-inherited-note">
                {props.channel.source === "account"
                  ? props.aliasDisabled
                    ? "Using account defaults."
                    : `Using account defaults. This channel is ${props.channel.enabled ? "enabled" : "off"}.`
                  : "Save to use account defaults for this alias."}
              </div>
            </Show>
            <Show when={mode() === "off"}>
              <div class="channel-inherited-note">
                This alias receives no {props.spec.name} notifications in Off mode.
              </div>
            </Show>
          </Show>

          <Show when={props.lastStatus}>
            {(status) => (
              <div class="channel-status">
                <span class="channel-status-label">Last delivery</span>
                <span class="channel-status-value">{status()}</span>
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

          <Show when={editingConfiguration()}>
            <div class="channel-fields">
              <Show when={props.spec.hasUrl}>
                <Field name={`${props.spec.kind}-url`}>
                  <FieldLabel>{props.spec.urlLabel}</FieldLabel>
                  <Input
                    type="url"
                    placeholder={props.spec.urlPlaceholder}
                    required={enabled() && props.spec.urlRequired}
                    disabled={formDisabled()}
                    value={url()}
                    onValueChange={(next) => setUrl(next)}
                  />
                </Field>
              </Show>

              <Show when={props.spec.hasTopic}>
                <Field name={`${props.spec.kind}-topic`}>
                  <FieldLabel>Topic</FieldLabel>
                  <Input
                    type="text"
                    placeholder={props.spec.topicPlaceholder}
                    required={enabled()}
                    disabled={formDisabled()}
                    value={topic()}
                    onValueChange={(next) => setTopic(next)}
                  />
                </Field>
              </Show>

              <Show when={props.spec.hasChatId}>
                <Field name={`${props.spec.kind}-chatId`}>
                  <FieldLabel>Chat ID</FieldLabel>
                  <Input
                    type="text"
                    placeholder="-1001234567890"
                    required={enabled()}
                    disabled={formDisabled()}
                    value={chatId()}
                    onValueChange={(next) => setChatId(next)}
                  />
                </Field>
              </Show>

              <Field name={`${props.spec.kind}-secret`}>
                <div class="secret-label-row">
                  <FieldLabel>{props.spec.secretLabel}</FieldLabel>
                  <span class={["secret-pill", { stored: hasStoredSecret() }]}>
                    {hasStoredSecret() ? "Secret stored" : "Not set"}
                  </span>
                </div>
                <PasswordInput
                  value={secret()}
                  onValueChange={setSecret}
                  autoComplete="off"
                  disabled={formDisabled() || clearSecret()}
                  required={enabled() && props.spec.secretRequired && !hasStoredSecret()}
                >
                  <PasswordInputControl
                    placeholder={
                      hasStoredSecret()
                        ? "Leave blank to keep stored secret"
                        : props.spec.secretPlaceholder
                    }
                  />
                  <PasswordInputToggle aria-label={`Show ${props.spec.name} secret`}>
                    {(state) => (state.visible ? <IconEyeOff /> : <IconEye />)}
                  </PasswordInputToggle>
                </PasswordInput>
                <FieldDescription>
                  Secrets are encrypted at rest and never returned to the browser.
                </FieldDescription>
              </Field>

              <Show when={hasStoredSecret()}>
                <label class="clear-secret-row">
                  <Checkbox
                    checked={clearSecret()}
                    disabled={formDisabled()}
                    onCheckedChange={(next) => {
                      const checked = next === true;
                      setClearSecret(checked);
                      if (checked) setSecret("");
                    }}
                  >
                    <CheckboxIndicator>
                      <IconCheck />
                    </CheckboxIndicator>
                  </Checkbox>
                  <span>Remove stored secret on save</span>
                </label>
              </Show>
            </div>
          </Show>

          <div class="channel-actions">
            <Button type="button" onClick={handleTest} disabled={testDisabled()}>
              {testing() ? "Testing…" : "Send test"}
            </Button>
            <Button type="submit" data-variant="solid" disabled={formDisabled()}>
              {saving() ? "Saving…" : "Save channel"}
            </Button>
          </div>
        </form>
      </Show>
    </div>
  );
}

function AccountAdministration(props: {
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

interface ScopedNotificationChannels {
  address: string;
  channels: { channel: NotificationChannel; lastStatus?: string }[];
}

function PasskeySettings(props: { active: boolean; onNotify: SettingsDialogProps["onNotify"] }) {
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

function JmapTokenSettings(props: {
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

function MailRulesSettings(props: { active: boolean; onNotify: SettingsDialogProps["onNotify"] }) {
  const [rules, setRules] = createSignal<MailRule[]>();
  const [loading, setLoading] = createSignal(false);
  const [creating, setCreating] = createSignal(false);
  const [busyId, setBusyId] = createSignal<string | null>(null);
  const [testingId, setTestingId] = createSignal<string | null>(null);
  const [name, setName] = createSignal("");
  const [matchField, setMatchField] = createSignal<RuleMatchField>("from");
  const [matchOperator, setMatchOperator] = createSignal<RuleMatchOperator>("contains");
  const [matchValue, setMatchValue] = createSignal("");
  const [action, setAction] = createSignal<RuleAction>("skip_notify");
  const [webhookUrl, setWebhookUrl] = createSignal("");
  const [webhookSecret, setWebhookSecret] = createSignal("");
  const [webhookIncludeBody, setWebhookIncludeBody] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);

  async function loadRules() {
    if (loading()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getRules();
      setRules(res.rules);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load rules.");
    } finally {
      setLoading(false);
    }
  }

  createEffect(
    () => props.active,
    (active) => {
      if (active) void loadRules();
    },
  );

  async function handleCreate(event: SubmitEvent) {
    event.preventDefault();
    if (creating()) return;
    setError(null);
    setCreating(true);
    try {
      const isWebhook = action() === "webhook";
      const res = await createRule({
        name: name().trim(),
        matchField: matchField(),
        matchOperator: matchOperator(),
        matchValue: matchValue().trim(),
        action: action(),
        ...(isWebhook
          ? {
              webhookUrl: webhookUrl().trim(),
              webhookSecret: webhookSecret().trim() || undefined,
              webhookIncludeBody: webhookIncludeBody(),
            }
          : {}),
      });
      setName("");
      setMatchValue("");
      setWebhookUrl("");
      setWebhookSecret("");
      setWebhookIncludeBody(true);
      setRules((cur) => [...(cur ?? []), res.rule]);
      props.onNotify("Rule created", "success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create rule.");
    } finally {
      setCreating(false);
    }
  }

  async function handleToggle(rule: MailRule) {
    if (busyId()) return;
    setBusyId(rule.id);
    try {
      const res = await updateRule(rule.id, { enabled: !rule.enabled });
      setRules((cur) => cur?.map((r) => (r.id === rule.id ? res.rule : r)));
    } catch (err) {
      props.onNotify(err instanceof ApiError ? err.message : "Could not update rule.", "error");
    } finally {
      setBusyId(null);
    }
  }

  async function handleTest(rule: MailRule) {
    if (testingId()) return;
    setTestingId(rule.id);
    try {
      const res = await testRuleWebhook(rule.id);
      props.onNotify(
        `Webhook test delivered${res.status ? ` (HTTP ${res.status})` : ""}`,
        "success",
      );
    } catch (err) {
      props.onNotify(err instanceof ApiError ? err.message : "Webhook test failed.", "error");
    } finally {
      setTestingId(null);
    }
  }

  async function handleDelete(rule: MailRule) {
    if (busyId()) return;
    setBusyId(rule.id);
    try {
      await deleteRule(rule.id);
      setRules((cur) => cur?.filter((r) => r.id !== rule.id));
      props.onNotify("Rule deleted", "success");
    } catch (err) {
      props.onNotify(err instanceof ApiError ? err.message : "Could not delete rule.", "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section class="sp-card" aria-labelledby="settings-rules-heading">
      <div class="sp-card-header">
        <div class="sp-card-head-text">
          <h2 id="settings-rules-heading" class="sp-card-title">
            Inbound Routing Rules
          </h2>
          <p class="sp-card-subtitle">
            Automatically mute notifications, mark read, archive, trash, reject, or trigger an
            external Webhook on incoming mail.
          </p>
        </div>
      </div>

      <form class="alias-create-form" onSubmit={handleCreate}>
        <div class="channel-fields">
          <Field name="rule-name">
            <FieldLabel>Rule name</FieldLabel>
            <Input
              type="text"
              placeholder="Forward receipts to automation"
              required
              disabled={creating()}
              value={name()}
              onValueChange={setName}
            />
          </Field>
          <div style={{ display: "grid", "grid-template-columns": "1fr 1fr 2fr", gap: "8px" }}>
            <select
              class="alias-domain-select"
              value={matchField()}
              onChange={(e) => {
                const next = e.currentTarget.value as RuleMatchField;
                setMatchField(next);
                if (next === "is_bulk") {
                  setMatchOperator("equals");
                  if (matchValue() !== "true" && matchValue() !== "false") setMatchValue("true");
                }
              }}
            >
              <option value="from">From</option>
              <option value="domain">Sender domain</option>
              <option value="subject">Subject</option>
              <option value="to">Recipient alias</option>
              <option value="is_bulk">Bulk / Newsletter</option>
            </select>
            <Show
              when={matchField() === "is_bulk"}
              fallback={
                <>
                  <select
                    class="alias-domain-select"
                    value={matchOperator()}
                    onChange={(e) => setMatchOperator(e.currentTarget.value as RuleMatchOperator)}
                  >
                    <option value="contains">contains</option>
                    <option value="equals">equals</option>
                    <option value="ends_with">ends with</option>
                  </select>
                  <Input
                    type="text"
                    placeholder="newsletter@example.com"
                    required
                    disabled={creating()}
                    value={matchValue()}
                    onValueChange={setMatchValue}
                  />
                </>
              }
            >
              <select class="alias-domain-select" value="equals" disabled>
                <option value="equals">is</option>
              </select>
              <select
                class="alias-domain-select"
                value={matchValue() === "false" ? "false" : "true"}
                onChange={(e) => setMatchValue(e.currentTarget.value)}
                disabled={creating()}
              >
                <option value="true">Bulk / Newsletter (headers)</option>
                <option value="false">Personal / Non-bulk</option>
              </select>
            </Show>
          </div>
          <div class="alias-input-row">
            <select
              class="alias-domain-select"
              value={action()}
              onChange={(e) => setAction(e.currentTarget.value as RuleAction)}
            >
              <option value="skip_notify">Skip notifications</option>
              <option value="mark_read">Mark as read (no notify)</option>
              <option value="archive">Move to Archive</option>
              <option value="trash">Move to Trash</option>
              <option value="reject">Reject at SMTP</option>
              <option value="webhook">Trigger Webhook (POST)</option>
            </select>
            <Button type="submit" data-variant="solid" disabled={creating()}>
              <IconPlus />
              {creating() ? "Adding…" : "Add rule"}
            </Button>
          </div>

          <Show when={action() === "webhook"}>
            <Field name="rule-webhook-url">
              <FieldLabel>Webhook HTTPS URL</FieldLabel>
              <Input
                type="url"
                placeholder="https://hooks.example.com/mailworker"
                required
                disabled={creating()}
                value={webhookUrl()}
                onValueChange={setWebhookUrl}
              />
            </Field>
            <Field name="rule-webhook-secret">
              <FieldLabel>HMAC signing secret (optional)</FieldLabel>
              <PasswordInput
                value={webhookSecret()}
                onValueChange={setWebhookSecret}
                autoComplete="off"
                disabled={creating()}
              >
                <PasswordInputControl placeholder="Signed via X-Mailworker-Signature" />
                <PasswordInputToggle aria-label="Show webhook secret">
                  {(state) => (state.visible ? <IconEyeOff /> : <IconEye />)}
                </PasswordInputToggle>
              </PasswordInput>
            </Field>
            <label class="clear-secret-row">
              <Checkbox
                checked={webhookIncludeBody()}
                disabled={creating()}
                onCheckedChange={(next) => setWebhookIncludeBody(next === true)}
              >
                <CheckboxIndicator>
                  <IconCheck />
                </CheckboxIndicator>
              </Checkbox>
              <span>Include full email body (text &amp; HTML) in webhook payload</span>
            </label>
          </Show>
        </div>
      </form>

      <Show when={error()}>
        {(msg) => (
          <div class="alert-error" role="alert">
            {msg()}
          </div>
        )}
      </Show>

      <div class="settings-list-section">
        <h3 class="settings-subheading">Active rules</h3>
        <Show when={loading() && !rules()}>
          <div class="pane-status" role="status">
            Loading rules…
          </div>
        </Show>
        <Show when={rules()}>
          {(loaded) => (
            <ul class="settings-alias-list">
              <For
                each={loaded()}
                fallback={<li class="settings-alias-row">No inbound rules configured yet.</li>}
              >
                {(rule) => (
                  <li class={["settings-alias-row", { "is-disabled": !rule.enabled }]}>
                    <div class="settings-alias-info">
                      <span class="settings-alias-address">{rule.name}</span>
                      <span class="status-badge status-badge-muted">
                        {rule.matchField} {rule.matchOperator} “{rule.matchValue}” → {rule.action}
                        {rule.action === "webhook" && rule.webhookUrl
                          ? ` (${rule.webhookUrl})`
                          : ""}
                      </span>
                    </div>
                    <div class="settings-row-actions">
                      <Show when={rule.action === "webhook" && rule.webhookUrl}>
                        <Button
                          type="button"
                          class="nc-btn-sm"
                          disabled={testingId() !== null}
                          onClick={() => void handleTest(rule)}
                        >
                          <IconPlay />
                          {testingId() === rule.id ? "Testing…" : "Test"}
                        </Button>
                      </Show>
                      <Button
                        type="button"
                        class="nc-btn-sm"
                        disabled={busyId() !== null}
                        onClick={() => void handleToggle(rule)}
                      >
                        {rule.enabled ? "Disable" : "Enable"}
                      </Button>
                      <Button
                        type="button"
                        class="nc-btn-sm"
                        disabled={busyId() !== null}
                        onClick={() => void handleDelete(rule)}
                      >
                        Delete
                      </Button>
                    </div>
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

function ImportEmlCard(props: { onNotify: SettingsDialogProps["onNotify"] }) {
  const [importing, setImporting] = createSignal(false);
  const [dragging, setDragging] = createSignal(false);
  const [folder, setFolder] = createSignal<"inbox" | "archive">("inbox");
  let fileInputRef: HTMLInputElement | undefined;

  async function importFiles(files: File[]) {
    const valid = files.filter(
      (file) => file.name.toLowerCase().endsWith(".eml") || file.type === "message/rfc822",
    );
    const batch = (valid.length > 0 ? valid : files).slice(0, 20);
    if (!batch.length || importing()) return;
    setImporting(true);
    try {
      const res = await importEmlFiles(batch, folder());
      props.onNotify(`Imported ${res.imported} message${res.imported === 1 ? "" : "s"}`, "success");
    } catch (err) {
      props.onNotify(
        err instanceof ApiError ? err.message : "Could not import .eml files.",
        "error",
      );
    } finally {
      setImporting(false);
      if (fileInputRef) fileInputRef.value = "";
    }
  }

  function handleFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    void importFiles(Array.from(input.files ?? []));
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    if (importing()) return;
    const files = Array.from(event.dataTransfer?.files ?? []);
    void importFiles(files);
  }

  return (
    <section class="sp-card" aria-labelledby="import-eml-heading">
      <div class="sp-card-header sp-card-header-between">
        <div class="sp-card-head-text">
          <h2 id="import-eml-heading" class="sp-card-title">
            Import .eml Messages
          </h2>
          <p class="sp-card-subtitle">Upload up to 20 standard .eml files into your mailbox.</p>
        </div>
        <SegmentedControl<"inbox" | "archive">
          value={folder()}
          disabled={importing()}
          aria-label="Import destination folder"
          onValueChange={(next) => {
            if (next) setFolder(next);
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="inbox">Inbox</SegmentedControlItem>
          <SegmentedControlItem value="archive">Archive</SegmentedControlItem>
        </SegmentedControl>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        class="sr-only"
        accept=".eml,message/rfc822"
        multiple
        disabled={importing()}
        onChange={handleFileChange}
      />
      <button
        type="button"
        class={["eml-dropzone", { "is-dragging": dragging(), "is-busy": importing() }]}
        disabled={importing()}
        onClick={() => fileInputRef?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          if (!importing()) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <span class="eml-dropzone-icon" aria-hidden="true">
          <IconUpload />
        </span>
        <span class="eml-dropzone-copy">
          <span class="eml-dropzone-title">
            <Show
              when={!importing()}
              fallback={`Importing into ${folder() === "archive" ? "Archive" : "Inbox"}…`}
            >
              <span class="desktop-only">Drop .eml files here, or click to choose</span>
              <span class="mobile-only">Tap to choose .eml files</span>
            </Show>
          </span>
          <span class="eml-dropzone-hint">RFC 822 (.eml) · Up to 20 files per batch</span>
        </span>
      </button>
    </section>
  );
}

function CloudflareRoutingCard(props: {
  active: boolean;
  onNotify: SettingsDialogProps["onNotify"];
}) {
  const [configured, setConfigured] = createSignal<boolean | null>(null);
  const [domains, setDomains] = createSignal<CfDomainStatus[]>([]);
  const [syncing, setSyncing] = createSignal<string | null>(null);

  async function loadStatus() {
    try {
      const res = await getCfStatus();
      setConfigured(res.configured);
      if (res.configured) setDomains(res.domains as CfDomainStatus[]);
    } catch {
      setConfigured(false);
    }
  }

  createEffect(
    () => props.active,
    (active) => {
      if (active) void loadStatus();
    },
  );

  async function handleSync(domain: string) {
    if (syncing()) return;
    setSyncing(domain);
    try {
      await syncCfDomain(domain);
      props.onNotify(`Synced Cloudflare Email Routing for ${domain}`, "success");
      await loadStatus();
    } catch (err) {
      props.onNotify(
        err instanceof ApiError ? err.message : "Could not sync Cloudflare routing.",
        "error",
      );
    } finally {
      setSyncing(null);
    }
  }

  return (
    <section class="sp-card" aria-labelledby="cf-routing-heading">
      <div class="sp-card-header">
        <div class="sp-card-head-text">
          <h2 id="cf-routing-heading" class="sp-card-title">
            Cloudflare Email Routing
          </h2>
          <p class="sp-card-subtitle">
            Optional automatic verification &amp; catch-all sync when CF_API_TOKEN is configured.
          </p>
        </div>
      </div>
      <Show
        when={configured()}
        fallback={
          <p class="security-copy">
            Set the optional <code>CF_API_TOKEN</code> Worker secret to verify and sync Cloudflare
            Email Routing automatically.
          </p>
        }
      >
        <ul class="settings-alias-list">
          <For each={domains()}>
            {(item) => (
              <li class="settings-alias-row">
                <div class="settings-alias-info">
                  <span class="settings-alias-address">{item.domain}</span>
                  <span class="status-badge status-badge-muted">
                    {item.catchAllActive
                      ? "Catch-all active"
                      : item.emailRoutingEnabled
                        ? "Routing enabled"
                        : "Not synced"}
                  </span>
                </div>
                <Button
                  type="button"
                  class="nc-btn-sm"
                  disabled={syncing() !== null}
                  onClick={() => void handleSync(item.domain)}
                >
                  {syncing() === item.domain ? "Syncing…" : "Sync catch-all"}
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  );
}

function SystemReadinessCard(props: {
  active: boolean;
  onNotify: SettingsDialogProps["onNotify"];
}) {
  const [status, setStatus] = createSignal<AdminStatusResponse | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  async function loadStatus() {
    if (loading()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getAdminStatus();
      setStatus(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load system status.");
    } finally {
      setLoading(false);
    }
  }

  createEffect(
    () => props.active,
    (active) => {
      if (active) void loadStatus();
    },
  );

  const outboundLabel = (outbound: AdminStatusResponse["outbound"]) => {
    const provider =
      outbound.provider === "resend"
        ? "Resend"
        : outbound.provider === "cloudflare"
          ? "Cloudflare Email"
          : "None";
    const parts = [provider];
    if (outbound.perDomainCount > 0) {
      parts.push(
        `${outbound.perDomainCount} domain override${outbound.perDomainCount === 1 ? "" : "s"}`,
      );
    }
    if (outbound.webhookConfigured) {
      parts.push("Webhook active");
    }
    return parts.join(" · ");
  };

  const realtimeLabel = (realtime: AdminStatusResponse["realtime"]) => {
    if (!realtime.enabled || realtime.transport === "none") return "Polling";
    return realtime.transport === "ws" ? "WebSocket" : "SSE";
  };

  return (
    <section class="sp-card" aria-labelledby="system-readiness-heading">
      <div class="sp-card-header sp-card-header-between">
        <div class="sp-card-head-text">
          <h2 id="system-readiness-heading" class="sp-card-title">
            System Readiness
          </h2>
          <p class="sp-card-subtitle">
            Runtime health, bindings, and security posture (admin only; no secrets exposed).
          </p>
        </div>
        <Button
          type="button"
          class="nc-btn-sm"
          disabled={loading()}
          onClick={() => void loadStatus()}
        >
          <IconRefresh />
          {loading() ? "Checking…" : "Refresh"}
        </Button>
      </div>

      <Show when={error()}>
        {(msg) => (
          <div class="alert-error" role="alert">
            {msg()}
          </div>
        )}
      </Show>

      <Show when={loading() && !status()}>
        <div class="pane-status" role="status">
          Checking system status…
        </div>
      </Show>

      <Show when={status()}>
        {(s) => (
          <ul class="settings-alias-list">
            <li class="settings-alias-row">
              <div class="settings-alias-info">
                <span class="settings-alias-address">Runtime &amp; Version</span>
                <span class="status-badge status-badge-muted mono">v{s().version}</span>
              </div>
              <span class="status-badge status-badge-muted">
                {s().runtime === "cloudflare" ? "Cloudflare Workers" : "Node.js"}
              </span>
            </li>

            <li class="settings-alias-row">
              <div class="settings-alias-info">
                <span class="settings-alias-address">Database</span>
                <Show when={s().database.latestMigration}>
                  {(migration) => (
                    <span class="status-badge status-badge-muted mono">{migration()}</span>
                  )}
                </Show>
              </div>
              <span class={["status-badge", { "status-badge-error": !s().database.ok }]}>
                {s().database.ok ? "OK" : "Error"}
              </span>
            </li>

            <li class="settings-alias-row">
              <div class="settings-alias-info">
                <span class="settings-alias-address">Blob Storage</span>
              </div>
              <span class={["status-badge", { "status-badge-error": !s().storage.ok }]}>
                {s().storage.ok ? "OK" : "Error"}
              </span>
            </li>

            <li class="settings-alias-row">
              <div class="settings-alias-info">
                <span class="settings-alias-address">Outbound Mail</span>
                <span class="status-badge status-badge-muted">{outboundLabel(s().outbound)}</span>
              </div>
              <span class={["status-badge", { "status-badge-muted": !s().outbound.configured }]}>
                {s().outbound.configured ? "Configured" : "Not configured"}
              </span>
            </li>

            <li class="settings-alias-row">
              <div class="settings-alias-info">
                <span class="settings-alias-address">Notification Encryption</span>
              </div>
              <span
                class={[
                  "status-badge",
                  { "status-badge-warn": !s().notifications.secretConfigured },
                ]}
              >
                {s().notifications.secretConfigured ? "Secret set" : "Missing secret"}
              </span>
            </li>

            <li class="settings-alias-row">
              <div class="settings-alias-info">
                <span class="settings-alias-address">Security Posture</span>
                <Show when={s().security.setupTokenStillSet}>
                  <span class="status-badge status-badge-warn">SETUP_TOKEN still set</span>
                </Show>
              </div>
              <span
                class={[
                  "status-badge",
                  {
                    "status-badge-warn": s().security.publicUrlHttps === false,
                    "status-badge-muted": s().security.publicUrlHttps === null,
                  },
                ]}
              >
                {s().security.publicUrlHttps === true
                  ? "HTTPS"
                  : s().security.publicUrlHttps === false
                    ? "HTTP only"
                    : "PUBLIC_URL unset"}
              </span>
            </li>

            <li class="settings-alias-row">
              <div class="settings-alias-info">
                <span class="settings-alias-address">Realtime Push</span>
              </div>
              <span class={["status-badge", { "status-badge-muted": !s().realtime.enabled }]}>
                {realtimeLabel(s().realtime)}
              </span>
            </li>
          </ul>
        )}
      </Show>
    </section>
  );
}

function AppearanceSettings(props: { onNotify: SettingsDialogProps["onNotify"] }) {
  const supported = supportsBrowserNotifications();

  async function toggleBrowserNotifications(next: boolean) {
    if (!next) {
      setBrowserNotifications(false);
      return;
    }
    if (!supported) {
      props.onNotify("Browser notifications are not supported in this browser.", "error");
      return;
    }
    if (Notification.permission === "granted") {
      setBrowserNotifications(true);
      return;
    }
    if (Notification.permission === "denied") {
      setBrowserNotifications(false);
      props.onNotify("Notifications are blocked in browser site settings.", "error");
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission === "granted") {
      setBrowserNotifications(true);
      props.onNotify("Browser notifications enabled");
    } else {
      setBrowserNotifications(false);
      props.onNotify("Notification permission was not granted.", "error");
    }
  }

  function sendTestNotification() {
    if (!supported || Notification.permission !== "granted") {
      props.onNotify("Enable browser notifications first.", "error");
      return;
    }
    try {
      const notification = new Notification(siteName(), {
        body: "Browser notifications are working.",
        tag: "lithemail-test",
      });
      notification.onclick = () => {
        window.focus();
        notification.close();
      };
    } catch {
      props.onNotify("Could not display a test notification.", "error");
    }
  }

  return (
    <section class="sp-card" aria-labelledby="appearance-heading">
      <div class="settings-appearance">
        <div>
          <h2 id="appearance-heading" class="sp-card-title">
            Appearance
          </h2>
          <p class="sp-card-subtitle">Choose a theme for this browser.</p>
        </div>
        <SegmentedControl<ThemePreference>
          value={themePreference()}
          aria-label="Theme"
          onValueChange={(next) => {
            if (next) setThemePreference(next);
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="system">System</SegmentedControlItem>
          <SegmentedControlItem value="light">Light</SegmentedControlItem>
          <SegmentedControlItem value="dark">Dark</SegmentedControlItem>
        </SegmentedControl>
      </div>
      <div class="settings-appearance settings-appearance-divider">
        <div>
          <h3 id="body-format-heading" class="sp-card-title">
            Default message view
          </h3>
          <p class="sp-card-subtitle">
            Choose how messages are displayed by default in this browser.
          </p>
        </div>
        <SegmentedControl<BodyFormatPreference>
          value={bodyFormatPreference()}
          aria-label="Default message view"
          onValueChange={(next) => {
            if (next) setBodyFormatPreference(next);
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="html">HTML</SegmentedControlItem>
          <SegmentedControlItem value="plain">Plain</SegmentedControlItem>
        </SegmentedControl>
      </div>
      <div class="settings-appearance settings-appearance-divider">
        <div>
          <h3 class="sp-card-title">Conversation view</h3>
          <p class="sp-card-subtitle">
            Group replies into threaded conversations in your message list and reader.
          </p>
        </div>
        <Switch
          checked={threadView()}
          onCheckedChange={(next) => setThreadView(next)}
          aria-label="Group messages into conversations"
        >
          <SwitchThumb />
        </Switch>
      </div>
      <div class="settings-appearance settings-appearance-divider">
        <div>
          <h3 class="sp-card-title">Unread count in tab title</h3>
          <p class="sp-card-subtitle">Prefix the browser tab title with the inbox unread count.</p>
        </div>
        <Switch
          checked={titleUnreadBadge()}
          onCheckedChange={(next) => setTitleUnreadBadge(next)}
          aria-label="Show unread count in tab title"
        >
          <SwitchThumb />
        </Switch>
      </div>
      <div class="settings-appearance settings-appearance-divider">
        <div>
          <h3 class="sp-card-title">Flash tab title on new mail</h3>
          <p class="sp-card-subtitle">
            Alternate the tab title when a new message arrives in the background.
          </p>
        </div>
        <Switch
          checked={titleFlashOnNew()}
          onCheckedChange={(next) => setTitleFlashOnNew(next)}
          aria-label="Flash tab title on new mail"
        >
          <SwitchThumb />
        </Switch>
      </div>
      <div class="settings-appearance settings-appearance-divider">
        <div>
          <h3 class="sp-card-title">Browser notifications</h3>
          <p class="sp-card-subtitle">
            Show desktop alerts when new mail arrives while this tab is inactive.
          </p>
        </div>
        <div style={{ display: "flex", "align-items": "center", gap: "0.625rem" }}>
          <Show when={browserNotifications() && supported}>
            <Button type="button" onClick={sendTestNotification}>
              Test
            </Button>
          </Show>
          <Switch
            checked={browserNotifications()}
            disabled={!supported}
            onCheckedChange={(next) => void toggleBrowserNotifications(next)}
            aria-label="Enable browser notifications"
          >
            <SwitchThumb />
          </Switch>
        </div>
      </div>
    </section>
  );
}

type McpClientKind = "json" | "claude-cli" | "curl";

function McpSettings(props: {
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

export function SettingsDialog(props: SettingsDialogProps) {
  const [activeTab, setActiveTab] = createSignal<SettingsTab>("general");
  const [settingsGroupOpen, setSettingsGroupOpen] = createSignal(true);

  const [newLocal, setNewLocal] = createSignal("");
  const [selectedDomain, setSelectedDomain] = createSignal("");
  const [aliasDomainFilter, setAliasDomainFilter] = createSignal("all");
  const [aliasAction, setAliasAction] = createSignal<{
    address: string;
    kind: "create" | "default" | "enabled" | "note";
  } | null>(null);
  const [editingNoteAddress, setEditingNoteAddress] = createSignal<string | null>(null);
  const [editingNoteValue, setEditingNoteValue] = createSignal("");
  const [aliasError, setAliasError] = createSignal<string | null>(null);

  const [notificationAddress, setNotificationAddress] = createSignal("");
  const [notificationData, setNotificationData] = createSignal<ScopedNotificationChannels>();
  const [notifError, setNotifError] = createSignal<{ address: string; message: string }>();
  const [notificationPending, setNotificationPending] = createSignal(false);
  const [expandedChannel, setExpandedChannel] = createSignal<NotificationKind | null>(null);
  const [testingAll, setTestingAll] = createSignal(false);

  const [deliveries, setDeliveries] = createSignal<NotificationDelivery[]>([]);
  const [deliveriesLoading, setDeliveriesLoading] = createSignal(false);
  const [deliveriesError, setDeliveriesError] = createSignal<string | null>(null);
  const [deliveryFilter, setDeliveryFilter] = createSignal<"all" | NotificationKind>("all");

  const notificationScopes = createMemo(() => [
    { value: "account", label: "Account defaults" },
    ...props.addresses.map((item) => ({
      value: item.address,
      label: item.enabled ? item.address : `${item.address} (Disabled)`,
    })),
  ]);

  const visibleNotificationAddress = () =>
    props.open && activeTab() === "channels" ? notificationAddress() : null;

  let notificationRequest = 0;
  let deliveryRequest = 0;

  async function loadChannels(
    address: string,
    after?: { kind: NotificationKind; action: "save" | "test" },
  ) {
    const request = ++notificationRequest;
    setNotifError(undefined);
    try {
      const response = await getNotifications(address);
      if (request !== notificationRequest) return;
      const previous = notificationData()?.address === address ? notificationData()!.channels : [];
      setNotificationData({
        address,
        channels: response.channels.map((channel) => {
          const prior = previous.find((item) => item.channel.kind === channel.kind)?.lastStatus;
          const keepPrior = after && after.kind === channel.kind && after.action === "save";
          return { channel, lastStatus: keepPrior ? prior : channel.lastStatus };
        }),
      });
    } catch (err) {
      if (request !== notificationRequest) return;
      setNotifError({
        address,
        message: err instanceof ApiError ? err.message : "Could not load notification settings.",
      });
    }
  }

  async function loadDeliveries() {
    const request = ++deliveryRequest;
    setDeliveriesLoading(true);
    setDeliveriesError(null);
    try {
      const response = await getNotificationDeliveries(50);
      if (request !== deliveryRequest) return;
      setDeliveries(response.deliveries);
    } catch (err) {
      if (request !== deliveryRequest) return;
      setDeliveriesError(
        err instanceof ApiError ? err.message : "Could not load recent deliveries.",
      );
    } finally {
      if (request === deliveryRequest) setDeliveriesLoading(false);
    }
  }

  createEffect(visibleNotificationAddress, (address) => {
    if (address !== null) {
      void loadChannels(address);
    } else {
      ++notificationRequest;
    }
  });

  createEffect(
    () => props.open && activeTab() === "deliveries",
    (visible) => {
      if (visible) void loadDeliveries();
      else ++deliveryRequest;
    },
  );

  function selectTab(tab: SettingsTab) {
    setActiveTab(tab);
    props.onTabChange?.(tab);
  }

  createEffect(
    () => ({ open: props.open, tab: props.initialTab }),
    ({ open, tab }) => {
      if (!open) return;
      setActiveTab(tab);
      setAliasError(null);
      setNewLocal("");
      setSelectedDomain("");
      setAliasDomainFilter("all");
      setEditingNoteAddress(null);
      setEditingNoteValue("");
      setNotificationAddress("");
      setExpandedChannel(null);
    },
  );

  onSettled(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!props.open || event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
      ) {
        return;
      }
      props.onOpenChange(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  async function refreshChangedChannel(
    address: string,
    kind: NotificationKind,
    action: "save" | "test",
  ) {
    if (visibleNotificationAddress() === address) await loadChannels(address, { kind, action });
  }

  async function handleTestAllEnabled() {
    const data = notificationData();
    if (!data || testingAll() || notificationPending()) return;
    const targets = data.channels.filter(({ channel }) => {
      const spec = CHANNEL_SPECS.find((s) => s.kind === channel.kind);
      return spec && channel.enabled && isChannelConfigured(spec, channel);
    });
    if (targets.length === 0) {
      props.onNotify("No enabled channels configured to test.", "error");
      return;
    }
    setTestingAll(true);
    setNotificationPending(true);
    let passed = 0;
    let failed = 0;
    try {
      for (const { channel } of targets) {
        try {
          await testNotificationChannel(channel.kind, data.address);
          passed += 1;
        } catch {
          failed += 1;
        }
      }
      if (visibleNotificationAddress() === data.address) await loadChannels(data.address);
      if (failed === 0) {
        props.onNotify(
          `Tested ${passed} enabled channel${passed === 1 ? "" : "s"} successfully`,
          "success",
        );
      } else {
        props.onNotify(
          `Tested ${targets.length} channels: ${passed} passed, ${failed} failed`,
          "error",
        );
      }
    } finally {
      setTestingAll(false);
      setNotificationPending(false);
    }
  }

  async function handleCreateAlias(event: SubmitEvent) {
    event.preventDefault();
    if (aliasAction()) return;
    setAliasError(null);
    const local = newLocal().trim();
    const domain = selectedDomain() || props.domain;
    if (!local) {
      setAliasError("Enter a local part for the new alias.");
      return;
    }
    if (!domain) {
      setAliasError("No domain available for the new alias.");
      return;
    }

    setAliasAction({ address: `${local}@${domain}`, kind: "create" });
    try {
      await createAddress(local, domain);
      setNewLocal("");
      await props.onAddressesChanged();
      props.onNotify(`Created ${local}@${domain}`, "success");
    } catch (err) {
      setAliasError(err instanceof ApiError ? err.message : "Could not create alias.");
    } finally {
      setAliasAction(null);
    }
  }

  async function handleSetDefault(item: AddressItem) {
    if (aliasAction() || !item.enabled || item.isDefault) return;
    setAliasError(null);
    setAliasAction({ address: item.address, kind: "default" });
    try {
      await setDefaultAddress(item.address);
      await props.onAddressesChanged();
      props.onNotify(`${item.address} set as default alias`, "success");
    } catch (err) {
      setAliasError(err instanceof ApiError ? err.message : "Could not update default alias.");
    } finally {
      setAliasAction(null);
    }
  }

  async function handleSetAliasEnabled(item: AddressItem) {
    if (aliasAction()) return;
    setAliasError(null);
    setAliasAction({ address: item.address, kind: "enabled" });
    try {
      await setAddressEnabled(item.address, !item.enabled);
      await props.onAddressesChanged();
      if (visibleNotificationAddress() === item.address) await loadChannels(item.address);
      props.onNotify(`${item.address} ${item.enabled ? "disabled" : "enabled"}`, "success");
    } catch (err) {
      setAliasError(err instanceof ApiError ? err.message : "Could not update alias status.");
    } finally {
      setAliasAction(null);
    }
  }

  function startEditNote(item: AddressItem) {
    setAliasError(null);
    setEditingNoteAddress(item.address);
    setEditingNoteValue(item.note ?? "");
  }

  function cancelEditNote() {
    setEditingNoteAddress(null);
    setEditingNoteValue("");
  }

  async function handleSaveAliasNote(item: AddressItem, event?: SubmitEvent) {
    event?.preventDefault();
    if (aliasAction()) return;
    const nextNote = editingNoteValue().trim() || null;
    if (nextNote === (item.note ?? null)) {
      cancelEditNote();
      return;
    }
    setAliasError(null);
    setAliasAction({ address: item.address, kind: "note" });
    try {
      await updateAddressMeta(item.address, { note: nextNote });
      await props.onAddressesChanged();
      cancelEditNote();
      props.onNotify(
        nextNote ? `Updated note for ${item.address}` : `Cleared note for ${item.address}`,
        "success",
      );
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Could not update alias note.";
      setAliasError(message);
      props.onNotify(message, "error");
    } finally {
      setAliasAction(null);
    }
  }

  const enabledChannelsCount = createMemo(() => {
    const channels = notificationData()?.channels ?? [];
    return channels.filter((c) => c.channel.enabled).length;
  });

  const enabledAliasesCount = createMemo(
    () => props.addresses.filter((item) => item.enabled).length,
  );

  const aliasDomains = createMemo(() => {
    const seen = new Set<string>();
    for (const d of props.domains ?? (props.domain ? [props.domain] : [])) {
      if (d) seen.add(d.toLowerCase());
    }
    for (const item of props.addresses) {
      const at = item.address.lastIndexOf("@");
      if (at > 0) seen.add(item.address.slice(at + 1).toLowerCase());
    }
    return [...seen];
  });

  const filteredAliases = createMemo(() => {
    const filter = aliasDomainFilter();
    if (filter === "all") return props.addresses;
    const suffix = `@${filter.toLowerCase()}`;
    return props.addresses.filter((item) => item.address.toLowerCase().endsWith(suffix));
  });

  const filteredDeliveries = createMemo(() => {
    const filter = deliveryFilter();
    const list = deliveries();
    return filter === "all" ? list : list.filter((d) => d.kind === filter);
  });

  const userInitial = createMemo(() => {
    const email = props.userEmail?.trim();
    return email ? email[0].toUpperCase() : "M";
  });

  const pageHeading = createMemo(() => {
    switch (activeTab()) {
      case "general":
        return { title: "General", subtitle: "Your account and mailbox details." };
      case "aliases":
        return {
          title: "Aliases",
          subtitle: "Create and manage mailbox aliases across your domains.",
        };
      case "rules":
        return {
          title: "Rules",
          subtitle: "Automatically filter, archive, mute, or reject incoming mail.",
        };
      case "deliveries":
        return {
          title: "Deliveries",
          subtitle: "Inspect notification delivery results and retry status.",
        };
      case "mcp":
        return {
          title: "MCP",
          subtitle: `Connect AI assistants to ${siteName()} via Model Context Protocol.`,
        };
      case "channels":
        return {
          title: "Notification Channels",
          subtitle: "Configure account defaults or per-alias delivery channels.",
        };
      case "security":
        return {
          title: "Security",
          subtitle: "Two-factor protection, recovery codes, and account access.",
        };
      case "about":
        return { title: `About ${siteName()}`, subtitle: "Self-hosted email and notifications." };
    }
  });

  function renderAliasForm() {
    return (
      <>
        <Show when={aliasError()}>
          {(msg) => (
            <div class="alert-error" role="alert">
              {msg()}
            </div>
          )}
        </Show>
        <form class="alias-create-form" onSubmit={handleCreateAlias}>
          <Field name="local">
            <FieldLabel>Create alias</FieldLabel>
            <div class="alias-input-row">
              <InputGroup class="alias-input-group">
                <Input
                  type="text"
                  placeholder="billing"
                  autocomplete="off"
                  required
                  disabled={Boolean(aliasAction())}
                  value={newLocal()}
                  onValueChange={(next) => setNewLocal(next)}
                />
                <Show
                  when={props.domains && props.domains.length > 1}
                  fallback={<span class="alias-domain-suffix">@{props.domain || "domain"}</span>}
                >
                  <span class="alias-domain-picker">
                    <span class="alias-at">@</span>
                    <select
                      class="alias-domain-select"
                      value={selectedDomain() || props.domain}
                      onChange={(e) => setSelectedDomain(e.currentTarget.value)}
                      aria-label="Domain for new alias"
                      disabled={Boolean(aliasAction())}
                    >
                      <For each={props.domains}>{(d) => <option value={d}>{d}</option>}</For>
                    </select>
                    <IconChevronDown />
                  </span>
                </Show>
              </InputGroup>
              <Button type="submit" data-variant="solid" disabled={Boolean(aliasAction())}>
                <IconPlus />
                {aliasAction()?.kind === "create" ? "Adding…" : "Add alias"}
              </Button>
            </div>
            <FieldDescription>
              Active aliases can send and receive mail. Use a lowercase local part such as billing
              or billing+receipts.
            </FieldDescription>
          </Field>
        </form>
      </>
    );
  }

  function renderChannelsCard() {
    const scope = () => notificationAddress() || "account";
    const address = () => (scope() === "account" ? "" : scope());
    const loadError = () =>
      notifError()?.address === address() ? notifError()?.message : undefined;
    const channels = () =>
      notificationData()?.address === address() ? notificationData()?.channels : undefined;
    const aliasDisabled = () =>
      props.addresses.some((item) => item.address === address() && !item.enabled);

    return (
      <section class="sp-card">
        <div class="sp-card-header sp-card-header-between">
          <div class="sp-card-header-left">
            <div class="sp-card-head-text">
              <h2 class="sp-card-title">Notification Channels</h2>
              <p class="sp-card-subtitle">Deliver important emails to your preferred channels.</p>
            </div>
          </div>
          <div class="sp-scope-select-wrap">
            <Select
              items={notificationScopes()}
              value={scope()}
              onValueChange={(next) => {
                if (next) {
                  setNotificationAddress(next === "account" ? "" : next);
                  setExpandedChannel(null);
                }
              }}
            >
              <SelectTrigger class="sp-scope-trigger" aria-label="Notification scope">
                <SelectValue class="truncate" />
                <IconChevronDown />
              </SelectTrigger>
              <SelectContent>
                <For each={notificationScopes()}>
                  {(item) => (
                    <SelectItem value={item.value}>
                      <span>{item.label}</span>
                      <SelectItemIndicator>
                        <IconCheck />
                      </SelectItemIndicator>
                    </SelectItem>
                  )}
                </For>
              </SelectContent>
            </Select>
          </div>
        </div>

        <Show when={aliasDisabled()}>
          <p class="security-copy">
            Enable this alias in Aliases to edit notification settings or send a test.
          </p>
        </Show>

        <Show when={loadError()}>
          {(message) => (
            <div class="alert-error" role="alert">
              <span>{message()}</span>
              <Button type="button" onClick={() => void loadChannels(address())}>
                Retry
              </Button>
            </div>
          )}
        </Show>

        <Show when={!loadError() && !channels()}>
          <div class="pane-status" role="status">
            Loading notification channels…
          </div>
        </Show>

        <Show when={channels()}>
          {(loaded) => (
            <div class="nc-list">
              <For each={CHANNEL_SPECS}>
                {(spec) => (
                  <Show when={loaded().find((item) => item.channel.kind === spec.kind)}>
                    {(item) => (
                      <NotificationChannelRow
                        spec={spec}
                        channel={item().channel}
                        lastStatus={item().lastStatus}
                        address={address()}
                        aliasDisabled={aliasDisabled()}
                        pending={notificationPending() || aliasAction()?.kind === "enabled"}
                        expanded={expandedChannel() === spec.kind}
                        onToggleExpand={() =>
                          setExpandedChannel((cur) => (cur === spec.kind ? null : spec.kind))
                        }
                        onPendingChange={setNotificationPending}
                        onChanged={refreshChangedChannel}
                        onNotify={props.onNotify}
                      />
                    )}
                  </Show>
                )}
              </For>
            </div>
          )}
        </Show>

        <div class="sp-card-footer">
          <Button
            type="button"
            onClick={() => {
              const list = channels();
              const nextUnconfigured = CHANNEL_SPECS.find((spec) => {
                const match = list?.find((item) => item.channel.kind === spec.kind);
                return match && !isChannelConfigured(spec, match.channel);
              });
              if (nextUnconfigured) {
                setExpandedChannel(nextUnconfigured.kind);
              } else {
                setExpandedChannel("webhook");
              }
            }}
          >
            <IconPlus />
            Add Channel
          </Button>
          <Button
            type="button"
            disabled={testingAll() || notificationPending() || enabledChannelsCount() === 0}
            onClick={() => void handleTestAllEnabled()}
          >
            <IconPlay />
            {testingAll() ? "Testing…" : "Test All Enabled"}
          </Button>
        </div>
      </section>
    );
  }

  function renderDeliveriesCard() {
    return (
      <section class="sp-card">
        <div class="sp-card-header sp-card-header-between">
          <div class="sp-card-header-left">
            <div class="sp-card-head-text">
              <h2 class="sp-card-title">Recent Deliveries</h2>
              <p class="sp-card-subtitle">The latest notification delivery results.</p>
            </div>
          </div>
          <Button
            type="button"
            class="nc-btn-sm"
            disabled={deliveriesLoading()}
            onClick={() => void loadDeliveries()}
          >
            <IconRefresh />
            {deliveriesLoading() ? "Refreshing…" : "Refresh"}
          </Button>
        </div>

        <div class="deliveries-filter-row" role="group" aria-label="Filter deliveries by channel">
          <For each={["all", "webhook", "telegram", "ntfy", "bark"] as const}>
            {(kind) => (
              <button
                type="button"
                class={["deliveries-filter-pill", { "is-active": deliveryFilter() === kind }]}
                onClick={() => setDeliveryFilter(kind)}
              >
                {kind === "all"
                  ? "All channels"
                  : (CHANNEL_SPECS.find((s) => s.kind === kind)?.name ?? kind)}
              </button>
            )}
          </For>
        </div>

        <Show when={deliveriesError()}>
          {(err) => (
            <div class="alert-error" role="alert">
              {err()}
            </div>
          )}
        </Show>

        <Show
          when={!deliveriesLoading() || deliveries().length > 0}
          fallback={
            <div class="pane-status" role="status">
              Loading recent deliveries…
            </div>
          }
        >
          <Show
            when={filteredDeliveries().length > 0}
            fallback={
              <div class="deliveries-empty">
                <p>No notification deliveries recorded yet.</p>
                <span>Send a test from Channels to check a notification destination.</span>
              </div>
            }
          >
            <div class="deliveries-table-wrap">
              <table class="deliveries-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Alias / Subject</th>
                    <th>Channel</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  <For each={filteredDeliveries()}>
                    {(delivery) => (
                      <tr>
                        <td class="deliveries-time">{formatDeliveryTime(delivery.recordedAt)}</td>
                        <td class="deliveries-target">
                          <div class="deliveries-alias">{delivery.alias || "Account default"}</div>
                          <div class="deliveries-subject">
                            {delivery.subject ||
                              (delivery.messageId ? "New message" : "Test notification")}
                          </div>
                        </td>
                        <td class="deliveries-channel">
                          <span class={`deliveries-channel-chip nc-icon-${delivery.kind}`}>
                            <ChannelBrandIcon kind={delivery.kind} />
                            <span>
                              {CHANNEL_SPECS.find((s) => s.kind === delivery.kind)?.name ??
                                delivery.kind}
                            </span>
                          </span>
                        </td>
                        <td class="deliveries-status">
                          <DeliveryStatusBadge delivery={delivery} />
                        </td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
          </Show>
        </Show>
      </section>
    );
  }

  return (
    <Show when={props.open}>
      <div
        class="settings-page-overlay"
        role="dialog"
        aria-modal="true"
        aria-label={`${siteName()} Settings`}
      >
        <div class="settings-shell">
          <aside class="settings-sidebar" aria-label="Settings navigation">
            <div class="settings-sidebar-brand">
              <button
                type="button"
                class="settings-brand-btn"
                onClick={() => props.onOpenChange(false)}
                title="Back to Inbox"
              >
                <span class="settings-brand-mark" aria-hidden="true">
                  <IconBrand />
                </span>
                <span class="settings-brand-word">{siteName()}</span>
              </button>
            </div>

            <nav class="settings-sidebar-nav">
              <button type="button" class="sp-nav-item" onClick={() => props.onOpenChange(false)}>
                <IconInbox />
                <span>Inbox</span>
              </button>
              <button
                type="button"
                class={["sp-nav-item", { "is-active": activeTab() === "aliases" }]}
                aria-current={activeTab() === "aliases" ? "page" : undefined}
                onClick={() => selectTab("aliases")}
              >
                <IconMail />
                <span>Aliases</span>
              </button>
              <button
                type="button"
                class={["sp-nav-item", { "is-active": activeTab() === "rules" }]}
                aria-current={activeTab() === "rules" ? "page" : undefined}
                onClick={() => selectTab("rules")}
              >
                <IconChannels />
                <span>Rules</span>
              </button>
              <button
                type="button"
                class={["sp-nav-item", { "is-active": activeTab() === "deliveries" }]}
                aria-current={activeTab() === "deliveries" ? "page" : undefined}
                onClick={() => selectTab("deliveries")}
              >
                <IconSent />
                <span>Deliveries</span>
              </button>
              <button
                type="button"
                class={["sp-nav-item", { "is-active": activeTab() === "mcp" }]}
                aria-current={activeTab() === "mcp" ? "page" : undefined}
                onClick={() => selectTab("mcp")}
              >
                <IconTerminal />
                <span>MCP</span>
              </button>

              <div class="sp-nav-group">
                <button
                  type="button"
                  class={[
                    "sp-nav-item sp-nav-group-toggle",
                    {
                      "is-group-active":
                        activeTab() === "general" ||
                        activeTab() === "channels" ||
                        activeTab() === "security" ||
                        activeTab() === "about",
                    },
                  ]}
                  aria-expanded={settingsGroupOpen() ? "true" : "false"}
                  onClick={() => setSettingsGroupOpen((open) => !open)}
                >
                  <IconSettings />
                  <span>Settings</span>
                  <span class="sp-nav-chevron" aria-hidden="true">
                    {settingsGroupOpen() ? <IconChevronUp /> : <IconChevronDown />}
                  </span>
                </button>

                <Show when={settingsGroupOpen()}>
                  <div class="sp-nav-sublist">
                    <button
                      type="button"
                      class={["sp-nav-subitem", { "is-active": activeTab() === "general" }]}
                      aria-current={activeTab() === "general" ? "page" : undefined}
                      onClick={() => selectTab("general")}
                    >
                      <IconSettings />
                      <span>General</span>
                    </button>
                    <button
                      type="button"
                      class={["sp-nav-subitem", { "is-active": activeTab() === "channels" }]}
                      aria-current={activeTab() === "channels" ? "page" : undefined}
                      onClick={() => selectTab("channels")}
                    >
                      <IconChannels />
                      <span>Channels</span>
                    </button>
                    <button
                      type="button"
                      class={["sp-nav-subitem", { "is-active": activeTab() === "security" }]}
                      aria-current={activeTab() === "security" ? "page" : undefined}
                      onClick={() => selectTab("security")}
                    >
                      <IconShield />
                      <span>Security</span>
                    </button>
                    <button
                      type="button"
                      class={["sp-nav-subitem", { "is-active": activeTab() === "about" }]}
                      aria-current={activeTab() === "about" ? "page" : undefined}
                      onClick={() => selectTab("about")}
                    >
                      <IconInfo />
                      <span>About</span>
                    </button>
                  </div>
                </Show>
              </div>
            </nav>
          </aside>

          <main class="settings-main">
            <header class="settings-topbar">
              <div class="settings-topbar-left">
                <button
                  type="button"
                  class="ghost-icon-btn settings-mobile-back"
                  onClick={() => props.onOpenChange(false)}
                  aria-label="Back to Inbox"
                >
                  <IconBack />
                </button>
                <div>
                  <h1 class="settings-page-title">{pageHeading().title}</h1>
                  <p class="settings-page-subtitle">{pageHeading().subtitle}</p>
                </div>
              </div>

              <div class="settings-topbar-right">
                <Button
                  type="button"
                  class="sp-back-inbox-btn"
                  onClick={() => props.onOpenChange(false)}
                >
                  Back to Inbox
                </Button>
              </div>
            </header>

            <div class="settings-mobile-tabs" role="tablist" aria-label="Settings sections">
              <For
                each={
                  [
                    { id: "general", label: "General" },
                    { id: "aliases", label: "Aliases" },
                    { id: "rules", label: "Rules" },
                    { id: "channels", label: "Channels" },
                    { id: "deliveries", label: "Deliveries" },
                    { id: "mcp", label: "MCP" },
                    { id: "security", label: "Security" },
                    { id: "about", label: "About" },
                  ] as const
                }
              >
                {(tab) => (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab() === tab.id ? "true" : "false"}
                    class={["sp-mobile-tab", { "is-active": activeTab() === tab.id }]}
                    onClick={(event) => {
                      selectTab(tab.id);
                      event.currentTarget.scrollIntoView({
                        inline: "center",
                        block: "nearest",
                        behavior: "smooth",
                      });
                    }}
                  >
                    {tab.label}
                  </button>
                )}
              </For>
            </div>

            <div class="settings-canvas">
              <Show when={activeTab() === "general"}>
                <div class="sp-single-col">
                  <section class="sp-card" aria-labelledby="mailbox-overview-heading">
                    <h2 id="mailbox-overview-heading" class="sp-card-title">
                      Mailbox overview
                    </h2>
                    <dl class="settings-kv">
                      <div class="settings-kv-row">
                        <dt>Account</dt>
                        <dd>{props.userEmail || "Authenticated user"}</dd>
                      </div>
                      <div class="settings-kv-row">
                        <dt>Role</dt>
                        <dd>{props.isAdmin ? "Administrator" : "Standard member"}</dd>
                      </div>
                      <div class="settings-kv-row">
                        <dt>
                          Mail {props.domains && props.domains.length > 1 ? "domains" : "domain"}
                        </dt>
                        <dd class="mono">
                          {props.domains?.join(", ") || props.domain || "Not configured"}
                        </dd>
                      </div>
                    </dl>
                  </section>
                  <AppearanceSettings onNotify={props.onNotify} />
                  <ImportEmlCard onNotify={props.onNotify} />
                </div>
              </Show>

              <Show when={activeTab() === "rules"}>
                <div class="sp-single-col">
                  <MailRulesSettings
                    active={props.open && activeTab() === "rules"}
                    onNotify={props.onNotify}
                  />
                </div>
              </Show>

              <Show when={activeTab() === "aliases"}>
                <div class="sp-single-col">
                  <Show when={props.isAdmin}>
                    <section class="sp-card">
                      <div class="sp-card-header sp-card-header-between">
                        <div class="sp-card-head-text">
                          <h2 class="sp-card-title">Catch-all Auto-Capture</h2>
                          <p class="sp-card-subtitle">
                            Automatically create an <code>Auto</code> alias when mail arrives for
                            any unused prefix on your domains.
                          </p>
                        </div>
                        <Switch
                          checked={Boolean(props.catchAllEnabled)}
                          disabled={Boolean(aliasAction())}
                          onCheckedChange={(next) => {
                            void (async () => {
                              try {
                                await setCatchAllEnabled(next);
                                await props.onAddressesChanged();
                                props.onNotify(
                                  next
                                    ? "Catch-all auto-capture enabled"
                                    : "Catch-all auto-capture disabled",
                                  "success",
                                );
                              } catch (err) {
                                props.onNotify(
                                  err instanceof ApiError
                                    ? err.message
                                    : "Could not update catch-all setting.",
                                  "error",
                                );
                              }
                            })();
                          }}
                          aria-label="Enable catch-all auto-capture"
                        >
                          <SwitchThumb />
                        </Switch>
                      </div>
                    </section>
                  </Show>
                  <section class="sp-card">
                    <div class="sp-card-header sp-card-header-between">
                      <div class="sp-card-head-text">
                        <h2 class="sp-card-title">Temporary Alias Cleanup</h2>
                        <p class="sp-card-subtitle">
                          Optionally purge received messages and R2 attachments after a temporary
                          alias expires.
                        </p>
                      </div>
                      <Switch
                        checked={Boolean(props.tempAutoPurge)}
                        disabled={Boolean(aliasAction())}
                        onCheckedChange={(next) => {
                          void (async () => {
                            try {
                              await setTempPurgePolicy({ tempAutoPurge: next });
                              await props.onAddressesChanged();
                              props.onNotify(
                                next
                                  ? "Auto-purge enabled for new temp aliases"
                                  : "Auto-purge disabled for new temp aliases",
                                "success",
                              );
                            } catch (err) {
                              props.onNotify(
                                err instanceof ApiError
                                  ? err.message
                                  : "Could not update cleanup policy.",
                                "error",
                              );
                            }
                          })();
                        }}
                        aria-label="Auto-purge new temporary aliases after expiry"
                      >
                        <SwitchThumb />
                      </Switch>
                    </div>
                    <div
                      class="alias-input-row"
                      style={{ "align-items": "center", "justify-content": "space-between" }}
                    >
                      <span class="sp-card-subtitle">
                        Grace period after expiry before deletion
                      </span>
                      <select
                        class="alias-domain-select"
                        value={String(props.tempPurgeGraceSeconds ?? 86400)}
                        onChange={(e) => {
                          const seconds = Number(e.currentTarget.value);
                          void (async () => {
                            try {
                              await setTempPurgePolicy({ tempPurgeGraceSeconds: seconds });
                              await props.onAddressesChanged();
                              props.onNotify("Cleanup grace period updated", "success");
                            } catch (err) {
                              props.onNotify(
                                err instanceof ApiError
                                  ? err.message
                                  : "Could not update grace period.",
                                "error",
                              );
                            }
                          })();
                        }}
                        aria-label="Grace period after expiry"
                      >
                        <option value="0">Immediately (0h)</option>
                        <option value="86400">24 hours</option>
                        <option value="604800">7 days</option>
                      </select>
                    </div>
                  </section>
                  <CloudflareRoutingCard
                    active={props.open && activeTab() === "aliases"}
                    onNotify={props.onNotify}
                  />
                  <section class="sp-card">
                    <div class="sp-card-header">
                      <div class="sp-card-head-text">
                        <h2 class="sp-card-title">Create Email Alias</h2>
                        <p class="sp-card-subtitle">
                          Active aliases can receive incoming mail and send replies via Resend.
                        </p>
                      </div>
                    </div>
                    {renderAliasForm()}
                  </section>

                  <section class="sp-card">
                    <div class="sp-card-header sp-card-header-between">
                      <div class="sp-card-header-left">
                        <div class="sp-card-head-text">
                          <h2 class="sp-card-title">Configured Aliases</h2>
                          <p class="sp-card-subtitle">
                            {enabledAliasesCount()} enabled of {props.addresses.length} total
                            aliases.
                          </p>
                        </div>
                      </div>
                    </div>

                    <Show when={aliasDomains().length > 1}>
                      <div
                        class="deliveries-filter-row"
                        role="group"
                        aria-label="Filter aliases by domain"
                      >
                        <button
                          type="button"
                          class={[
                            "deliveries-filter-pill",
                            { "is-active": aliasDomainFilter() === "all" },
                          ]}
                          onClick={() => setAliasDomainFilter("all")}
                        >
                          All domains
                        </button>
                        <For each={aliasDomains()}>
                          {(d) => (
                            <button
                              type="button"
                              class={[
                                "deliveries-filter-pill",
                                { "is-active": aliasDomainFilter() === d },
                              ]}
                              onClick={() => setAliasDomainFilter(d)}
                            >
                              @{d}
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>

                    <ul class="settings-alias-list">
                      <For
                        each={filteredAliases()}
                        fallback={
                          <li class="settings-alias-row">
                            {aliasDomainFilter() === "all"
                              ? "No aliases yet. Create your first alias above."
                              : `No aliases configured for @${aliasDomainFilter()}.`}
                          </li>
                        }
                      >
                        {(item) => {
                          const at = item.address.lastIndexOf("@");
                          const localPart = at > 0 ? item.address.slice(0, at) : item.address;
                          const domainPart = at > 0 ? item.address.slice(at) : "";
                          const isEditingNote = () => editingNoteAddress() === item.address;
                          const isSavingNote = () =>
                            aliasAction()?.kind === "note" &&
                            aliasAction()?.address === item.address;
                          return (
                            <li
                              class={[
                                "settings-alias-row",
                                {
                                  "is-disabled": !item.enabled,
                                  "is-editing-note": isEditingNote(),
                                },
                              ]}
                            >
                              <div class="settings-alias-row-main">
                                <div class="settings-alias-info">
                                  <span class="settings-alias-address" title={item.address}>
                                    <span class="settings-alias-local">{localPart}</span>
                                    <Show when={domainPart}>
                                      <span class="settings-alias-domain">{domainPart}</span>
                                    </Show>
                                  </span>
                                  <Show when={item.kind === "temp"}>
                                    <span class="alias-badge alias-badge-temp">
                                      {item.purgedAt ? "Purged" : "Temp"}
                                    </span>
                                  </Show>
                                  <Show when={item.autoPurge && !item.purgedAt}>
                                    <span class="status-badge status-badge-muted">Auto-purge</span>
                                  </Show>
                                  <Show when={item.kind === "auto"}>
                                    <span class="alias-badge alias-badge-auto">Auto</span>
                                  </Show>
                                  <Show when={item.note && !isEditingNote()}>
                                    <span class="status-badge status-badge-muted">{item.note}</span>
                                  </Show>
                                  <Show when={item.enabled && item.isDefault}>
                                    <span class="alias-badge">Default</span>
                                  </Show>
                                  <Show when={!item.enabled}>
                                    <span class="status-badge status-badge-muted">Disabled</span>
                                  </Show>
                                </div>
                                <div class="settings-row-actions">
                                  <Button
                                    type="button"
                                    class="nc-btn-sm"
                                    disabled={Boolean(aliasAction())}
                                    aria-label={`${item.note ? "Edit" : "Add"} note for ${item.address}`}
                                    onClick={() => {
                                      if (isEditingNote()) cancelEditNote();
                                      else startEditNote(item);
                                    }}
                                  >
                                    {isEditingNote()
                                      ? "Cancel"
                                      : item.note
                                        ? "Edit note"
                                        : "Add note"}
                                  </Button>
                                  <Show when={item.kind === "temp" && !item.purgedAt}>
                                    <Button
                                      type="button"
                                      class="nc-btn-sm"
                                      disabled={Boolean(aliasAction())}
                                      onClick={() => {
                                        void (async () => {
                                          try {
                                            await updateAddressMeta(item.address, {
                                              autoPurge: !item.autoPurge,
                                            });
                                            await props.onAddressesChanged();
                                            props.onNotify(
                                              !item.autoPurge
                                                ? `Auto-purge enabled for ${item.address}`
                                                : `Auto-purge disabled for ${item.address}`,
                                              "success",
                                            );
                                          } catch (err) {
                                            props.onNotify(
                                              err instanceof ApiError
                                                ? err.message
                                                : "Could not update alias cleanup setting.",
                                              "error",
                                            );
                                          }
                                        })();
                                      }}
                                    >
                                      {item.autoPurge ? "Keep mail" : "Auto-purge"}
                                    </Button>
                                  </Show>
                                  <Button
                                    type="button"
                                    class="nc-btn-sm"
                                    onClick={() => {
                                      setNotificationAddress(item.address);
                                      setActiveTab("channels");
                                    }}
                                  >
                                    Notifications
                                  </Button>
                                  <Show when={item.enabled && !item.isDefault}>
                                    <Button
                                      type="button"
                                      class="nc-btn-sm"
                                      disabled={Boolean(aliasAction())}
                                      aria-label={`Make ${item.address} the default alias`}
                                      onClick={() => handleSetDefault(item)}
                                    >
                                      {aliasAction()?.kind === "default" &&
                                      aliasAction()?.address === item.address
                                        ? "Updating…"
                                        : "Make default"}
                                    </Button>
                                  </Show>
                                  <Button
                                    type="button"
                                    class="nc-btn-sm"
                                    disabled={Boolean(aliasAction())}
                                    aria-label={`${item.enabled ? "Disable" : "Enable"} ${item.address}`}
                                    onClick={() => handleSetAliasEnabled(item)}
                                  >
                                    {aliasAction()?.kind === "enabled" &&
                                    aliasAction()?.address === item.address
                                      ? "Updating…"
                                      : item.enabled
                                        ? "Disable"
                                        : "Enable"}
                                  </Button>
                                </div>
                              </div>
                              <Show when={isEditingNote()}>
                                <form
                                  class="alias-note-editor"
                                  onSubmit={(e) => void handleSaveAliasNote(item, e)}
                                >
                                  <input
                                    type="text"
                                    class="alias-note-input"
                                    maxlength={120}
                                    placeholder="Note (e.g. Primary, Work, Billing) — leave empty to clear"
                                    aria-label={`Note for ${item.address}`}
                                    disabled={isSavingNote()}
                                    value={editingNoteValue()}
                                    onInput={(e) => setEditingNoteValue(e.currentTarget.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Escape") {
                                        e.preventDefault();
                                        cancelEditNote();
                                      }
                                    }}
                                  />
                                  <Button
                                    type="submit"
                                    data-variant="solid"
                                    class="nc-btn-sm"
                                    disabled={isSavingNote()}
                                  >
                                    {isSavingNote() ? "Saving…" : "Save"}
                                  </Button>
                                </form>
                              </Show>
                            </li>
                          );
                        }}
                      </For>
                    </ul>
                  </section>
                </div>
              </Show>

              <Show when={activeTab() === "channels"}>
                <div class="sp-single-col">{renderChannelsCard()}</div>
              </Show>

              <Show when={activeTab() === "deliveries"}>
                <div class="sp-single-col">{renderDeliveriesCard()}</div>
              </Show>

              <Show when={activeTab() === "mcp"}>
                <div class="sp-single-col">
                  <McpSettings
                    onOpenSecurity={() => setActiveTab("security")}
                    onNotify={props.onNotify}
                  />
                </div>
              </Show>

              <Show when={activeTab() === "security"}>
                <div class="sp-single-col">
                  <PasskeySettings
                    active={props.open && activeTab() === "security"}
                    onNotify={props.onNotify}
                  />
                  <JmapTokenSettings
                    active={props.open && activeTab() === "security"}
                    userEmail={props.userEmail}
                    onNotify={props.onNotify}
                  />
                  <Show when={props.isAdmin}>
                    <AccountAdministration
                      active={props.open && activeTab() === "security"}
                      onNotify={props.onNotify}
                    />
                  </Show>

                  <section class="sp-card">
                    <div class="sp-card-header">
                      <div class="sp-card-head-text">
                        <div class="sp-card-title-row">
                          <h2 class="sp-card-title">Session &amp; Isolation Posture</h2>
                          <span class="sp-badge-blue">Authenticated</span>
                        </div>
                        <p class="sp-card-subtitle">
                          Active protections for this {siteName()} session.
                        </p>
                      </div>
                    </div>

                    <div class="security-rows">
                      <div class="security-row">
                        <div>
                          <h3 class="settings-subheading">Two-factor session</h3>
                          <p class="security-copy">
                            Your browser session was issued after password and TOTP or recovery-code
                            verification. API requests enforce same-origin checks and no-store cache
                            headers.
                          </p>
                        </div>
                        <span class="status-badge">Active</span>
                      </div>

                      <div class="security-row">
                        <div>
                          <h3 class="settings-subheading">Recovery codes</h3>
                          <p class="security-copy">
                            {props.recoveryCodesRemaining !== undefined
                              ? `${props.recoveryCodesRemaining} unused one-time recovery codes remain stored as SHA-256 hashes.`
                              : "One-time recovery codes are stored as SHA-256 hashes and consumed immediately upon use."}
                          </p>
                        </div>
                      </div>

                      <div class="security-row">
                        <div>
                          <h3 class="settings-subheading">HTML email isolation</h3>
                          <p class="security-copy">
                            Messages default to plain text whenever available. Optional HTML views
                            run inside a zero-permission sandboxed iframe with a Content Security
                            Policy that blocks scripts and all remote network loads.
                          </p>
                        </div>
                      </div>

                      <div class="security-row">
                        <div>
                          <h3 class="settings-subheading">Deep links</h3>
                          <p class="security-copy">
                            Notification links point to <code>/?mail=&lt;id&gt;</code> and only
                            fetch or open the message after your session is authenticated.
                          </p>
                        </div>
                      </div>

                      <div class="security-signout">
                        <Button
                          type="button"
                          data-variant="destructive"
                          onClick={async () => {
                            props.onOpenChange(false);
                            await props.onLogout();
                          }}
                        >
                          <IconLogout />
                          Sign out of this browser
                        </Button>
                      </div>
                    </div>
                  </section>
                </div>
              </Show>

              <Show when={activeTab() === "about"}>
                <div class="sp-single-col">
                  <section class="sp-card">
                    <div class="sp-card-header">
                      <div class="sp-card-head-text">
                        <h2 class="sp-card-title">{siteName()}</h2>
                        <p class="sp-card-subtitle">
                          Receive mail through Cloudflare Email Routing and send it through Resend
                          or Cloudflare Email Sending.
                        </p>
                      </div>
                    </div>
                  </section>
                  <Show when={props.isAdmin}>
                    <SystemReadinessCard
                      active={props.open && activeTab() === "about"}
                      onNotify={props.onNotify}
                    />
                  </Show>
                </div>
              </Show>
            </div>
          </main>
        </div>
      </div>
    </Show>
  );
}
