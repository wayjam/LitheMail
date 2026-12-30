import { Button } from "@ui-sdk/solid/button";
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/solid/field";
import { Input, InputGroup } from "@ui-sdk/solid/input";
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
  getNotificationDeliveries,
  getNotifications,
  setAddressEnabled,
  setCatchAllEnabled,
  setDefaultAddress,
  setTempPurgePolicy,
  testNotificationChannel,
  updateAddressMeta,
} from "../api";
import { t } from "../i18n";
import { siteName } from "../site";
import type {
  AddressItem,
  NotificationChannel,
  NotificationDelivery,
  NotificationKind,
  SettingsTab,
} from "../types";
import {
  IconBack,
  IconBrand,
  IconChannels,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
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
  IconTerminal,
} from "./Icons";
import {
  AppearanceSettings,
  CloudflareRoutingCard,
  ImportEmlCard,
  SystemReadinessCard,
} from "./settings/GeneralCards";
import { MailRulesSettings } from "./settings/MailRulesSettings";
import { McpSettings } from "./settings/McpSettings";
import {
  CHANNEL_SPECS,
  ChannelBrandIcon,
  DeliveryStatusBadge,
  NotificationChannelRow,
  formatDeliveryTime,
  isChannelConfigured,
} from "./settings/NotificationChannelRow";
import {
  AccountAdministration,
  JmapTokenSettings,
  PasskeySettings,
} from "./settings/SecurityCards";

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

interface ScopedNotificationChannels {
  address: string;
  channels: { channel: NotificationChannel; lastStatus?: string }[];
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
        return { title: t("settings.tab.general"), subtitle: "Your account and mailbox details." };
      case "aliases":
        return {
          title: t("settings.tab.aliases"),
          subtitle: "Create and manage mailbox aliases across your domains.",
        };
      case "rules":
        return {
          title: t("settings.tab.rules"),
          subtitle: "Automatically filter, archive, mute, or reject incoming mail.",
        };
      case "deliveries":
        return {
          title: t("settings.tab.deliveries"),
          subtitle: "Inspect notification delivery results and retry status.",
        };
      case "mcp":
        return {
          title: t("settings.tab.mcp"),
          subtitle: `Connect AI assistants to ${siteName()} via Model Context Protocol.`,
        };
      case "channels":
        return {
          title: t("settings.tab.channels"),
          subtitle: "Configure account defaults or per-alias delivery channels.",
        };
      case "security":
        return {
          title: t("settings.tab.security"),
          subtitle: "Two-factor protection, recovery codes, and account access.",
        };
      case "about":
        return { title: t("settings.tab.about"), subtitle: "Self-hosted email and notifications." };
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
                <span>{t("folder.inbox")}</span>
              </button>
              <button
                type="button"
                class={["sp-nav-item", { "is-active": activeTab() === "aliases" }]}
                aria-current={activeTab() === "aliases" ? "page" : undefined}
                onClick={() => selectTab("aliases")}
              >
                <IconMail />
                <span>{t("settings.tab.aliases")}</span>
              </button>
              <button
                type="button"
                class={["sp-nav-item", { "is-active": activeTab() === "rules" }]}
                aria-current={activeTab() === "rules" ? "page" : undefined}
                onClick={() => selectTab("rules")}
              >
                <IconChannels />
                <span>{t("settings.tab.rules")}</span>
              </button>
              <button
                type="button"
                class={["sp-nav-item", { "is-active": activeTab() === "deliveries" }]}
                aria-current={activeTab() === "deliveries" ? "page" : undefined}
                onClick={() => selectTab("deliveries")}
              >
                <IconSent />
                <span>{t("settings.tab.deliveries")}</span>
              </button>
              <button
                type="button"
                class={["sp-nav-item", { "is-active": activeTab() === "mcp" }]}
                aria-current={activeTab() === "mcp" ? "page" : undefined}
                onClick={() => selectTab("mcp")}
              >
                <IconTerminal />
                <span>{t("settings.tab.mcp")}</span>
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
                  <span>{t("settings.title")}</span>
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
                      <span>{t("settings.tab.general")}</span>
                    </button>
                    <button
                      type="button"
                      class={["sp-nav-subitem", { "is-active": activeTab() === "channels" }]}
                      aria-current={activeTab() === "channels" ? "page" : undefined}
                      onClick={() => selectTab("channels")}
                    >
                      <IconChannels />
                      <span>{t("settings.tab.channels")}</span>
                    </button>
                    <button
                      type="button"
                      class={["sp-nav-subitem", { "is-active": activeTab() === "security" }]}
                      aria-current={activeTab() === "security" ? "page" : undefined}
                      onClick={() => selectTab("security")}
                    >
                      <IconShield />
                      <span>{t("settings.tab.security")}</span>
                    </button>
                    <button
                      type="button"
                      class={["sp-nav-subitem", { "is-active": activeTab() === "about" }]}
                      aria-current={activeTab() === "about" ? "page" : undefined}
                      onClick={() => selectTab("about")}
                    >
                      <IconInfo />
                      <span>{t("settings.tab.about")}</span>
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
                each={[
                  { id: "general" as const, key: "settings.tab.general" as const },
                  { id: "aliases" as const, key: "settings.tab.aliases" as const },
                  { id: "rules" as const, key: "settings.tab.rules" as const },
                  { id: "channels" as const, key: "settings.tab.channels" as const },
                  { id: "deliveries" as const, key: "settings.tab.deliveries" as const },
                  { id: "mcp" as const, key: "settings.tab.mcp" as const },
                  { id: "security" as const, key: "settings.tab.security" as const },
                  { id: "about" as const, key: "settings.tab.about" as const },
                ]}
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
                    {t(tab.key)}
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
                          {t("nav.signOut")}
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
