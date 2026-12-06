import { Button } from "@ui-sdk/solid/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/solid/checkbox";
import { Input, InputClear, InputGroup } from "@ui-sdk/solid/input";
import { For, Show, createSignal } from "solid-js";
import { displayCorrespondent, formatListDate } from "../format";
import type { AddressItem, Folder, MailMove, MailSummary } from "../types";
import { findVerificationCode } from "../verification-code";
import {
  IconCheck,
  IconChevronDown,
  IconClose,
  IconCompose,
  IconCopy,
  IconMenu,
  IconRefresh,
  IconSearch,
} from "./Icons";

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
        <div
          class="batch-action-bar"
          style={{
            display: "flex",
            "align-items": "center",
            "justify-content": "space-between",
            padding: "6px 14px",
            "border-bottom": "1px solid var(--border-subtle)",
            "font-size": "12px",
            gap: "8px",
            "flex-wrap": "wrap",
          }}
        >
          <div style={{ display: "flex", "align-items": "center", gap: "8px" }}>
            <button type="button" class="nc-btn-sm" onClick={() => props.onToggleSelectAll()}>
              {props.checkedIds.size === props.messages.length ? "None" : "All"}
            </button>
            <span>{props.checkedIds.size} selected</span>
          </div>
          <div
            style={{ display: "flex", "align-items": "center", gap: "6px", "flex-wrap": "wrap" }}
          >
            <Show when={props.folder === "inbox"}>
              <button
                type="button"
                class="nc-btn-sm"
                onClick={() => void props.onBatchMarkRead(true)}
              >
                Read
              </button>
              <button
                type="button"
                class="nc-btn-sm"
                onClick={() => void props.onBatchMarkRead(false)}
              >
                Unread
              </button>
            </Show>
            <Show when={props.folder !== "archive" && props.folder !== "drafts"}>
              <button
                type="button"
                class="nc-btn-sm"
                onClick={() => void props.onBatchMove("archive")}
              >
                Archive
              </button>
            </Show>
            <Show
              when={props.folder !== "trash" && props.folder !== "drafts"}
              fallback={
                <button type="button" class="nc-btn-sm" onClick={() => void props.onBatchDestroy()}>
                  Delete
                </button>
              }
            >
              <button
                type="button"
                class="nc-btn-sm"
                onClick={() => void props.onBatchMove("trash")}
              >
                Trash
              </button>
            </Show>
            <button type="button" class="nc-btn-sm" onClick={() => props.onClearChecked()}>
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

      <div class="list-scroll" role="region" aria-label="Message list">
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
            <ul class="message-list">
              <For each={props.messages}>
                {(item) => {
                  const otp = () => findVerificationCode(item.subject, item.preview, null);
                  return (
                    <li class="message-row-wrap" style={{ position: "relative" }}>
                      <div
                        style={{
                          position: "absolute",
                          left: "10px",
                          top: "14px",
                          "z-index": "2",
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          checked={props.checkedIds.has(item.id)}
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
                        style={{ "padding-left": "34px" }}
                        aria-current={props.selectedId === item.id ? "true" : undefined}
                        onClick={() => props.onSelectMessage(item.id)}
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
                      <Show when={otp()}>
                        {(code) => (
                          <button
                            type="button"
                            class="list-otp-pill"
                            title={`Copy verification code ${code()}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void navigator.clipboard.writeText(code()).then(
                                () => props.onNotify?.(`Copied code ${code()}`, "success"),
                                () => props.onNotify?.("Could not copy code.", "error"),
                              );
                            }}
                          >
                            <IconCopy />
                            <span>
                              Code: <code>{code()}</code>
                            </span>
                          </button>
                        )}
                      </Show>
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
    </section>
  );
}
