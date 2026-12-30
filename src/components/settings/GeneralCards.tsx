import { Button } from "@ui-sdk/solid/button";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/solid/segmented-control";
import { Switch, SwitchThumb } from "@ui-sdk/solid/switch";
import { For, Show, createEffect, createSignal } from "solid-js";
import { ApiError, getAdminStatus, getCfStatus, importEmlFiles, syncCfDomain } from "../../api";
import { type Locale, locale, setLocale, t } from "../../i18n";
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
} from "../../preferences";
import { siteName } from "../../site";
import { type ThemePreference, setThemePreference, themePreference } from "../../theme";
import type { AdminStatusResponse, CfDomainStatus } from "../../types";
import { IconRefresh, IconUpload } from "../Icons";
import type { SettingsDialogProps } from "../SettingsDialog";

export function ImportEmlCard(props: { onNotify: SettingsDialogProps["onNotify"] }) {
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
            {t("settings.import.title")}
          </h2>
          <p class="sp-card-subtitle">{t("settings.import.subtitle")}</p>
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
          <SegmentedControlItem value="inbox">{t("folder.inbox")}</SegmentedControlItem>
          <SegmentedControlItem value="archive">{t("folder.archive")}</SegmentedControlItem>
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

export function CloudflareRoutingCard(props: {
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

export function SystemReadinessCard(props: {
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
            {t("settings.readiness.title")}
          </h2>
          <p class="sp-card-subtitle">{t("settings.readiness.subtitle")}</p>
        </div>
        <Button
          type="button"
          class="nc-btn-sm"
          disabled={loading()}
          onClick={() => void loadStatus()}
        >
          <IconRefresh />
          {loading() ? t("settings.readiness.checking") : t("settings.readiness.refresh")}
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

            <Show when={s().telemetry}>
              {(tel) => (
                <li class="settings-alias-row">
                  <div class="settings-alias-info">
                    <span class="settings-alias-address">{t("settings.readiness.telemetry")}</span>
                    <span class="status-badge status-badge-muted mono">
                      {tel().requestsTotal} reqs · avg {tel().avgDurationMs}ms
                    </span>
                  </div>
                  <span
                    class={[
                      "status-badge",
                      {
                        "status-badge-error": tel().errors5xx > 0,
                        "status-badge-warn": tel().errors5xx === 0 && tel().errors4xx > 0,
                      },
                    ]}
                  >
                    {tel().errors5xx > 0
                      ? `${tel().errors5xx} 5xx`
                      : tel().errors4xx > 0
                        ? `${tel().errors4xx} 4xx`
                        : t("settings.readiness.healthy")}
                  </span>
                </li>
              )}
            </Show>
          </ul>
        )}
      </Show>
    </section>
  );
}

export function AppearanceSettings(props: { onNotify: SettingsDialogProps["onNotify"] }) {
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
            {t("settings.appearance.title")}
          </h2>
          <p class="sp-card-subtitle">{t("settings.appearance.subtitle")}</p>
        </div>
        <SegmentedControl<ThemePreference>
          value={themePreference()}
          aria-label={t("settings.appearance.title")}
          onValueChange={(next) => {
            if (next) setThemePreference(next);
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="system">{t("settings.theme.system")}</SegmentedControlItem>
          <SegmentedControlItem value="light">{t("settings.theme.light")}</SegmentedControlItem>
          <SegmentedControlItem value="dark">{t("settings.theme.dark")}</SegmentedControlItem>
        </SegmentedControl>
      </div>
      <div class="settings-appearance settings-appearance-divider">
        <div>
          <h3 id="language-heading" class="sp-card-title">
            {t("settings.language.title")}
          </h3>
          <p class="sp-card-subtitle">{t("settings.language.subtitle")}</p>
        </div>
        <SegmentedControl<Locale>
          value={locale()}
          aria-label={t("settings.language.title")}
          onValueChange={(next) => {
            if (next) setLocale(next);
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="en">English</SegmentedControlItem>
          <SegmentedControlItem value="zh">中文</SegmentedControlItem>
        </SegmentedControl>
      </div>
      <div class="settings-appearance settings-appearance-divider">
        <div>
          <h3 id="body-format-heading" class="sp-card-title">
            {t("settings.bodyFormat.title")}
          </h3>
          <p class="sp-card-subtitle">{t("settings.bodyFormat.subtitle")}</p>
        </div>
        <SegmentedControl<BodyFormatPreference>
          value={bodyFormatPreference()}
          aria-label={t("settings.bodyFormat.title")}
          onValueChange={(next) => {
            if (next) setBodyFormatPreference(next);
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="html">{t("reader.viewHtml")}</SegmentedControlItem>
          <SegmentedControlItem value="plain">{t("reader.viewPlain")}</SegmentedControlItem>
        </SegmentedControl>
      </div>
      <div class="settings-appearance settings-appearance-divider">
        <div>
          <h3 class="sp-card-title">{t("settings.threadView.title")}</h3>
          <p class="sp-card-subtitle">{t("settings.threadView.subtitle")}</p>
        </div>
        <Switch
          checked={threadView()}
          onCheckedChange={(next) => setThreadView(next)}
          aria-label={t("settings.threadView.title")}
        >
          <SwitchThumb />
        </Switch>
      </div>
      <div class="settings-appearance settings-appearance-divider">
        <div>
          <h3 class="sp-card-title">{t("settings.tabBadge.title")}</h3>
          <p class="sp-card-subtitle">{t("settings.tabBadge.subtitle")}</p>
        </div>
        <Switch
          checked={titleUnreadBadge()}
          onCheckedChange={(next) => setTitleUnreadBadge(next)}
          aria-label={t("settings.tabBadge.title")}
        >
          <SwitchThumb />
        </Switch>
      </div>
      <div class="settings-appearance settings-appearance-divider">
        <div>
          <h3 class="sp-card-title">{t("settings.tabFlash.title")}</h3>
          <p class="sp-card-subtitle">{t("settings.tabFlash.subtitle")}</p>
        </div>
        <Switch
          checked={titleFlashOnNew()}
          onCheckedChange={(next) => setTitleFlashOnNew(next)}
          aria-label={t("settings.tabFlash.title")}
        >
          <SwitchThumb />
        </Switch>
      </div>
      <div class="settings-appearance settings-appearance-divider">
        <div>
          <h3 class="sp-card-title">{t("settings.browserNotify.title")}</h3>
          <p class="sp-card-subtitle">{t("settings.browserNotify.subtitle")}</p>
        </div>
        <div style={{ display: "flex", "align-items": "center", gap: "0.625rem" }}>
          <Show when={browserNotifications() && supported}>
            <Button type="button" onClick={sendTestNotification}>
              {t("settings.browserNotify.test")}
            </Button>
          </Show>
          <Switch
            checked={browserNotifications()}
            disabled={!supported}
            onCheckedChange={(next) => void toggleBrowserNotifications(next)}
            aria-label={t("settings.browserNotify.title")}
          >
            <SwitchThumb />
          </Switch>
        </div>
      </div>
    </section>
  );
}

type McpClientKind = "json" | "claude-cli" | "curl";
