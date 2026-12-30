import { Button } from "@ui-sdk/solid/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/solid/checkbox";
import { Input, InputClear, InputGroup } from "@ui-sdk/solid/input";
import { For, Show, createEffect, createMemo, createSignal, onSettled } from "solid-js";
import { displayCorrespondent, extractEmailAddress, formatListDate } from "../format";
import { folderLabel, t } from "../i18n";
import type { AddressItem, Folder, MailMove, MailSummary } from "../types";
import {
  IconArchive,
  IconCheck,
  IconCheckCircle,
  IconChevronDown,
  IconClose,
  IconCompose,
  IconCopy,
  IconMail,
  IconMenu,
  IconRefresh,
  IconRestore,
  IconSearch,
  IconTrash,
} from "./Icons";

const LONG_PRESS_MS = 450;
const SKELETON_ROWS = [0, 1, 2, 3, 4, 5] as const;
const LOAD_MORE_SKELETON_ROWS = [0, 1] as const;

export interface MessageListProps {
  folder: Folder;
  selectedAddress: string;
  searchQuery: string;
  activeSearch: string;
  searching: boolean;
  messages: MailSummary[];
  counts: { total: number; unread: number };
  inboxUnread: number;
  unreadOnly: boolean;
  onToggleUnread: () => void;
  addresses: AddressItem[];
  domain?: string;
  domains?: string[];
  selectedId: string | null;
  checkedIds: ReadonlySet<string>;
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  onSelectMessage: (id: string) => void;
  onToggleChecked: (id: string) => void;
  onToggleSelectAll: () => void;
  onClearChecked: () => void;
  onBatchMarkRead: (read: boolean) => Promise<void> | void;
  onBatchMove: (target: MailMove) => Promise<void> | void;
  onBatchDestroy: () => Promise<void> | void;
  onQuickMarkRead?: (item: MailSummary, read: boolean) => Promise<void> | void;
  onQuickMoveMessage?: (item: MailSummary, target: MailMove) => Promise<void> | void;
  onQuickDestroyMessage?: (item: MailSummary) => Promise<void> | void;
  onSelectFolder: (folder: Folder) => void;
  onSelectAddress: (address: string) => void;
  onSearchInput: (value: string) => void;
  onSearchSubmit: (value: string) => void;
  onClearSearch: () => void;
  onRefresh: () => Promise<void> | void;
  onLoadMore: () => Promise<void> | void;
  onOpenDrawer: () => void;
  onOpenCompose: () => void;
  onNotify?: (message: string, kind?: "success" | "error") => void;
}

const FOLDER_EMPTY: Record<Folder, string> = {
  inbox: "New inbound mail will appear here automatically.",
  drafts: "Saved drafts waiting to be sent will appear here.",
  sent: "Messages you send from this mailbox will appear here.",
  archive: "Archived messages move here and keep their original folder.",
  trash: "Messages in Trash can be restored or permanently deleted.",
};

export function MessageList(props: MessageListProps) {
  const [searchOpen, setSearchOpen] = createSignal(
    Boolean(props.searchQuery || props.activeSearch),
  );
  const [contextMenu, setContextMenu] = createSignal<{
    item: MailSummary;
    x: number;
    y: number;
  } | null>(null);
  const [scrollEl, setScrollEl] = createSignal<HTMLDivElement | null>(null);
  const [sentinelEl, setSentinelEl] = createSignal<HTMLDivElement | null>(null);
  const [listEntering, setListEntering] = createSignal(false);
  const [appendedOrder, setAppendedOrder] = createSignal<ReadonlyMap<string, number>>(new Map());

  const viewKey = createMemo(
    () =>
      `${props.folder}|${props.selectedAddress}|${props.activeSearch}|${props.unreadOnly ? "1" : "0"}`,
  );

  let longPressTimer: number | undefined;
  let longPressStart: { x: number; y: number } | null = null;
  let suppressNextClick = false;
  let contextTriggerEl: HTMLElement | null = null;
  let searchFormEl: HTMLFormElement | undefined;
  let prevViewKey = "";
  let pendingViewEnter = false;
  let enterTimer: number | undefined;
  let appendTimer: number | undefined;
  let knownIds = new Set<string>();
  let wasLoading = true;
  let wasLoadingMore = false;

  function clearLongPress() {
    if (longPressTimer !== undefined) {
      window.clearTimeout(longPressTimer);
      longPressTimer = undefined;
    }
    longPressStart = null;
  }

  function triggerListEnter() {
    if (enterTimer !== undefined) {
      window.clearTimeout(enterTimer);
      enterTimer = undefined;
    }
    setListEntering(false);
    window.requestAnimationFrame(() => {
      setListEntering(true);
      enterTimer = window.setTimeout(() => {
        enterTimer = undefined;
        setListEntering(false);
      }, 260);
    });
  }

  createEffect(
    () => ({
      key: viewKey(),
      loading: props.loading,
      loadingMore: props.loadingMore,
      ids: props.messages.map((item) => item.id),
    }),
    ({ key, loading, loadingMore, ids }) => {
      if (key !== prevViewKey) {
        if (prevViewKey !== "") {
          pendingViewEnter = true;
          if (appendTimer !== undefined) {
            window.clearTimeout(appendTimer);
            appendTimer = undefined;
          }
          setAppendedOrder(new Map());
        }
        prevViewKey = key;
        if (!loading) {
          const el = scrollEl();
          if (el && pendingViewEnter) el.scrollTop = 0;
          if (pendingViewEnter) {
            triggerListEnter();
            pendingViewEnter = false;
          }
          knownIds = new Set(ids);
        }
      } else if (wasLoading && !loading) {
        const el = scrollEl();
        if (el && pendingViewEnter) el.scrollTop = 0;
        triggerListEnter();
        pendingViewEnter = false;
        knownIds = new Set(ids);
      } else if (!loading) {
        if (wasLoadingMore && !loadingMore) {
          const added = ids.filter((id) => !knownIds.has(id));
          if (added.length > 0) {
            const nextOrder = new Map<string, number>();
            added.forEach((id, idx) => {
              nextOrder.set(id, idx);
            });
            setAppendedOrder(nextOrder);
            if (appendTimer !== undefined) window.clearTimeout(appendTimer);
            appendTimer = window.setTimeout(() => {
              appendTimer = undefined;
              setAppendedOrder(new Map());
            }, 520);
          }
        }
        knownIds = new Set(ids);
      }

      wasLoading = loading;
      wasLoadingMore = loadingMore;
    },
  );

  createEffect(
    () => ({
      root: scrollEl(),
      sentinel: sentinelEl(),
      enabled: props.hasMore && !props.loadingMore && !props.loading && !props.error,
    }),
    ({ root, sentinel, enabled }) => {
      if (!enabled || !root || !sentinel || typeof IntersectionObserver === "undefined") return;
      let triggered = false;
      const observer = new IntersectionObserver(
        (entries) => {
          if (triggered) return;
          if (entries.some((entry) => entry.isIntersecting)) {
            triggered = true;
            observer.disconnect();
            void props.onLoadMore();
          }
        },
        { root, rootMargin: "180px 0px", threshold: 0 },
      );
      observer.observe(sentinel);
      return () => observer.disconnect();
    },
  );

  createEffect(
    () => Boolean(props.searchQuery || props.activeSearch),
    (hasQuery) => {
      if (hasQuery) setSearchOpen(true);
    },
  );

  function openMenuAt(
    item: MailSummary,
    clientX: number,
    clientY: number,
    trigger: HTMLElement | null,
  ) {
    const menuWidth = 216;
    const menuHeight = 224;
    const x = Math.max(8, Math.min(clientX, window.innerWidth - menuWidth - 8));
    const y = Math.max(8, Math.min(clientY, window.innerHeight - menuHeight - 8));
    contextTriggerEl = trigger;
    setContextMenu({ item, x, y });
  }

  function handleMessageContextMenu(event: MouseEvent, item: MailSummary) {
    event.preventDefault();
    openMenuAt(item, event.clientX, event.clientY, event.currentTarget as HTMLElement);
  }

  function handleMessageTouchStart(event: TouchEvent, item: MailSummary) {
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

  function handleMessageTouchMove(event: TouchEvent) {
    if (!longPressStart || event.touches.length !== 1) {
      clearLongPress();
      return;
    }
    const touch = event.touches[0];
    const dx = Math.abs(touch.clientX - longPressStart.x);
    const dy = Math.abs(touch.clientY - longPressStart.y);
    if (dx > 10 || dy > 10) clearLongPress();
  }

  async function handleCopyCorrespondent(item: MailSummary) {
    const raw =
      item.originalFolder === "sent" || item.originalFolder === "drafts" ? item.to : item.from;
    const address = extractEmailAddress(raw || "");
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      props.onNotify?.(`Copied ${address}`, "success");
    } catch {
      props.onNotify?.("Could not copy address.", "error");
    }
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
      if (enterTimer !== undefined) window.clearTimeout(enterTimer);
      if (appendTimer !== undefined) window.clearTimeout(appendTimer);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  });

  const heading = () => folderLabel(props.folder);
  const correspondent = (item: MailSummary) =>
    item.originalFolder === "sent" || item.originalFolder === "drafts"
      ? displayCorrespondent(item.to || "(No recipient)")
      : displayCorrespondent(item.from);

  const hasChecked = () => props.checkedIds.size > 0;
  const isSwitching = () => props.loading && props.messages.length > 0;
  const displaySearchQuery = () => props.searchQuery.trim() || props.activeSearch;
  const showAliasTag = createMemo(() => props.folder === "inbox" && !props.selectedAddress);
  const knownAddressMap = createMemo(
    () => new Map(props.addresses.map((item) => [item.address.toLowerCase(), item])),
  );
  const ownDomains = createMemo(() => {
    const domains = new Set<string>();
    if (props.domain) domains.add(props.domain.toLowerCase());
    for (const d of props.domains ?? []) {
      if (d) domains.add(d.toLowerCase());
    }
    for (const item of props.addresses) {
      const at = item.address.lastIndexOf("@");
      if (at > 0) domains.add(item.address.slice(at + 1).toLowerCase());
    }
    return domains;
  });

  function resolveAliasMeta(
    item: MailSummary,
  ): { local: string; domain: string; full: string; kind: AddressItem["kind"] } | null {
    let full = item.alias?.trim() || "";
    const known = knownAddressMap();
    if (!full || !full.includes("@")) {
      full = "";
      if (known.size > 0) {
        const fields = [item.to, item.cc, item.bcc];
        outer: for (const field of fields) {
          if (!field) continue;
          for (const part of field.split(/[,;]+/)) {
            const addr = extractEmailAddress(part);
            if (addr && known.has(addr.toLowerCase())) {
              full = addr;
              break outer;
            }
          }
        }
      }
    }
    if (!full && item.to?.trim()) {
      const candidate = extractEmailAddress(item.to);
      const at = candidate.lastIndexOf("@");
      const candidateDomain = at > 0 ? candidate.slice(at + 1).toLowerCase() : "";
      if (candidateDomain && ownDomains().has(candidateDomain)) {
        full = candidate;
      }
    }
    if (!full || !full.includes("@")) return null;
    const matched = known.get(full.toLowerCase());
    if (matched?.isDefault) return null;
    const at = full.lastIndexOf("@");
    const local = at > 0 ? full.slice(0, at) : full;
    const domain = at > 0 ? full.slice(at) : "";
    return { local, domain, full, kind: matched?.kind };
  }

  return (
    <section class="list-pane" aria-label={`${heading()} messages`}>
      {/* Mobile Tier 1: 48px compact top bar */}
      <header class="mobile-top-bar">
        <div class="mobile-top-left">
          <button
            type="button"
            class="ghost-icon-btn"
            aria-label="Open mailbox navigation"
            onClick={() => props.onOpenDrawer()}
          >
            <IconMenu />
          </button>
          <h1 class="mobile-folder-title">{heading()}</h1>
          <Show when={props.folder === "inbox" && props.inboxUnread > 0}>
            <span class="mobile-unread-chip">
              {props.inboxUnread}
              <span class="sr-only"> unread</span>
            </span>
          </Show>
        </div>
        <div class="mobile-top-actions">
          <button
            type="button"
            class="ghost-icon-btn"
            data-mobile-search-toggle
            aria-label={searchOpen() ? "Hide search" : "Search messages"}
            aria-expanded={searchOpen() ? "true" : "false"}
            onClick={() => {
              if (searchOpen()) {
                if (props.searchQuery || props.activeSearch) {
                  props.onClearSearch();
                }
                setSearchOpen(false);
              } else {
                setSearchOpen(true);
                window.requestAnimationFrame(() => {
                  searchFormEl?.querySelector<HTMLInputElement>(".search-input")?.focus();
                });
              }
            }}
          >
            <IconSearch />
          </button>
          <button
            type="button"
            class="mobile-compose-btn"
            aria-label="Compose message"
            onClick={() => props.onOpenCompose()}
          >
            <IconCompose />
          </button>
        </div>
      </header>

      {/* Mobile Tier 2: 38px compact filter bar */}
      <div class="mobile-filter-bar">
        <label class="alias-select-wrap">
          <span class="sr-only">Filter by alias</span>
          <select
            class="alias-select"
            value={props.selectedAddress}
            onChange={(event) => props.onSelectAddress(event.currentTarget.value)}
          >
            <option value="">All aliases</option>
            <For each={props.addresses}>
              {(item) => <option value={item.address}>{item.address}</option>}
            </For>
          </select>
          <IconChevronDown />
        </label>
        <div class="mobile-filter-right">
          <button
            type="button"
            class="unread-toggle"
            aria-pressed={props.unreadOnly ? "true" : "false"}
            onClick={props.onToggleUnread}
          >
            <span>{t("list.unread")}</span>
            <span class="unread-switch-track" aria-hidden="true">
              <span class="unread-switch-thumb" />
            </span>
          </button>
          <button
            type="button"
            class="ghost-icon-btn"
            aria-label={t("list.refresh")}
            disabled={props.refreshing}
            onClick={() => props.onRefresh()}
          >
            <IconRefresh />
          </button>
        </div>
      </div>

      {/* Desktop / Tablet single-row header */}
      <header class="list-header">
        <div class="list-header-left">
          <button
            type="button"
            class="ghost-icon-btn drawer-only"
            aria-label="Open mailbox navigation"
            onClick={() => props.onOpenDrawer()}
          >
            <IconMenu />
          </button>
          <div class="list-title-group">
            <h1 class="list-title">{heading()}</h1>
            <Show when={props.selectedAddress}>
              <span class="list-subtitle">{props.selectedAddress}</span>
            </Show>
          </div>
        </div>
        <div class="list-header-actions">
          <button
            type="button"
            class="unread-toggle"
            aria-pressed={props.unreadOnly ? "true" : "false"}
            onClick={props.onToggleUnread}
          >
            <span>{t("list.unread")}</span>
            <span class="unread-switch-track" aria-hidden="true">
              <span class="unread-switch-thumb" />
            </span>
          </button>
          <button
            type="button"
            class="ghost-icon-btn"
            aria-label={t("list.refresh")}
            title={t("list.refresh")}
            disabled={props.refreshing}
            onClick={() => props.onRefresh()}
          >
            <IconRefresh />
          </button>
        </div>
      </header>

      <Show when={hasChecked()}>
        <div class="batch-action-bar">
          <div class="batch-action-group">
            <button type="button" class="batch-pill-btn" onClick={() => props.onToggleSelectAll()}>
              {props.checkedIds.size === props.messages.length ? "None" : "All"}
            </button>
            <span class="batch-action-count">
              {t("list.selectedCount", { count: props.checkedIds.size })}
            </span>
          </div>
          <div class="batch-action-group">
            <Show when={props.folder === "inbox"}>
              <button
                type="button"
                class="batch-pill-btn"
                onClick={() => void props.onBatchMarkRead(true)}
              >
                {t("list.markRead")}
              </button>
              <button
                type="button"
                class="batch-pill-btn"
                onClick={() => void props.onBatchMarkRead(false)}
              >
                {t("list.markUnread")}
              </button>
            </Show>
            <Show when={props.folder !== "archive" && props.folder !== "drafts"}>
              <button
                type="button"
                class="batch-pill-btn"
                onClick={() => void props.onBatchMove("archive")}
              >
                {t("list.archive")}
              </button>
            </Show>
            <Show
              when={props.folder !== "trash" && props.folder !== "drafts"}
              fallback={
                <button
                  type="button"
                  class="batch-pill-btn batch-pill-danger"
                  onClick={() => void props.onBatchDestroy()}
                >
                  {t("list.delete")}
                </button>
              }
            >
              <button
                type="button"
                class="batch-pill-btn"
                onClick={() => void props.onBatchMove("trash")}
              >
                {t("list.trash")}
              </button>
            </Show>
            <button type="button" class="batch-pill-btn" onClick={() => props.onClearChecked()}>
              Cancel
            </button>
          </div>
        </div>
      </Show>

      <form
        ref={(el) => {
          searchFormEl = el;
        }}
        class={`list-search ${searchOpen() || Boolean(props.searchQuery) || Boolean(props.activeSearch) ? "is-open" : ""}`}
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          props.onSearchSubmit(props.searchQuery);
        }}
      >
        <InputGroup class={["list-search-group", { "is-searching": props.searching }]}>
          <span class="list-search-icon" aria-hidden="true">
            <Show when={props.searching} fallback={<IconSearch />}>
              <span class="search-spinner" />
            </Show>
          </span>
          <Input
            class="search-input"
            type="text"
            enterkeyhint="search"
            placeholder={t("list.searchPlaceholder")}
            aria-label="Search messages by subject, sender, or body"
            value={props.searchQuery}
            onValueChange={(next, details) => {
              if (details.reason === "clear-press") {
                props.onClearSearch();
              } else {
                props.onSearchInput(next);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && props.searchQuery) {
                event.preventDefault();
                props.onClearSearch();
                setSearchOpen(false);
              }
            }}
          />
          <Show
            when={props.searchQuery}
            fallback={
              <kbd class="kbd-hint list-search-kbd desktop-only" aria-hidden="true">
                /
              </kbd>
            }
          >
            <InputClear aria-label="Clear search">
              <IconClose />
            </InputClear>
          </Show>
        </InputGroup>
        <Show when={props.searching && displaySearchQuery()}>
          {(query) => (
            <div class="list-search-status" role="status" aria-live="polite">
              <span class="search-status-dot" aria-hidden="true" />
              <span class="truncate">Searching for “{query()}”…</span>
            </div>
          )}
        </Show>
      </form>

      <Show when={props.error}>
        {(err) => (
          <div class="pane-error" role="alert">
            <span>{err()}</span>
            <Button type="button" onClick={() => props.onRefresh()}>
              Retry
            </Button>
          </div>
        )}
      </Show>

      <div class="list-scroll-shell">
        <Show when={props.loading || props.refreshing || props.searching}>
          <div
            class={["list-loading-bar", { "is-searching": props.searching }]}
            aria-hidden="true"
          />
        </Show>

        <div
          ref={(el) => setScrollEl(el)}
          class="list-scroll"
          role="region"
          aria-label="Message list"
          aria-busy={props.loading || props.searching || props.loadingMore ? "true" : undefined}
          onScroll={() => {
            if (contextMenu()) setContextMenu(null);
          }}
        >
          <Show
            when={(!props.loading && !props.searching) || props.messages.length > 0}
            fallback={
              <ul
                class="message-skeleton-list"
                role={props.searching ? undefined : "status"}
                aria-live={props.searching ? undefined : "polite"}
                aria-label={props.searching ? undefined : "Loading messages"}
                aria-hidden={props.searching ? "true" : undefined}
              >
                <Show when={!props.searching}>
                  <span class="sr-only">Loading messages…</span>
                </Show>
                <For each={SKELETON_ROWS}>
                  {() => (
                    <li class="message-skeleton-row" aria-hidden="true">
                      <span class="skeleton-dot" />
                      <span class="skeleton-main">
                        <span class="skeleton-top">
                          <span class="skeleton-bar skeleton-sender" />
                          <span class="skeleton-bar skeleton-date" />
                        </span>
                        <span class="skeleton-bar skeleton-subject" />
                        <span class="skeleton-bar skeleton-preview" />
                      </span>
                    </li>
                  )}
                </For>
              </ul>
            }
          >
            <div
              class={[
                "list-scroll-body",
                {
                  "is-switching": isSwitching(),
                  "is-entering": listEntering(),
                },
              ]}
            >
              <Show
                when={props.messages.length > 0}
                fallback={
                  <div class="pane-empty">
                    <Show
                      when={props.unreadOnly}
                      fallback={
                        <Show
                          when={props.activeSearch}
                          fallback={
                            <>
                              <p class="pane-empty-title">
                                No messages in {heading().toLowerCase()}
                              </p>
                              <p class="pane-empty-copy">
                                {props.selectedAddress
                                  ? `No ${heading().toLowerCase()} messages match ${props.selectedAddress}.`
                                  : FOLDER_EMPTY[props.folder]}
                              </p>
                              <Show when={props.selectedAddress}>
                                <div class="pane-empty-actions">
                                  <Button type="button" onClick={() => props.onSelectAddress("")}>
                                    Show all addresses
                                  </Button>
                                </div>
                              </Show>
                            </>
                          }
                        >
                          {(query) => (
                            <>
                              <p class="pane-empty-title">No matching messages</p>
                              <p class="pane-empty-copy">
                                No {heading().toLowerCase()} messages match “{query()}”.
                              </p>
                              <div class="pane-empty-actions">
                                <Button type="button" onClick={() => props.onClearSearch()}>
                                  Clear search
                                </Button>
                              </div>
                            </>
                          )}
                        </Show>
                      }
                    >
                      <p class="pane-empty-title">
                        {props.activeSearch ? "No matching unread messages" : "No unread messages"}
                      </p>
                      <Show when={props.activeSearch}>
                        {(query) => (
                          <p class="pane-empty-copy">
                            No unread {heading().toLowerCase()} messages match “{query()}”.
                          </p>
                        )}
                      </Show>
                      <div class="pane-empty-actions">
                        <Button type="button" onClick={props.onToggleUnread}>
                          Clear unread filter
                        </Button>
                        <Show when={props.activeSearch}>
                          <Button type="button" onClick={() => props.onClearSearch()}>
                            Clear search
                          </Button>
                        </Show>
                      </div>
                    </Show>
                  </div>
                }
              >
                <ul class={["message-list", { "has-selection": hasChecked() }]}>
                  <For each={props.messages}>
                    {(item) => {
                      const isChecked = () => props.checkedIds.has(item.id);
                      const isSelected = () => props.selectedId === item.id;
                      const isContextOpen = () => contextMenu()?.item.id === item.id;
                      const appendIndex = () => appendedOrder().get(item.id);
                      const isAppended = () => appendIndex() !== undefined;
                      return (
                        <li
                          data-mail-id={item.id}
                          style={
                            isAppended()
                              ? { "--row-enter-delay": `${Math.min(appendIndex() ?? 0, 6) * 24}ms` }
                              : undefined
                          }
                          class={[
                            "message-row-wrap",
                            {
                              "is-checked": isChecked(),
                              "is-selected": isSelected(),
                              "is-context-open": isContextOpen(),
                              "is-appended": isAppended(),
                            },
                          ]}
                        >
                          <div class="message-check-slot" onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={isChecked()}
                              onCheckedChange={() => props.onToggleChecked(item.id)}
                              aria-label={`Select ${item.subject || "message"}`}
                            >
                              <CheckboxIndicator>
                                <IconCheck />
                              </CheckboxIndicator>
                            </Checkbox>
                          </div>
                          <button
                            type="button"
                            class={[
                              "message-row",
                              {
                                unread: item.unread,
                                selected: props.selectedId === item.id,
                              },
                            ]}
                            aria-current={props.selectedId === item.id ? "true" : undefined}
                            onContextMenu={(e) => handleMessageContextMenu(e, item)}
                            onTouchStart={(e) => handleMessageTouchStart(e, item)}
                            onTouchMove={handleMessageTouchMove}
                            onTouchEnd={clearLongPress}
                            onTouchCancel={clearLongPress}
                            onClick={() => {
                              if (suppressNextClick) {
                                suppressNextClick = false;
                                return;
                              }
                              props.onSelectMessage(item.id);
                            }}
                          >
                            <span class="message-leading">
                              <Show when={item.unread}>
                                <span class="unread-dot" aria-label="Unread" />
                              </Show>
                            </span>
                            <span class="message-main">
                              <span class="message-row-top">
                                <span class="message-correspondent-wrap">
                                  <span class="message-correspondent truncate">
                                    {correspondent(item)}
                                  </span>
                                  <Show when={(item.threadCount ?? 1) > 1}>
                                    <span
                                      class="message-thread-count"
                                      title={`${item.threadCount} messages in conversation`}
                                    >
                                      {item.threadCount}
                                    </span>
                                  </Show>
                                </span>
                                <time class="message-date" datetime={item.date}>
                                  {formatListDate(item.date)}
                                </time>
                              </span>
                              <span class="message-subject">
                                {item.subject || t("list.noSubject")}
                              </span>
                              <span class="message-row-bottom">
                                <span class="message-preview">
                                  {item.preview || "No preview available."}
                                </span>
                                <Show when={props.folder === "sent" && item.deliveryStatus}>
                                  {(status) => (
                                    <span
                                      class={`delivery-status-pill is-${status()}`}
                                      title={item.deliveryDetail || `Delivery status: ${status()}`}
                                    >
                                      {status() === "delivered"
                                        ? "Delivered"
                                        : status() === "bounced"
                                          ? "Bounced"
                                          : status() === "complained"
                                            ? "Spam report"
                                            : status() === "delayed"
                                              ? "Delayed"
                                              : status() === "failed"
                                                ? "Failed"
                                                : "Sent"}
                                    </span>
                                  )}
                                </Show>
                              </span>
                              <Show when={showAliasTag() ? resolveAliasMeta(item) : null}>
                                {(meta) => (
                                  <span
                                    class="message-alias-meta"
                                    title={`Delivered to ${meta().full}`}
                                  >
                                    <Show when={meta().kind === "temp"}>
                                      <span class="message-alias-dot is-temp" aria-hidden="true" />
                                    </Show>
                                    <Show when={meta().kind === "auto"}>
                                      <span class="message-alias-dot is-auto" aria-hidden="true" />
                                    </Show>
                                    <span class="message-alias-kw">to</span>
                                    <span class="message-alias-address">
                                      <span class="message-alias-local">{meta().local}</span>
                                      <span class="message-alias-domain">{meta().domain}</span>
                                    </span>
                                  </span>
                                )}
                              </Show>
                            </span>
                          </button>
                        </li>
                      );
                    }}
                  </For>
                </ul>

                <Show when={props.hasMore}>
                  <div ref={(el) => setSentinelEl(el)} class="load-more-sentinel">
                    <Show
                      when={props.loadingMore}
                      fallback={
                        <div class="load-more-wrap">
                          <button
                            type="button"
                            class="load-more-pill"
                            onClick={() => props.onLoadMore()}
                          >
                            <IconChevronDown />
                            Load earlier emails
                          </button>
                        </div>
                      }
                    >
                      <div class="load-more-loading" role="status" aria-live="polite">
                        <ul class="message-skeleton-list is-compact" aria-hidden="true">
                          <For each={LOAD_MORE_SKELETON_ROWS}>
                            {() => (
                              <li class="message-skeleton-row">
                                <span class="skeleton-dot" />
                                <span class="skeleton-main">
                                  <span class="skeleton-top">
                                    <span class="skeleton-bar skeleton-sender" />
                                    <span class="skeleton-bar skeleton-date" />
                                  </span>
                                  <span class="skeleton-bar skeleton-subject" />
                                  <span class="skeleton-bar skeleton-preview" />
                                </span>
                              </li>
                            )}
                          </For>
                        </ul>
                        <div class="load-more-status">
                          <span class="load-more-spinner" aria-hidden="true" />
                          <span>{t("list.loadingMore")}</span>
                        </div>
                      </div>
                    </Show>
                  </div>
                </Show>
              </Show>
            </div>
          </Show>
        </div>
      </div>

      <Show when={contextMenu()}>
        {(menu) => {
          const target = () => menu().item;
          const isChecked = () => props.checkedIds.has(target().id);
          const isOutgoing = () =>
            target().originalFolder === "sent" || target().originalFolder === "drafts";
          return (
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
                aria-label={`Actions for ${target().subject || "message"}`}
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
                <div
                  class="alias-context-header"
                  title={target().subject || correspondent(target())}
                >
                  {target().subject || t("list.noSubject")}
                </div>
                <Show when={props.folder === "inbox" && props.onQuickMarkRead}>
                  <button
                    type="button"
                    role="menuitem"
                    class="alias-context-item"
                    onClick={() => {
                      const item = target();
                      setContextMenu(null);
                      void props.onQuickMarkRead?.(item, item.unread);
                    }}
                  >
                    <IconMail />
                    <span>{target().unread ? "Mark as read" : "Mark as unread"}</span>
                  </button>
                </Show>
                <button
                  type="button"
                  role="menuitem"
                  class="alias-context-item"
                  onClick={() => {
                    const id = target().id;
                    setContextMenu(null);
                    props.onToggleChecked(id);
                  }}
                >
                  <IconCheckCircle />
                  <span>{isChecked() ? "Deselect" : "Select"}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  class="alias-context-item"
                  onClick={() => {
                    const item = target();
                    setContextMenu(null);
                    void handleCopyCorrespondent(item);
                  }}
                >
                  <IconCopy />
                  <span>{isOutgoing() ? "Copy recipient" : "Copy sender"}</span>
                </button>
                <Show
                  when={
                    props.onQuickMoveMessage &&
                    props.folder !== "archive" &&
                    props.folder !== "drafts"
                  }
                >
                  <button
                    type="button"
                    role="menuitem"
                    class="alias-context-item"
                    onClick={() => {
                      const item = target();
                      setContextMenu(null);
                      void props.onQuickMoveMessage?.(item, "archive");
                    }}
                  >
                    <IconArchive />
                    <span>Archive</span>
                  </button>
                </Show>
                <Show
                  when={
                    props.onQuickMoveMessage &&
                    (props.folder === "archive" || props.folder === "trash")
                  }
                >
                  <button
                    type="button"
                    role="menuitem"
                    class="alias-context-item"
                    onClick={() => {
                      const item = target();
                      setContextMenu(null);
                      void props.onQuickMoveMessage?.(item, "restore");
                    }}
                  >
                    <IconRestore />
                    <span>Restore</span>
                  </button>
                </Show>
                <Show
                  when={props.folder !== "trash" && props.folder !== "drafts"}
                  fallback={
                    <Show when={props.onQuickDestroyMessage}>
                      <button
                        type="button"
                        role="menuitem"
                        class="alias-context-item is-danger"
                        onClick={() => {
                          const item = target();
                          setContextMenu(null);
                          void props.onQuickDestroyMessage?.(item);
                        }}
                      >
                        <IconTrash />
                        <span>Delete permanently</span>
                      </button>
                    </Show>
                  }
                >
                  <Show when={props.onQuickMoveMessage}>
                    <button
                      type="button"
                      role="menuitem"
                      class="alias-context-item is-danger"
                      onClick={() => {
                        const item = target();
                        setContextMenu(null);
                        void props.onQuickMoveMessage?.(item, "trash");
                      }}
                    >
                      <IconTrash />
                      <span>Move to Trash</span>
                    </button>
                  </Show>
                </Show>
              </div>
            </>
          );
        }}
      </Show>
    </section>
  );
}
