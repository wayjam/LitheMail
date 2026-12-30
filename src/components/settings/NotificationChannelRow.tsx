import { Button } from "@ui-sdk/solid/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/solid/checkbox";
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/solid/field";
import { Input } from "@ui-sdk/solid/input";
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
import { Switch, SwitchThumb } from "@ui-sdk/solid/switch";
import { Show, createEffect, createMemo, createSignal } from "solid-js";
import { ApiError, testNotificationChannel, updateNotificationChannel } from "../../api";
import type {
  DeliveryOutcome,
  NotificationChannel,
  NotificationDelivery,
  NotificationKind,
  NotificationMode,
  NotificationUpdatePayload,
} from "../../types";
import {
  IconBell,
  IconCheck,
  IconEye,
  IconEyeOff,
  IconPlay,
  IconSent,
  IconTerminal,
  IconWebhook,
} from "../Icons";

export interface ChannelMeta {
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

export const CHANNEL_SPECS: readonly ChannelMeta[] = [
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

export function ChannelBrandIcon(props: { kind: NotificationKind; class?: string }) {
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

export function isChannelConfigured(spec: ChannelMeta, channel: NotificationChannel): boolean {
  if (spec.kind === "webhook") return Boolean(channel.url);
  if (spec.kind === "telegram") return Boolean(channel.chatId && channel.hasSecret);
  if (spec.kind === "ntfy") return Boolean(channel.topic);
  if (spec.kind === "bark") return Boolean(channel.hasSecret);
  return false;
}

export function formatDeliveryTime(timestamp: number): string {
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

export function DeliveryStatusBadge(props: { delivery: NotificationDelivery }) {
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

export interface ChannelRowProps {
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

export function NotificationChannelRow(props: ChannelRowProps) {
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
