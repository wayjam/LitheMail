import type { JSX } from "@solidjs/web";
import { Button } from "@ui-sdk/solid/button";
import { Separator } from "@ui-sdk/solid/separator";
import { For, Show, createMemo, createSignal, onSettled } from "solid-js";
import { folderLabel, t } from "../i18n";
import { siteName } from "../site";
import type { AddressItem, Folder, SettingsTab } from "../types";
import {
  IconArchive,
  IconBrand,
  IconCheckCircle,
  IconChevronDown,
  IconClose,
  IconCompose,
  IconCopy,
  IconInbox,
  IconLogout,
  IconPlus,
  IconSearch,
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

const LONG_PRESS_MS = 450;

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
    domain?: string;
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
  if (diffSec <= 0) return t("nav.badge.expired");
  if (diffSec < 3600) return `${Math.max(1, Math.ceil(diffSec / 60))}m`;
  if (diffSec < 86400) return `${Math.ceil(diffSec / 3600)}h`;
  return `${Math.ceil(diffSec / 86400)}d`;
}

function splitEmailAddress(address: string): { local: string; domain: string } {
  const at = address.lastIndexOf("@");
  if (at <= 0) return { local: address, domain: "" };
  return { local: address.slice(0, at), domain: address.slice(at + 1).toLowerCase() };
}

export function MailboxNav(props: MailboxNavProps) {
  const [tempOpen, setTempOpen] = createSignal(false);
  const [tempDomain, setTempDomain] = createSignal("");
  const [tempNote, setTempNote] = createSignal("");
  const [tempTtl, setTempTtl] = createSignal<number | null>(24 * 60);
  const [tempAutoPurge, setTempAutoPurge] = createSignal(false);
  const [creatingTemp, setCreatingTemp] = createSignal(false);
  const [aliasFilter, setAliasFilter] = createSignal("");
  const [collapsedDomains, setCollapsedDomains] = createSignal<Set<string>>(new Set());
  const [contextMenu, setContextMenu] = createSignal<{
    item: AddressItem;
    x: number;
    y: number;
  } | null>(null);

  let longPressTimer: number | undefined;
  let longPressStart: { x: number; y: number } | null = null;
  let suppressNextClick = false;
  let contextTriggerEl: HTMLElement | null = null;

  function clearLongPress() {
    if (longPressTimer !== undefined) {
      window.clearTimeout(longPressTimer);
      longPressTimer = undefined;
    }
    longPressStart = null;
  }

  function openMenuAt(
    item: AddressItem,
    clientX: number,
    clientY: number,
    trigger: HTMLElement | null,
  ) {
    const menuWidth = 208;
    const menuHeight = 168;
    const x = Math.max(8, Math.min(clientX, window.innerWidth - menuWidth - 8));
    const y = Math.max(8, Math.min(clientY, window.innerHeight - menuHeight - 8));
    contextTriggerEl = trigger;
    setContextMenu({ item, x, y });
  }

  function handleAliasContextMenu(event: MouseEvent, item: AddressItem) {
    event.preventDefault();
    openMenuAt(item, event.clientX, event.clientY, event.currentTarget as HTMLElement);
  }

  function handleAliasTouchStart(event: TouchEvent, item: AddressItem) {
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    const trigger = event.currentTarget as HTMLElement;
    clearLongPress();
    suppressNextClick = false;
    longPressStart = { x: touch.clientX, y: touch.clientY };
    longPressTimer = window.setTimeout(() => {
      longPressTimer = undefined;
      suppressNextClick = true;
      openMenuAt(item, touch.clientX, touch.clientY, trigger);
    }, LONG_PRESS_MS);
  }

  function handleAliasTouchMove(event: TouchEvent) {
    if (!longPressStart || event.touches.length !== 1) {
      clearLongPress();
      return;
    }
    const touch = event.touches[0];
    const dx = Math.abs(touch.clientX - longPressStart.x);
    const dy = Math.abs(touch.clientY - longPressStart.y);
    if (dx > 10 || dy > 10) clearLongPress();
  }

  onSettled(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && contextMenu()) {
        event.preventDefault();
        setContextMenu(null);
        const trigger = contextTriggerEl;
        contextTriggerEl = null;
        trigger?.focus();
      }
    };
    const onResize = () => {
      if (contextMenu()) setContextMenu(null);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      clearLongPress();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  });

  const normalizedAliasFilter = createMemo(() => aliasFilter().trim().toLowerCase());

  const filteredAddresses = createMemo(() => {
    const query = normalizedAliasFilter();
    if (!query) return props.addresses;
    return props.addresses.filter(
      (item) =>
        item.address.toLowerCase().includes(query) ||
        (item.note?.toLowerCase().includes(query) ?? false),
    );
  });

  const aliasGroups = createMemo(() => {
    const groups = new Map<string, AddressItem[]>();
    const configuredOrder = props.domains ?? (props.domain ? [props.domain] : []);
    for (const d of configuredOrder) {
      groups.set(d.toLowerCase(), []);
    }
    for (const item of filteredAddresses()) {
      const { domain } = splitEmailAddress(item.address);
      const key = domain || props.domain.toLowerCase();
      const bucket = groups.get(key);
      if (bucket) bucket.push(item);
      else groups.set(key, [item]);
    }
    return [...groups.entries()]
      .filter(([, items]) => items.length > 0)
      .map(([domain, items]) => ({
        domain,
        items,
        unread: items.reduce((sum, item) => sum + (props.unreadByAlias[item.address] ?? 0), 0),
      }));
  });

  const showDomainGroups = createMemo(() => aliasGroups().length > 1);

  function toggleDomainGroup(domain: string) {
    setCollapsedDomains((prev) => {
      const next = new Set(prev);
      if (next.has(domain)) next.delete(domain);
      else next.add(domain);
      return next;
    });
  }

  async function handleGenerateTemp(event?: SubmitEvent) {
    event?.preventDefault();
    if (!props.onCreateTempAddress || creatingTemp()) return;
    setCreatingTemp(true);
    try {
      await props.onCreateTempAddress({
        domain: tempDomain() || props.domain || undefined,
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

  function renderAliasRow(item: AddressItem, localOnly: boolean) {
    const ttlLabel = () => formatRemainingTtl(item.expiresAt);
    const displayLabel = () => {
      if (localOnly) return splitEmailAddress(item.address).local;
      const suffix = props.domain ? `@${props.domain.toLowerCase()}` : "";
      if (suffix && item.address.toLowerCase().endsWith(suffix)) {
        return item.address.slice(0, -suffix.length);
      }
      return item.address;
    };
    return (
      <li class="alias-row-wrap">
        <button
          type="button"
          class={[
            "nav-item",
            "alias-filter-item",
            {
              active: props.selectedAddress === item.address,
              "is-context-open": contextMenu()?.item.address === item.address,
            },
          ]}
          aria-current={props.selectedAddress === item.address ? "true" : undefined}
          title={
            item.note
              ? `${item.address} — ${item.note} (Right-click for actions)`
              : `${item.address} (Right-click for actions)`
          }
          onContextMenu={(e) => handleAliasContextMenu(e, item)}
          onTouchStart={(e) => handleAliasTouchStart(e, item)}
          onTouchMove={handleAliasTouchMove}
          onTouchEnd={clearLongPress}
          onTouchCancel={clearLongPress}
          onClick={() => {
            if (suppressNextClick) {
              suppressNextClick = false;
              return;
            }
            props.onSelectAddress(item.address);
          }}
        >
          <span class="alias-label-stack">
            <span class="alias-label">{displayLabel()}</span>
            <Show when={item.note}>
              <span class="alias-note">{item.note}</span>
            </Show>
          </span>
          <span class="alias-badges">
            <Show when={item.kind === "temp"}>
              <span class="alias-badge alias-badge-temp">
                {item.purgedAt ? t("nav.badge.purged") : (ttlLabel() ?? t("nav.badge.temp"))}
              </span>
            </Show>
            <Show when={item.kind === "auto"}>
              <span class="alias-badge alias-badge-auto">{t("nav.badge.auto")}</span>
            </Show>
            <Show when={!item.enabled}>
              <span class="alias-badge alias-badge-muted">{t("nav.badge.disabled")}</span>
            </Show>
            <Show when={item.isDefault}>
              <span class="alias-badge">{t("nav.badge.default")}</span>
            </Show>
            <UnreadCount count={props.unreadByAlias[item.address] ?? 0} />
          </span>
        </button>
      </li>
    );
  }

  return (
    <div class="nav-content">
      <div class="nav-header">
        <span class="nav-brand-icon" aria-hidden="true">
          <IconBrand />
        </span>
        <div class="nav-brand-text">
          <span class="nav-brand-name">{siteName()}</span>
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
            title={`${t("nav.compose")} (c)`}
            onClick={() => props.onOpenCompose()}
          >
            <span class="nav-compose-btn-label">
              <IconCompose />
              <span>{t("nav.compose")}</span>
            </span>
          </Button>
          <Show when={props.onCreateTempAddress}>
            <Button
              type="button"
              class="nav-temp-btn"
              title={t("nav.temp")}
              aria-expanded={tempOpen() ? "true" : "false"}
              onClick={() => {
                if (!tempOpen()) {
                  setTempAutoPurge(Boolean(props.tempAutoPurge));
                  setTempDomain(props.domain);
                }
                setTempOpen((open) => !open);
              }}
            >
              <IconPlus />
              <span>{t("nav.temp")}</span>
            </Button>
          </Show>
        </div>

        <Show when={tempOpen()}>
          <form class="temp-creator-card" onSubmit={(e) => void handleGenerateTemp(e)}>
            <input
              type="text"
              class="temp-note-input"
              placeholder={t("nav.tempNotePlaceholder")}
              maxlength={80}
              disabled={creatingTemp()}
              value={tempNote()}
              onInput={(e) => setTempNote(e.currentTarget.value)}
            />
            <Show when={props.domains && props.domains.length > 1}>
              <div class="temp-domain-picker">
                <span class="temp-domain-at" aria-hidden="true">
                  @
                </span>
                <select
                  class="temp-domain-select"
                  aria-label="Domain for temporary alias"
                  disabled={creatingTemp()}
                  value={tempDomain() || props.domain}
                  onChange={(e) => setTempDomain(e.currentTarget.value)}
                >
                  <For each={props.domains}>{(d) => <option value={d}>{d}</option>}</For>
                </select>
                <IconChevronDown />
              </div>
            </Show>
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
                <span>{t("nav.autoPurgeAfterExpiry")}</span>
              </label>
            </Show>
            <div class="temp-creator-actions">
              <button type="submit" class="temp-submit-btn" disabled={creatingTemp()}>
                {creatingTemp() ? t("nav.creating") : t("nav.generateAndCopy")}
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
              <span>{folderLabel(item.id)}</span>
              <Show when={item.id === "inbox"}>
                <UnreadCount count={props.inboxUnread} />
              </Show>
            </button>
          )}
        </For>
      </nav>

      <Separator decorative class="nav-separator" />

      <div
        class="nav-section nav-aliases"
        aria-label={t("nav.aliases")}
        onScroll={() => {
          if (contextMenu()) setContextMenu(null);
        }}
      >
        <div class="nav-aliases-sticky">
          <div class="nav-section-header">
            <span class="nav-section-title">{t("nav.aliases")}</span>
            <button
              type="button"
              class="nav-manage-btn"
              onClick={() => props.onOpenSettings("aliases")}
            >
              {t("nav.manage")}
            </button>
          </div>

          <div class="alias-filter-box">
            <span class="alias-filter-icon" aria-hidden="true">
              <IconSearch />
            </span>
            <input
              type="text"
              class="alias-filter-input"
              placeholder={t("nav.filterAliases")}
              aria-label={t("nav.filterAliases")}
              value={aliasFilter()}
              onInput={(e) => setAliasFilter(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && aliasFilter()) {
                  e.preventDefault();
                  setAliasFilter("");
                }
              }}
            />
            <Show when={aliasFilter()}>
              <button
                type="button"
                class="alias-filter-clear"
                aria-label="Clear alias filter"
                onClick={() => setAliasFilter("")}
              >
                <IconClose />
              </button>
            </Show>
          </div>
        </div>

        <ul class="alias-filter-list">
          <Show when={!normalizedAliasFilter()}>
            <li>
              <button
                type="button"
                class={["nav-item", "alias-filter-item", { active: props.selectedAddress === "" }]}
                aria-current={props.selectedAddress === "" ? "true" : undefined}
                onClick={() => props.onSelectAddress("")}
              >
                <span class="alias-label">{t("nav.allAddresses")}</span>
                <UnreadCount count={props.inboxUnread} />
              </button>
            </li>
          </Show>

          <Show
            when={filteredAddresses().length > 0}
            fallback={
              <Show when={normalizedAliasFilter()}>
                <li class="alias-filter-empty">{t("nav.noMatchingAliases")}</li>
              </Show>
            }
          >
            <Show
              when={showDomainGroups()}
              fallback={
                <For each={filteredAddresses()}>{(item) => renderAliasRow(item, false)}</For>
              }
            >
              <For each={aliasGroups()}>
                {(group) => {
                  const isCollapsed = () =>
                    !normalizedAliasFilter() && collapsedDomains().has(group.domain);
                  return (
                    <li class="alias-domain-group">
                      <button
                        type="button"
                        class={["alias-domain-header", { "is-collapsed": isCollapsed() }]}
                        aria-expanded={!isCollapsed() ? "true" : "false"}
                        onClick={() => toggleDomainGroup(group.domain)}
                      >
                        <span class="alias-domain-header-chevron" aria-hidden="true">
                          <IconChevronDown />
                        </span>
                        <span class="alias-domain-header-label" title={`@${group.domain}`}>
                          @{group.domain}
                        </span>
                        <Show when={isCollapsed()}>
                          <UnreadCount count={group.unread} />
                        </Show>
                      </button>
                      <Show when={!isCollapsed()}>
                        <ul class="alias-filter-list alias-domain-sublist">
                          <For each={group.items}>{(item) => renderAliasRow(item, true)}</For>
                        </ul>
                      </Show>
                    </li>
                  );
                }}
              </For>
            </Show>
          </Show>
        </ul>
      </div>

      <div class="nav-footer">
        <div class="nav-footer-actions">
          <button type="button" class="nav-footer-btn" onClick={() => props.onOpenSettings()}>
            <IconSettings />
            <span>{t("nav.settings")}</span>
          </button>
          <button type="button" class="nav-footer-btn" onClick={() => props.onLogout()}>
            <IconLogout />
            <span>{t("nav.signOut")}</span>
          </button>
        </div>
      </div>

      <Show when={contextMenu()}>
        {(menu) => (
          <>
            <div
              class="alias-context-backdrop"
              onClick={() => setContextMenu(null)}
              onContextMenu={(e) => {
                e.preventDefault();
                setContextMenu(null);
              }}
            />
            <div
              class="alias-context-menu"
              role="menu"
              aria-label={`Actions for ${menu().item.address}`}
              style={{ left: `${menu().x}px`, top: `${menu().y}px` }}
              ref={(el) => {
                window.requestAnimationFrame(() => {
                  el.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
                });
              }}
              onKeyDown={(event) => {
                const items = Array.from(
                  event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
                );
                if (!items.length) return;
                const idx = items.indexOf(document.activeElement as HTMLButtonElement);
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  items[(idx + 1) % items.length]?.focus();
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  items[(idx - 1 + items.length) % items.length]?.focus();
                } else if (event.key === "Home") {
                  event.preventDefault();
                  items[0]?.focus();
                } else if (event.key === "End") {
                  event.preventDefault();
                  items[items.length - 1]?.focus();
                }
              }}
            >
              <div class="alias-context-header" title={menu().item.address}>
                {menu().item.address}
              </div>
              <Show when={props.onCopyAddress}>
                <button
                  type="button"
                  role="menuitem"
                  class="alias-context-item"
                  onClick={() => {
                    const address = menu().item.address;
                    setContextMenu(null);
                    void props.onCopyAddress?.(address);
                  }}
                >
                  <IconCopy />
                  <span>{t("nav.copyAddress")}</span>
                </button>
              </Show>
              <Show when={props.onToggleAddress}>
                <button
                  type="button"
                  role="menuitem"
                  class={["alias-context-item", { "is-danger": menu().item.enabled }]}
                  onClick={() => {
                    const target = menu().item;
                    setContextMenu(null);
                    void props.onToggleAddress?.(target);
                  }}
                >
                  {menu().item.enabled ? <IconSlashCircle /> : <IconCheckCircle />}
                  <span>{menu().item.enabled ? t("nav.disableAlias") : t("nav.enableAlias")}</span>
                </button>
              </Show>
              <button
                type="button"
                role="menuitem"
                class="alias-context-item"
                onClick={() => {
                  setContextMenu(null);
                  props.onOpenSettings("aliases");
                }}
              >
                <IconSettings />
                <span>{t("nav.manageAliases")}</span>
              </button>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}
