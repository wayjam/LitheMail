import { Button } from "@ui-sdk/solid/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/solid/checkbox";
import { Input, InputClear, InputGroup } from "@ui-sdk/solid/input";
import { For, Show, createSignal, onSettled } from "solid-js";
import { displayCorrespondent, extractEmailAddress, formatListDate } from "../format";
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

export interface MessageListProps {
  folder: Folder;
  selectedAddress: string;
  searchQuery: string;
  activeSearch: string;
  messages: MailSummary[];
  counts: { total: number; unread: number };
  inboxUnread: number;
  unreadOnly: boolean;
  onToggleUnread: () => void;
  addresses: AddressItem[];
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

const FOLDER_META: Record<Folder, { label: string; emptyCopy: string }> = {
  inbox: {
    label: "Inbox",
    emptyCopy: "New inbound mail will appear here automatically.",
  },
  drafts: {
    label: "Drafts",
    emptyCopy: "Saved drafts waiting to be sent will appear here.",
  },
  sent: {
    label: "Sent",
    emptyCopy: "Messages you send from this mailbox will appear here.",
  },
  archive: {
    label: "Archive",
    emptyCopy: "Archived messages move here and keep their original folder.",
  },
  trash: {
    label: "Trash",
    emptyCopy: "Messages in Trash can be restored or permanently deleted.",
  },
};

export function MessageList(props: MessageListProps) {
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [contextMenu, setContextMenu] = createSignal<{
    item: MailSummary;
    x: number;
    y: number;
  } | null>(null);

  let longPressTimer: number | undefined;
  let longPressStart: { x: number; y: number } | null = null;
  let suppressNextClick = false;

  function clearLongPress() {
    if (longPressTimer !== undefined) {
      window.clearTimeout(longPressTimer);
      longPressTimer = undefined;
    }
    longPressStart = null;
  }

  function openMenuAt(item: MailSummary, clientX: number, clientY: number) {
    const menuWidth = 216;
    const menuHeight = 224;
    const x = Math.max(8, Math.min(clientX, window.innerWidth - menuWidth - 8));
    const y = Math.max(8, Math.min(clientY, window.innerHeight - menuHeight - 8));
    setContextMenu({ item, x, y });
  }

  function handleMessageContextMenu(event: MouseEvent, item: MailSummary) {
    event.preventDefault();
    openMenuAt(item, event.clientX, event.clientY);
  }

  function handleMessageTouchStart(event: TouchEvent, item: MailSummary) {
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    clearLongPress();
    suppressNextClick = false;
    longPressStart = { x: touch.clientX, y: touch.clientY };
    longPressTimer = window.setTimeout(() => {
      longPressTimer = undefined;
      suppressNextClick = true;
      openMenuAt(item, touch.clientX, touch.clientY);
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

  const heading = () => FOLDER_META[props.folder].label;
  const correspondent = (item: MailSummary) =>
    item.originalFolder === "sent" || item.originalFolder === "drafts"
      ? displayCorrespondent(item.to || "(No recipient)")
      : displayCorrespondent(item.from);

  const hasChecked = () => props.checkedIds.size > 0;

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
            aria-label={searchOpen() ? "Hide search" : "Search messages"}
            aria-expanded={searchOpen() ? "true" : "false"}
            onClick={() => setSearchOpen((open) => !open)}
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
            <span>Unread</span>
            <span class="unread-switch-track" aria-hidden="true">
              <span class="unread-switch-thumb" />
            </span>
          </button>
          <button
            type="button"
            class="ghost-icon-btn"
            aria-label="Refresh messages"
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
            <span>Unread</span>
            <span class="unread-switch-track" aria-hidden="true">
              <span class="unread-switch-thumb" />
            </span>
          </button>
          <button
            type="button"
            class="ghost-icon-btn"
            aria-label="Refresh messages"
            title="Refresh"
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
            <span class="batch-action-count">{props.checkedIds.size} selected</span>
          </div>
          <div class="batch-action-group">
            <Show when={props.folder === "inbox"}>
              <button
                type="button"
                class="batch-pill-btn"
                onClick={() => void props.onBatchMarkRead(true)}
              >
                Read
              </button>
              <button
                type="button"
                class="batch-pill-btn"
                onClick={() => void props.onBatchMarkRead(false)}
              >
                Unread
              </button>
            </Show>
            <Show when={props.folder !== "archive" && props.folder !== "drafts"}>
              <button
                type="button"
                class="batch-pill-btn"
                onClick={() => void props.onBatchMove("archive")}
              >
                Archive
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
                  Delete
                </button>
              }
            >
              <button
                type="button"
                class="batch-pill-btn"
                onClick={() => void props.onBatchMove("trash")}
              >
                Trash
              </button>
            </Show>
            <button type="button" class="batch-pill-btn" onClick={() => props.onClearChecked()}>
              Cancel
            </button>
          </div>
        </div>
      </Show>

      <form
        class={`list-search ${searchOpen() || Boolean(props.activeSearch) ? "is-open" : ""}`}
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          props.onSearchSubmit(props.searchQuery);
        }}
      >
        <InputGroup class="list-search-group">
          <span class="list-search-icon" aria-hidden="true">
            <IconSearch />
          </span>
          <Input
            class="search-input"
            type="text"
            enterkeyhint="search"
            placeholder="Search subject, sender, or body…"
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

      <div
        class="list-scroll"
        role="region"
        aria-label="Message list"
        onScroll={() => {
          if (contextMenu()) setContextMenu(null);
        }}
      >
        <Show
          when={!props.loading || props.messages.length > 0}
          fallback={
            <div class="pane-status" role="status" aria-live="polite">
              Loading messages…
            </div>
          }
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
                          <p class="pane-empty-title">No messages in {heading().toLowerCase()}</p>
                          <p class="pane-empty-copy">
                            {props.selectedAddress
                              ? `No ${heading().toLowerCase()} messages match ${props.selectedAddress}.`
                              : FOLDER_META[props.folder].emptyCopy}
                          </p>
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
                  <div class="pane-empty-actions">
                    <Button type="button" onClick={props.onToggleUnread}>
                      Clear unread filter
                    </Button>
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
                  return (
                    <li
                      data-mail-id={item.id}
                      class={[
                        "message-row-wrap",
                        {
                          "is-checked": isChecked(),
                          "is-selected": isSelected(),
                          "is-context-open": isContextOpen(),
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
                            <span class="message-correspondent truncate">
                              {correspondent(item)}
                            </span>
                            <time class="message-date" datetime={item.date}>
                              {formatListDate(item.date)}
                            </time>
                          </span>
                          <span class="message-subject">{item.subject || "(No subject)"}</span>
                          <span class="message-preview">
                            {item.preview || "No preview available."}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                }}
              </For>
            </ul>

            <Show when={props.hasMore}>
              <div class="load-more-wrap">
                <button
                  type="button"
                  class="load-more-pill"
                  disabled={props.loadingMore}
                  onClick={() => props.onLoadMore()}
                >
                  <IconChevronDown />
                  {props.loadingMore ? "Loading earlier emails…" : "Load earlier emails"}
                </button>
              </div>
            </Show>
          </Show>
        </Show>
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
              >
                <div
                  class="alias-context-header"
                  title={target().subject || correspondent(target())}
                >
                  {target().subject || "(No subject)"}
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
