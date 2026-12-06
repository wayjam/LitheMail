import type { JSX } from "@solidjs/web";
import { Button } from "@ui-sdk/solid/button";
import { Separator } from "@ui-sdk/solid/separator";
import { For, Show, createSignal } from "solid-js";
import type { AddressItem, Folder, SettingsTab } from "../types";
import {
  IconArchive,
  IconBrand,
  IconCheckCircle,
  IconCompose,
  IconCopy,
  IconInbox,
  IconLogout,
  IconPlus,
  IconSent,
  IconSettings,
  IconSlashCircle,
  IconTrash,
} from "./Icons";

const FOLDERS: readonly { id: Folder; label: string; icon: () => JSX.Element }[] = [
  { id: "inbox", label: "Inbox", icon: () => <IconInbox /> },
  { id: "drafts", label: "Drafts", icon: () => <IconCompose /> },
  { id: "sent", label: "Sent", icon: () => <IconSent /> },
  { id: "archive", label: "Archive", icon: () => <IconArchive /> },
  { id: "trash", label: "Trash", icon: () => <IconTrash /> },
];

const TTL_OPTIONS: readonly { label: string; minutes: number | null }[] = [
  { label: "1h", minutes: 60 },
  { label: "24h", minutes: 24 * 60 },
  { label: "7d", minutes: 7 * 24 * 60 },
  { label: "∞", minutes: null },
];

export interface MailboxNavProps {
  folder: Folder;
  selectedAddress: string;
  addresses: AddressItem[];
  inboxUnread: number;
  unreadByAlias: Record<string, number>;
  domain: string;
  domains?: string[];
  tempAutoPurge?: boolean;
  onSelectFolder: (folder: Folder) => void;
  onSelectAddress: (address: string) => void;
  onOpenCompose: () => void;
  onOpenSettings: (tab?: SettingsTab) => void;
  onLogout: () => Promise<void> | void;
  onCreateTempAddress?: (options: {
    note?: string;
    ttlMinutes?: number | null;
    autoPurge?: boolean;
  }) => Promise<void> | void;
  onCopyAddress?: (address: string) => Promise<void> | void;
  onToggleAddress?: (item: AddressItem) => Promise<void> | void;
}

function UnreadCount(props: { count: number }) {
  return (
    <Show when={props.count > 0}>
      <span class="nav-unread-count">
        {props.count}
        <span class="sr-only"> unread</span>
      </span>
    </Show>
  );
}

function formatRemainingTtl(expiresAt: number | null | undefined): string | null {
  if (!expiresAt) return null;
  const diffSec = expiresAt - Math.floor(Date.now() / 1000);
  if (diffSec <= 0) return "Expired";
  if (diffSec < 3600) return `${Math.max(1, Math.ceil(diffSec / 60))}m`;
  if (diffSec < 86400) return `${Math.ceil(diffSec / 3600)}h`;
  return `${Math.ceil(diffSec / 86400)}d`;
}

export function MailboxNav(props: MailboxNavProps) {
  const [tempOpen, setTempOpen] = createSignal(false);
  const [tempNote, setTempNote] = createSignal("");
  const [tempTtl, setTempTtl] = createSignal<number | null>(24 * 60);
  const [tempAutoPurge, setTempAutoPurge] = createSignal(false);
  const [creatingTemp, setCreatingTemp] = createSignal(false);

  async function handleGenerateTemp(event?: SubmitEvent) {
    event?.preventDefault();
    if (!props.onCreateTempAddress || creatingTemp()) return;
    setCreatingTemp(true);
    try {
      await props.onCreateTempAddress({
        note: tempNote().trim() || undefined,
        ttlMinutes: tempTtl(),
        autoPurge: tempTtl() !== null ? tempAutoPurge() : false,
      });
      setTempNote("");
      setTempOpen(false);
    } finally {
      setCreatingTemp(false);
    }
  }

  return (
    <div class="nav-content">
      <div class="nav-header">
        <span class="nav-brand-icon" aria-hidden="true">
          <IconBrand />
        </span>
        <div class="nav-brand-text">
          <span class="nav-brand-name">LitheMail</span>
          <Show when={props.domain}>
            <span
              class="nav-domain"
              title={
                props.domains && props.domains.length > 1 ? props.domains.join(", ") : props.domain
              }
            >
              {props.domains && props.domains.length > 1
                ? `${props.domain} +${props.domains.length - 1}`
                : props.domain}
            </span>
          </Show>
        </div>
      </div>

      <div class="nav-compose-wrap">
        <div class="nav-primary-actions">
          <Button
            type="button"
            class="nav-compose-btn"
            data-variant="solid"
            title="Compose (c)"
            onClick={() => props.onOpenCompose()}
          >
            <span class="nav-compose-btn-label">
              <IconCompose />
              <span>Compose</span>
            </span>
            <kbd class="kbd-hint" aria-hidden="true">
              C
            </kbd>
          </Button>
          <Show when={props.onCreateTempAddress}>
            <Button
              type="button"
              class="nav-temp-btn"
              title="Generate disposable alias"
              aria-expanded={tempOpen() ? "true" : "false"}
              onClick={() => {
                if (!tempOpen()) setTempAutoPurge(Boolean(props.tempAutoPurge));
                setTempOpen((open) => !open);
              }}
            >
              <IconPlus />
              <span>Temp</span>
            </Button>
          </Show>
        </div>

        <Show when={tempOpen()}>
          <form class="temp-creator-card" onSubmit={(e) => void handleGenerateTemp(e)}>
            <input
              type="text"
              class="temp-note-input"
              placeholder="Note (e.g. Cursor, QA)…"
              maxlength={80}
              disabled={creatingTemp()}
              value={tempNote()}
              onInput={(e) => setTempNote(e.currentTarget.value)}
            />
            <div class="temp-ttl-row" role="group" aria-label="Temporary alias lifetime">
              <For each={TTL_OPTIONS}>
                {(opt) => (
                  <button
                    type="button"
                    class={["temp-ttl-pill", { "is-active": tempTtl() === opt.minutes }]}
                    disabled={creatingTemp()}
                    onClick={() => setTempTtl(opt.minutes)}
                  >
                    {opt.label}
                  </button>
                )}
              </For>
            </div>
            <Show when={tempTtl() !== null}>
              <label class="temp-purge-toggle">
                <input
                  type="checkbox"
                  checked={tempAutoPurge()}
                  disabled={creatingTemp()}
                  onChange={(e) => setTempAutoPurge(e.currentTarget.checked)}
                />
                <span>Auto-purge after expiry</span>
              </label>
            </Show>
            <div class="temp-creator-actions">
              <button type="submit" class="temp-submit-btn" disabled={creatingTemp()}>
                {creatingTemp() ? "Creating…" : "Generate & Copy"}
              </button>
            </div>
          </form>
        </Show>
      </div>

      <nav class="nav-section" aria-label="Folders">
        <For each={FOLDERS}>
          {(item) => (
            <button
              type="button"
              class={["nav-item", { active: props.folder === item.id }]}
              aria-current={props.folder === item.id ? "page" : undefined}
              onClick={() => props.onSelectFolder(item.id)}
            >
              {item.icon()}
              <span>{item.label}</span>
              <Show when={item.id === "inbox"}>
                <UnreadCount count={props.inboxUnread} />
              </Show>
            </button>
          )}
        </For>
      </nav>

      <Separator decorative class="nav-separator" />

      <div class="nav-section nav-aliases" aria-label="Aliases">
        <div class="nav-section-header">
          <span class="nav-section-title">Aliases</span>
          <button
            type="button"
            class="nav-manage-btn"
            onClick={() => props.onOpenSettings("aliases")}
          >
            Manage
          </button>
        </div>

        <ul class="alias-filter-list">
          <li>
            <button
              type="button"
              class={["nav-item", "alias-filter-item", { active: props.selectedAddress === "" }]}
              aria-current={props.selectedAddress === "" ? "true" : undefined}
              onClick={() => props.onSelectAddress("")}
            >
              <span class="alias-label">All addresses</span>
              <UnreadCount count={props.inboxUnread} />
            </button>
          </li>
          <For each={props.addresses}>
            {(item) => {
              const ttlLabel = () => formatRemainingTtl(item.expiresAt);
              return (
                <li class="alias-row-wrap">
                  <button
                    type="button"
                    class={[
                      "nav-item",
                      "alias-filter-item",
                      { active: props.selectedAddress === item.address },
                    ]}
                    aria-current={props.selectedAddress === item.address ? "true" : undefined}
                    title={item.note ? `${item.address} — ${item.note}` : item.address}
                    onClick={() => props.onSelectAddress(item.address)}
                  >
                    <span class="alias-label-stack">
                      <span class="alias-label">{item.address}</span>
                      <Show when={item.note}>
                        <span class="alias-note">{item.note}</span>
                      </Show>
                    </span>
                    <span class="alias-badges">
                      <Show when={item.kind === "temp"}>
                        <span class="alias-badge alias-badge-temp">
                          {item.purgedAt ? "Purged" : (ttlLabel() ?? "Temp")}
                        </span>
                      </Show>
                      <Show when={item.kind === "auto"}>
                        <span class="alias-badge alias-badge-auto">Auto</span>
                      </Show>
                      <Show when={!item.enabled}>
                        <span class="alias-badge alias-badge-muted">Disabled</span>
                      </Show>
                      <Show when={item.isDefault}>
                        <span class="alias-badge">Default</span>
                      </Show>
                      <UnreadCount count={props.unreadByAlias[item.address] ?? 0} />
                    </span>
                  </button>
                  <Show when={props.onCopyAddress || props.onToggleAddress}>
                    <div class="alias-inline-actions">
                      <Show when={props.onCopyAddress}>
                        <button
                          type="button"
                          class="alias-action-btn"
                          title={`Copy ${item.address}`}
                          aria-label={`Copy ${item.address}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void props.onCopyAddress?.(item.address);
                          }}
                        >
                          <IconCopy />
                        </button>
                      </Show>
                      <Show when={props.onToggleAddress}>
                        <button
                          type="button"
                          class="alias-action-btn"
                          title={
                            item.enabled
                              ? `Burn / disable ${item.address}`
                              : `Enable ${item.address}`
                          }
                          aria-label={
                            item.enabled
                              ? `Burn / disable ${item.address}`
                              : `Enable ${item.address}`
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            void props.onToggleAddress?.(item);
                          }}
                        >
                          {item.enabled ? <IconSlashCircle /> : <IconCheckCircle />}
                        </button>
                      </Show>
                    </div>
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
      </div>

      <div class="nav-footer">
        <div class="nav-footer-actions">
          <button type="button" class="nav-footer-btn" onClick={() => props.onOpenSettings()}>
            <IconSettings />
            <span>Settings</span>
          </button>
          <span class="nav-footer-sep" aria-hidden="true">
            ·
          </span>
          <button type="button" class="nav-footer-btn" onClick={() => props.onLogout()}>
            <IconLogout />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </div>
  );
}
