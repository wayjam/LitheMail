import { Button } from "@ui-sdk/solid/button";
import { OTPInput, OTPInputGroup, OTPInputSeparator, OTPInputSlot } from "@ui-sdk/solid/otp-input";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/solid/segmented-control";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { attachmentUrl, rawMailUrl } from "../api";
import {
  displayCorrespondent,
  extractEmailAddress,
  formatBytes,
  formatFullDate,
  formatListDate,
} from "../format";
import { folderLabel, t } from "../i18n";
import { bodyFormatPreference } from "../preferences";
import { buildRouteUrl, parseCurrentRoute } from "../router";
import { buildSandboxedHtmlDocument } from "../sandbox";
import { themePreference } from "../theme";
import type { Folder, MailDetail, MailMove, MailSummary } from "../types";
import { findVerificationCode } from "../verification-code";
import {
  IconArchive,
  IconBack,
  IconCheck,
  IconCompose,
  IconCopy,
  IconDownload,
  IconFileCode,
  IconLink,
  IconMail,
  IconPaperclip,
  IconReply,
  IconRestore,
  IconSent,
  IconTrash,
} from "./Icons";

export interface MessageReaderProps {
  folder: Folder;
  previewSummary?: MailSummary | null;
  message: MailDetail | null;
  threadMessages?: MailDetail[];
  onSelectThreadMessage?: (id: string) => void;
  loading: boolean;
  moving: boolean;
  error: string | null;
  onBack: () => void;
  onReply: (message: MailDetail) => void;
  onForward: (message: MailDetail) => void;
  onEditDraft?: (message: MailDetail) => void;
  onMarkUnread: (message: MailDetail) => Promise<void> | void;
  onMove: (message: MailDetail, target: MailMove) => Promise<void> | void;
  onDestroy: (message: MailDetail) => Promise<void> | void;
  onRetry: () => void;
  onNotify: (text: string, kind?: "success" | "error") => void;
}

type BodyMode = "plain" | "html";

export function MessageReader(props: MessageReaderProps) {
  const [formatOverride, setFormatOverride] = createSignal<{ id: string; mode: BodyMode }>();
  const [copiedLink, setCopiedLink] = createSignal(false);
  const [copiedCode, setCopiedCode] = createSignal(false);
  const [iframeHeight, setIframeHeight] = createSignal<number>();
  let scrollPane: HTMLDivElement | undefined;
  let sandboxFrame: HTMLIFrameElement | undefined;

  createEffect(
    () => undefined,
    () => {
      const onMessage = (event: MessageEvent) => {
        if (!sandboxFrame || event.source !== sandboxFrame.contentWindow) return;
        const data = event.data as { type?: unknown; height?: unknown } | null;
        if (data?.type !== "lithemail:resize" || typeof data.height !== "number") return;
        if (!Number.isFinite(data.height) || data.height <= 0) return;
        setIframeHeight(Math.max(120, Math.min(Math.ceil(data.height), 20000)));
      };
      window.addEventListener("message", onMessage);
      return () => window.removeEventListener("message", onMessage);
    },
  );

  const hasText = createMemo(() => {
    const msg = props.message;
    return Boolean(msg?.text && msg.text.trim().length > 0);
  });

  const hasHtml = createMemo(() => {
    const msg = props.message;
    return Boolean(msg?.html && msg.html.trim().length > 0);
  });

  const verificationCode = createMemo(() => {
    const msg = props.message;
    return msg?.originalFolder === "inbox"
      ? findVerificationCode(msg.subject, msg.text, msg.html)
      : null;
  });

  const bodyMode = () => {
    const override = formatOverride();
    if (override && override.id === props.message?.id) return override.mode;
    const preferred = bodyFormatPreference();
    if (preferred === "html") return hasHtml() ? "html" : "plain";
    return hasText() ? "plain" : hasHtml() ? "html" : "plain";
  };

  createEffect(
    () => props.message?.id,
    () => {
      setFormatOverride(undefined);
      setCopiedLink(false);
      setCopiedCode(false);
      setIframeHeight(undefined);
      if (scrollPane) scrollPane.scrollTop = 0;
    },
  );

  const sandboxDoc = createMemo(() => {
    const msg = props.message;
    if (!msg || !msg.html || bodyMode() !== "html") return "";
    return buildSandboxedHtmlDocument(msg.html, themePreference());
  });

  async function copyPermalink(id: string) {
    const route = parseCurrentRoute();
    const relative = buildRouteUrl({
      ...route,
      mailId: id,
      settingsOpen: false,
    });
    const permalink = new URL(relative, window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(permalink);
      setCopiedLink(true);
      props.onNotify("Message link copied");
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      props.onNotify("Copy failed. Use the browser address bar.", "error");
    }
  }

  async function copyVerificationCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      props.onNotify("Verification code copied");
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      props.onNotify("Could not copy the code. Select it to copy manually.", "error");
    }
  }

  return (
    <main class="reader-pane" aria-label="Message reader">
      <Show when={props.loading && props.message}>
        <div class="reader-switch-status" role="status">
          <span class="sr-only">Loading message…</span>
        </div>
      </Show>
      <Show
        when={!props.loading || props.message}
        fallback={
          <div class="reader-placeholder" role="status" aria-live="polite">
            <span class="sr-only">Loading message…</span>
            <div class="mobile-reader-bar">
              <button
                type="button"
                class="mobile-back-btn"
                aria-label={`${t("reader.back")} ${folderLabel(props.folder)}`}
                onClick={() => props.onBack()}
              >
                <IconBack />
                <span>{folderLabel(props.folder)}</span>
              </button>
            </div>
            <Show
              when={props.previewSummary}
              fallback={
                <div class="reader-skeleton" aria-hidden="true">
                  <div class="reader-skeleton-toolbar desktop-only">
                    <span class="skeleton-bar reader-skeleton-btn" />
                    <span class="skeleton-bar reader-skeleton-btn" />
                    <span class="skeleton-bar reader-skeleton-btn" />
                  </div>
                  <div class="reader-skeleton-sheet">
                    <span class="skeleton-bar reader-skeleton-subject" />
                    <div class="reader-skeleton-meta">
                      <span class="reader-skeleton-avatar" />
                      <div class="reader-skeleton-sender-stack">
                        <span class="skeleton-bar reader-skeleton-sender" />
                        <span class="skeleton-bar reader-skeleton-to" />
                      </div>
                      <span class="skeleton-bar reader-skeleton-date" />
                    </div>
                    <div class="reader-skeleton-body">
                      <span class="skeleton-bar reader-skeleton-line w-full" />
                      <span class="skeleton-bar reader-skeleton-line w-92" />
                      <span class="skeleton-bar reader-skeleton-line w-80" />
                      <span class="skeleton-bar reader-skeleton-line w-96" />
                      <span class="skeleton-bar reader-skeleton-line w-60" />
                    </div>
                  </div>
                </div>
              }
            >
              {(summary) => {
                const primaryParty = () =>
                  summary().originalFolder === "sent" || summary().originalFolder === "drafts"
                    ? summary().to || "(No recipient)"
                    : summary().from;
                return (
                  <>
                    <div class="reader-skeleton-toolbar desktop-only" aria-hidden="true">
                      <span class="skeleton-bar reader-skeleton-btn" />
                      <span class="skeleton-bar reader-skeleton-btn" />
                      <span class="skeleton-bar reader-skeleton-btn" />
                    </div>
                    <div class="reader-scroll">
                      <div class="reader-sheet">
                        <h2 class="reader-subject">{summary().subject || "(No subject)"}</h2>
                        <div class="reader-meta-block">
                          <div class="reader-meta-row">
                            <span class="reader-avatar" aria-hidden="true">
                              {(
                                displayCorrespondent(primaryParty()).trim()[0] || "?"
                              ).toUpperCase()}
                            </span>
                            <div class="reader-meta-content">
                              <div class="reader-meta-primary">
                                <div class="reader-sender-line">
                                  <span class="reader-sender-name">
                                    {displayCorrespondent(primaryParty())}
                                  </span>
                                  <Show
                                    when={
                                      extractEmailAddress(primaryParty()) &&
                                      displayCorrespondent(primaryParty()).toLowerCase() !==
                                        extractEmailAddress(primaryParty()).toLowerCase()
                                    }
                                  >
                                    <span class="reader-sender-address">
                                      &lt;{extractEmailAddress(primaryParty())}&gt;
                                    </span>
                                  </Show>
                                </div>
                                <time class="reader-sender-date" datetime={summary().date}>
                                  {formatListDate(summary().date)}
                                </time>
                              </div>
                              <div class="reader-meta-secondary">
                                <div class="reader-to-group">
                                  <span class="reader-to">
                                    {t("reader.to")}: {summary().to || "—"}
                                  </span>
                                  <span class="reader-chip">{folderLabel(summary().folder)}</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                        <div class="reader-skeleton-body" aria-hidden="true">
                          <span class="skeleton-bar reader-skeleton-line w-full" />
                          <span class="skeleton-bar reader-skeleton-line w-92" />
                          <span class="skeleton-bar reader-skeleton-line w-80" />
                          <span class="skeleton-bar reader-skeleton-line w-96" />
                          <span class="skeleton-bar reader-skeleton-line w-60" />
                        </div>
                      </div>
                    </div>
                  </>
                );
              }}
            </Show>
          </div>
        }
      >
        <Show
          when={!props.error}
          fallback={
            <div class="reader-placeholder">
              <div class="mobile-reader-bar">
                <button
                  type="button"
                  class="mobile-back-btn"
                  aria-label={`${t("reader.back")} ${folderLabel(props.folder)}`}
                  onClick={() => props.onBack()}
                >
                  <IconBack />
                  <span>{folderLabel(props.folder)}</span>
                </button>
              </div>
              <div class="pane-error" role="alert">
                <span>{props.error}</span>
                <Button type="button" onClick={() => props.onRetry()}>
                  {t("reader.retry")}
                </Button>
              </div>
            </div>
          }
        >
          <Show
            when={props.message}
            fallback={
              <div class="reader-empty">
                <span class="reader-empty-icon" aria-hidden="true">
                  <IconMail />
                </span>
                <p class="pane-empty-title">{t("reader.emptyTitle")}</p>
                <p class="pane-empty-copy">{t("reader.emptyDesc")}</p>
                <div class="reader-empty-hints desktop-only" aria-hidden="true">
                  <span class="reader-empty-hint">
                    <kbd class="kbd-hint">j</kbd>
                    <kbd class="kbd-hint">k</kbd>
                    <span>Navigate</span>
                  </span>
                  <span class="reader-empty-hint">
                    <kbd class="kbd-hint">/</kbd>
                    <span>Search</span>
                  </span>
                  <span class="reader-empty-hint">
                    <kbd class="kbd-hint">c</kbd>
                    <span>Compose</span>
                  </span>
                </div>
              </div>
            }
          >
            {(msg) => {
              const primaryParty = () =>
                msg().originalFolder === "sent" || msg().originalFolder === "drafts"
                  ? msg().to || "(No recipient)"
                  : msg().from;
              return (
                <article class="reader-article" aria-busy={props.loading ? "true" : undefined}>
                  <header class="reader-toolbar">
                    <div class="reader-toolbar-left">
                      <button
                        type="button"
                        class="mobile-back-btn mobile-only"
                        aria-label={`${t("reader.back")} ${folderLabel(props.folder)}`}
                        onClick={() => props.onBack()}
                      >
                        <IconBack />
                        <span>{folderLabel(props.folder)}</span>
                      </button>
                      <Show
                        when={msg().folder === "drafts" && props.onEditDraft}
                        fallback={
                          <div style={{ display: "flex", gap: "6px" }}>
                            <button
                              type="button"
                              class="reader-reply-btn desktop-only"
                              title={`${t("reader.reply")} (r)`}
                              disabled={props.loading}
                              onClick={() => props.onReply(msg())}
                            >
                              <IconReply />
                              <span>{t("reader.reply")}</span>
                            </button>
                            <button
                              type="button"
                              class="reader-reply-btn desktop-only"
                              title={t("reader.forward")}
                              disabled={props.loading}
                              onClick={() => props.onForward(msg())}
                            >
                              <IconSent />
                              <span>{t("reader.forward")}</span>
                            </button>
                          </div>
                        }
                      >
                        <button
                          type="button"
                          class="reader-reply-btn desktop-only"
                          disabled={props.loading}
                          onClick={() => props.onEditDraft?.(msg())}
                        >
                          <IconCompose />
                          <span>{t("reader.editDraft")}</span>
                        </button>
                      </Show>
                    </div>
                    <div class="reader-toolbar-right" inert={props.loading}>
                      <Show when={!msg().unread && msg().originalFolder === "inbox"}>
                        <button
                          type="button"
                          class="ghost-icon-btn"
                          disabled={props.moving}
                          aria-label={t("reader.markUnread")}
                          title={`${t("reader.markUnread")} (u)`}
                          onClick={() => props.onMarkUnread(msg())}
                        >
                          <IconMail />
                        </button>
                      </Show>
                      <Show when={msg().folder === "archive" || msg().folder === "trash"}>
                        <button
                          type="button"
                          class="ghost-icon-btn"
                          disabled={props.moving}
                          aria-label={`${t("reader.restore")} (${folderLabel(msg().originalFolder)})`}
                          title={`${t("reader.restore")} (${folderLabel(msg().originalFolder)})`}
                          onClick={() => props.onMove(msg(), "restore")}
                        >
                          <IconRestore />
                        </button>
                      </Show>
                      <Show when={msg().folder !== "archive" && msg().folder !== "drafts"}>
                        <button
                          type="button"
                          class="ghost-icon-btn"
                          disabled={props.moving}
                          aria-label={t("reader.archive")}
                          title={`${t("reader.archive")} (e)`}
                          onClick={() => props.onMove(msg(), "archive")}
                        >
                          <IconArchive />
                        </button>
                      </Show>
                      <Show
                        when={msg().folder !== "trash" && msg().folder !== "drafts"}
                        fallback={
                          <button
                            type="button"
                            class="ghost-icon-btn"
                            disabled={props.moving}
                            aria-label={t("reader.deleteForever")}
                            title={t("reader.deleteForever")}
                            onClick={() => void props.onDestroy(msg())}
                          >
                            <IconTrash />
                          </button>
                        }
                      >
                        <button
                          type="button"
                          class="ghost-icon-btn"
                          disabled={props.moving}
                          aria-label={t("reader.trash")}
                          title={t("reader.trash")}
                          onClick={() => props.onMove(msg(), "trash")}
                        >
                          <IconTrash />
                        </button>
                      </Show>
                      <button
                        type="button"
                        class="ghost-icon-btn"
                        aria-label={copiedLink() ? "Link copied" : "Copy message link"}
                        title={copiedLink() ? "Link copied" : "Copy message link"}
                        onClick={() => copyPermalink(msg().id)}
                      >
                        {copiedLink() ? <IconCheck /> : <IconLink />}
                      </button>
                      <Show when={msg().hasRaw}>
                        <a
                          class="ghost-icon-btn"
                          href={rawMailUrl(msg().id)}
                          download={`message-${msg().id}.eml`}
                          aria-label="Download raw message"
                          title="Download raw (.eml)"
                        >
                          <IconFileCode />
                        </a>
                      </Show>
                    </div>
                  </header>

                  <div class="reader-scroll" ref={scrollPane} inert={props.loading}>
                    <Show when={msg().id} keyed>
                      <div class="reader-sheet">
                        <h2 class="reader-subject">{msg().subject || "(No subject)"}</h2>

                        <Show when={(props.threadMessages?.length ?? 0) > 1}>
                          <nav
                            class="reader-thread-bar"
                            aria-label={`Conversation thread (${props.threadMessages?.length} messages)`}
                          >
                            <div class="reader-thread-header">
                              <span>Conversation</span>
                              <span class="reader-thread-count">
                                {props.threadMessages?.length} messages
                              </span>
                            </div>
                            <ol class="reader-thread-list">
                              <For each={props.threadMessages}>
                                {(item) => {
                                  const isCurrent = () => item.id === msg().id;
                                  const itemParty = () =>
                                    item.originalFolder === "sent" ||
                                    item.originalFolder === "drafts"
                                      ? `To: ${displayCorrespondent(item.to || "(No recipient)")}`
                                      : displayCorrespondent(item.from);
                                  return (
                                    <li>
                                      <button
                                        type="button"
                                        class={[
                                          "reader-thread-item",
                                          { "is-active": isCurrent(), "is-unread": item.unread },
                                        ]}
                                        aria-current={isCurrent() ? "true" : undefined}
                                        onClick={() => {
                                          if (!isCurrent()) {
                                            props.onSelectThreadMessage?.(item.id);
                                          }
                                        }}
                                      >
                                        <span class="reader-thread-sender truncate">
                                          {itemParty()}
                                        </span>
                                        <Show when={item.folder === "sent"}>
                                          <span class="reader-thread-folder">Sent</span>
                                        </Show>
                                        <span class="reader-thread-preview truncate">
                                          {item.preview || "(No preview)"}
                                        </span>
                                        <time class="reader-thread-date" datetime={item.date}>
                                          {formatListDate(item.date)}
                                        </time>
                                      </button>
                                    </li>
                                  );
                                }}
                              </For>
                            </ol>
                          </nav>
                        </Show>

                        <div class="reader-meta-block">
                          <div class="reader-meta-row">
                            <span class="reader-avatar" aria-hidden="true">
                              {(
                                displayCorrespondent(primaryParty()).trim()[0] || "?"
                              ).toUpperCase()}
                            </span>
                            <div class="reader-meta-content">
                              <div class="reader-meta-primary">
                                <div class="reader-sender-line">
                                  <span class="reader-sender-name">
                                    {displayCorrespondent(primaryParty())}
                                  </span>
                                  <Show
                                    when={
                                      extractEmailAddress(primaryParty()) &&
                                      displayCorrespondent(primaryParty()).toLowerCase() !==
                                        extractEmailAddress(primaryParty()).toLowerCase()
                                    }
                                  >
                                    <span class="reader-sender-address">
                                      &lt;{extractEmailAddress(primaryParty())}&gt;
                                    </span>
                                  </Show>
                                </div>
                                <time
                                  class="reader-sender-date"
                                  datetime={msg().date}
                                  title={formatFullDate(msg().date)}
                                >
                                  {formatListDate(msg().date)}
                                </time>
                              </div>

                              <div class="reader-meta-secondary">
                                <div class="reader-to-group">
                                  <span class="reader-to">
                                    {t("reader.to")}: {msg().to || "—"}
                                  </span>
                                  <Show when={msg().cc}>
                                    <span class="reader-to">
                                      {t("reader.cc")}: {msg().cc}
                                    </span>
                                  </Show>
                                  <span class="reader-chip">{folderLabel(msg().folder)}</span>
                                  <Show
                                    when={msg().originalFolder === "sent" && msg().deliveryStatus}
                                  >
                                    {(status) => (
                                      <span
                                        class={`delivery-status-pill is-${status()}`}
                                        title={
                                          msg().deliveryDetail || `Delivery status: ${status()}`
                                        }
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
                                  <Show when={msg().listUnsubscribe}>
                                    {(unsub) => (
                                      <a
                                        class="reader-chip"
                                        href={unsub()}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                      >
                                        {t("reader.unsubscribe")}
                                      </a>
                                    )}
                                  </Show>
                                </div>
                                <Show when={hasText() && hasHtml()}>
                                  <div class="reader-view-tools">
                                    <SegmentedControl
                                      aria-label="Message body format"
                                      value={bodyMode()}
                                      onValueChange={(next) => {
                                        if (next === "plain" || next === "html") {
                                          setFormatOverride({ id: msg().id, mode: next });
                                        }
                                      }}
                                    >
                                      <SegmentedControlIndicator />
                                      <SegmentedControlItem value="plain">
                                        {t("reader.viewPlain")}
                                      </SegmentedControlItem>
                                      <SegmentedControlItem value="html">
                                        {t("reader.viewHtml")}
                                      </SegmentedControlItem>
                                    </SegmentedControl>
                                  </div>
                                </Show>
                              </div>
                            </div>
                          </div>
                        </div>

                        <Show when={verificationCode()}>
                          {(code) => (
                            <div class="verification-code">
                              <div class="verification-code-main">
                                <span class="verification-code-label">Verification code</span>
                                <OTPInput
                                  class="otp-root otp-readonly"
                                  value={code()}
                                  maxLength={code().length}
                                  pattern="alphanumeric"
                                  readOnly
                                  aria-label="Verification code"
                                >
                                  <Show
                                    when={code().length === 6}
                                    fallback={
                                      <OTPInputGroup class="otp-group">
                                        <For each={Array.from({ length: code().length })}>
                                          {(_, idx) => (
                                            <OTPInputSlot class="otp-slot" index={idx()} />
                                          )}
                                        </For>
                                      </OTPInputGroup>
                                    }
                                  >
                                    <OTPInputGroup class="otp-group">
                                      <OTPInputSlot class="otp-slot" index={0} />
                                      <OTPInputSlot class="otp-slot" index={1} />
                                      <OTPInputSlot class="otp-slot" index={2} />
                                    </OTPInputGroup>
                                    <OTPInputSeparator class="otp-separator">—</OTPInputSeparator>
                                    <OTPInputGroup class="otp-group">
                                      <OTPInputSlot class="otp-slot" index={3} />
                                      <OTPInputSlot class="otp-slot" index={4} />
                                      <OTPInputSlot class="otp-slot" index={5} />
                                    </OTPInputGroup>
                                  </Show>
                                </OTPInput>
                              </div>
                              <Button
                                type="button"
                                onClick={() => void copyVerificationCode(code())}
                              >
                                {copiedCode() ? <IconCheck /> : <IconCopy />}
                                <span>{copiedCode() ? "Copied" : "Copy"}</span>
                              </Button>
                            </div>
                          )}
                        </Show>

                        <div class="reader-body">
                          <Show
                            when={bodyMode() === "html" && hasHtml()}
                            fallback={
                              <Show
                                when={hasText()}
                                fallback={
                                  <p class="reader-empty-body">
                                    This message has no readable body content.
                                  </p>
                                }
                              >
                                <pre class="plain-body">{msg().text}</pre>
                              </Show>
                            }
                          >
                            <Show when={msg().id} keyed>
                              <iframe
                                ref={sandboxFrame}
                                class="html-sandbox"
                                title={`HTML message: ${msg().subject || "Untitled"}`}
                                sandbox="allow-popups allow-popups-to-escape-sandbox allow-scripts"
                                referrerpolicy="no-referrer"
                                style={
                                  iframeHeight() ? { height: `${iframeHeight()}px` } : undefined
                                }
                                srcdoc={sandboxDoc()}
                              />
                            </Show>
                            <div class="sandbox-notice">
                              Sandboxed HTML view. Scripts, external images, fonts, and network
                              requests are blocked.
                            </div>
                          </Show>
                        </div>

                        <Show when={msg().attachments.length > 0}>
                          <section class="attachments-bar" aria-label="Attachments">
                            <ul class="attachment-list">
                              <For each={msg().attachments}>
                                {(att) => (
                                  <li>
                                    <a
                                      class="attachment-chip"
                                      href={attachmentUrl(msg().id, att.id)}
                                      download={att.name}
                                    >
                                      <span class="attachment-icon" aria-hidden="true">
                                        <IconPaperclip />
                                      </span>
                                      <span class="attachment-name">{att.name}</span>
                                      <span class="attachment-size">{formatBytes(att.size)}</span>
                                      <span class="attachment-download" aria-hidden="true">
                                        <IconDownload />
                                      </span>
                                    </a>
                                  </li>
                                )}
                              </For>
                            </ul>
                          </section>
                        </Show>
                      </div>
                    </Show>
                  </div>

                  {/* Mobile-only flat pinned Reply bar */}
                  <footer class="reader-mobile-actions" inert={props.loading}>
                    <Button
                      type="button"
                      class="mobile-reply-btn"
                      data-variant="solid"
                      onClick={() =>
                        msg().folder === "drafts" && props.onEditDraft
                          ? props.onEditDraft(msg())
                          : props.onReply(msg())
                      }
                    >
                      <IconReply />
                      <span>
                        {msg().folder === "drafts" ? t("reader.editDraft") : t("reader.reply")}
                      </span>
                    </Button>
                  </footer>
                </article>
              );
            }}
          </Show>
        </Show>
      </Show>
    </main>
  );
}
