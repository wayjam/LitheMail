import { Button } from "@ui-sdk/solid/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/solid/dialog";
import {
  FileInput,
  FileInputDropzone,
  FileInputItem,
  FileInputItemRemove,
  FileInputList,
  FileInputTrigger,
  formatFileSize,
} from "@ui-sdk/solid/file-input";
import { Input } from "@ui-sdk/solid/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/solid/select";
import { Textarea } from "@ui-sdk/solid/textarea";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { ApiError, saveDraft, sendMail } from "../api";
import type { AddressItem, ComposeDraft } from "../types";
import { IconCheck, IconChevronDown, IconClose, IconPaperclip, IconSent } from "./Icons";

export interface ComposeDialogProps {
  open: boolean;
  draft: ComposeDraft | null;
  addresses: AddressItem[];
  onOpenChange: (open: boolean) => void;
  onSent: () => void;
  onDraftSaved?: () => void;
}

const MAX_ATTACHMENTS = 10;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `send-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function ComposeDialog(props: ComposeDialogProps) {
  const [draftId, setDraftId] = createSignal<string | undefined>(undefined);
  const [from, setFrom] = createSignal("");
  const [recipients, setRecipients] = createSignal<string[]>([]);
  const [toDraft, setToDraft] = createSignal("");
  const [showCcBcc, setShowCcBcc] = createSignal(false);
  const [cc, setCc] = createSignal("");
  const [bcc, setBcc] = createSignal("");
  const [subject, setSubject] = createSignal("");
  const [text, setText] = createSignal("");
  const [replyToId, setReplyToId] = createSignal<string | undefined>(undefined);
  const [files, setFiles] = createSignal<File[]>([]);
  const [fileError, setFileError] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [sending, setSending] = createSignal(false);
  const [savingDraft, setSavingDraft] = createSignal(false);
  const [idempotencyKey, setIdempotencyKey] = createSignal(newIdempotencyKey());

  let formRef: HTMLFormElement | undefined;
  let bodyRef: HTMLTextAreaElement | undefined;

  const addressItems = createMemo(() =>
    props.addresses.map((item) => ({
      value: item.address,
      label: item.isDefault ? `${item.address} (Default)` : item.address,
    })),
  );

  createEffect(
    () => {
      if (!props.open) return null;
      const defaultAddr =
        props.addresses.find((item) => item.isDefault)?.address ??
        props.addresses[0]?.address ??
        "";
      return { draft: props.draft, defaultAddr };
    },
    (state) => {
      if (!state) return;
      const { draft, defaultAddr } = state;
      setDraftId(draft?.id);
      setFrom(draft?.from || defaultAddr);
      setRecipients(
        (draft?.to ?? "")
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
      );
      setToDraft("");
      setCc(draft?.cc ?? "");
      setBcc(draft?.bcc ?? "");
      setShowCcBcc(Boolean(draft?.cc || draft?.bcc));
      setSubject(draft?.subject ?? "");
      setText(draft?.text ?? "");
      setReplyToId(draft?.replyToId);
      setFiles([]);
      setFileError(null);
      setError(null);
      setIdempotencyKey(newIdempotencyKey());
    },
  );

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function commitRecipient() {
    const values = toDraft()
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (!values.length) return;
    const invalid = values.find((value) => !EMAIL_RE.test(value));
    if (invalid) {
      setError(`“${invalid}” is not a valid email address.`);
      return;
    }
    setRecipients((current) => [
      ...new Set([...current, ...values.map((value) => value.toLowerCase())]),
    ]);
    setToDraft("");
    setError(null);
  }

  function removeRecipient(address: string) {
    setRecipients((current) => current.filter((value) => value !== address));
  }

  function collectedTo(): string {
    const pending = toDraft().trim();
    return [...recipients(), ...(pending ? [pending] : [])].join(", ");
  }

  async function handleSaveDraft() {
    if (sending() || savingDraft()) return;
    setError(null);
    const fromAddr = from().trim();
    if (!fromAddr) {
      setError("Choose a sending alias first.");
      return;
    }
    setSavingDraft(true);
    try {
      const saved = await saveDraft({
        id: draftId(),
        from: fromAddr,
        to: collectedTo(),
        cc: cc().trim() || undefined,
        bcc: bcc().trim() || undefined,
        subject: subject().trim(),
        text: text(),
        replyToId: replyToId(),
      });
      setDraftId(saved.id);
      props.onDraftSaved?.();
      props.onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save draft.");
    } finally {
      setSavingDraft(false);
    }
  }

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (sending() || savingDraft()) return;
    setError(null);

    const fromAddr = from().trim();
    const pending = toDraft().trim();
    if (pending && !EMAIL_RE.test(pending)) {
      setError(`“${pending}” is not a valid email address.`);
      return;
    }
    const toAddr = collectedTo();
    const subjectLine = subject().trim();

    if (!fromAddr) {
      setError("Choose a sending alias first.");
      return;
    }
    if (!toAddr) {
      setError("Enter a recipient email address.");
      return;
    }

    setSending(true);
    try {
      await sendMail({
        draftId: draftId(),
        from: fromAddr,
        to: toAddr,
        cc: cc().trim() || undefined,
        bcc: bcc().trim() || undefined,
        subject: subjectLine,
        text: text(),
        files: files(),
        replyToId: replyToId(),
        idempotencyKey: idempotencyKey(),
      });
      setFiles([]);
      setIdempotencyKey(newIdempotencyKey());
      props.onSent();
      props.onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not send message. Try again.");
    } finally {
      setSending(false);
    }
  }

  const busy = () => sending() || savingDraft();

  return (
    <Dialog
      open={props.open}
      dismissible={!busy()}
      onOpenChange={(next) => {
        if (!busy()) props.onOpenChange(next);
      }}
    >
      <DialogBackdrop />
      <DialogContent class="compose-dialog">
        <form
          ref={(el) => {
            formRef = el;
          }}
          class="compose-form"
          onSubmit={handleSubmit}
        >
          <header class="compose-header">
            <DialogTitle>
              {draftId() ? "Edit draft" : replyToId() ? "Reply" : "New message"}
            </DialogTitle>
            <DialogClose class="ghost-icon-btn" aria-label="Close compose dialog" disabled={busy()}>
              <IconClose />
            </DialogClose>
          </header>
          <DialogDescription class="compose-description">
            Sent via Resend from one of your verified mailbox aliases.
          </DialogDescription>

          <Show when={error()}>
            {(msg) => (
              <div class="compose-error-wrap">
                <div class="alert-error" role="alert">
                  {msg()}
                </div>
              </div>
            )}
          </Show>

          <div class="compose-fields">
            <div class="compose-row">
              <span class="compose-label">From</span>
              <Select
                items={addressItems()}
                value={from() || null}
                onValueChange={(next) => {
                  if (next) setFrom(next);
                }}
                placeholder="Select an alias"
                disabled={busy() || addressItems().length === 0}
              >
                <SelectTrigger class="compose-select-trigger">
                  <SelectValue />
                  <IconChevronDown />
                </SelectTrigger>
                <SelectContent>
                  <For each={addressItems()}>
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

            <div class="compose-row">
              <span class="compose-label">To</span>
              <div class="compose-to-wrap">
                <div class="recipient-box">
                  <For each={recipients()}>
                    {(address) => (
                      <span class="recipient-chip">
                        {address}
                        <button
                          type="button"
                          aria-label={`Remove ${address}`}
                          onClick={() => removeRecipient(address)}
                        >
                          <IconClose />
                        </button>
                      </span>
                    )}
                  </For>
                  <input
                    class="recipient-input"
                    type="text"
                    autocomplete="off"
                    placeholder={recipients().length ? "" : "recipient@example.com"}
                    disabled={busy()}
                    value={toDraft()}
                    onInput={(event) => setToDraft(event.currentTarget.value)}
                    onBlur={() => commitRecipient()}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === ",") {
                        event.preventDefault();
                        commitRecipient();
                      } else if (event.key === "Backspace" && !toDraft() && recipients().length) {
                        removeRecipient(recipients()[recipients().length - 1]);
                      }
                    }}
                  />
                </div>
                <Show when={!showCcBcc()}>
                  <button
                    type="button"
                    class="compose-cc-toggle"
                    onClick={() => setShowCcBcc(true)}
                  >
                    Cc/Bcc
                  </button>
                </Show>
              </div>
            </div>

            <Show when={showCcBcc()}>
              <label class="compose-row">
                <span class="compose-label">Cc</span>
                <Input
                  class="compose-subject"
                  type="text"
                  placeholder="cc1@example.com, cc2@example.com"
                  disabled={busy()}
                  value={cc()}
                  onValueChange={setCc}
                />
              </label>
              <label class="compose-row">
                <span class="compose-label">Bcc</span>
                <Input
                  class="compose-subject"
                  type="text"
                  placeholder="bcc@example.com"
                  disabled={busy()}
                  value={bcc()}
                  onValueChange={setBcc}
                />
              </label>
            </Show>

            <label class="compose-row">
              <span class="compose-label">Subject</span>
              <Input
                class="compose-subject"
                type="text"
                placeholder="Subject line"
                disabled={busy()}
                value={subject()}
                onValueChange={(next) => setSubject(next)}
              />
            </label>
          </div>

          <Textarea
            ref={(el) => {
              bodyRef = el;
            }}
            class="compose-body"
            aria-label="Message"
            placeholder="Write your message…"
            rows={9}
            disabled={busy()}
            value={text()}
            onValueChange={(next) => setText(next)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                formRef?.requestSubmit();
              }
            }}
          />

          <div class="compose-footer">
            <FileInput
              name="files"
              multiple
              maxFiles={MAX_ATTACHMENTS}
              maxSize={MAX_ATTACHMENT_BYTES}
              disabled={busy()}
              value={files()}
              onValueChange={(next) => {
                setFiles(next);
                setFileError(null);
              }}
              onReject={(rejected) => {
                const first = rejected[0];
                if (!first) return;
                setFileError(
                  `Skipped ${first.file.name} (${first.reasons.join(", ")}). Max ${MAX_ATTACHMENTS} files, 10 MB each.`,
                );
              }}
            >
              <Show when={files().length > 0}>
                <FileInputList class="compose-file-list" aria-label="Attached files">
                  <FileInputItem class="compose-file-item">
                    {({ file }) => (
                      <>
                        <span class="attachment-icon" aria-hidden="true">
                          <IconPaperclip />
                        </span>
                        <span class="compose-file-meta">
                          <span class="compose-file-name truncate">{file.name}</span>
                          <span class="compose-file-size">{formatFileSize(file.size)}</span>
                        </span>
                        <FileInputItemRemove aria-label={`Remove ${file.name}`}>
                          <IconClose />
                        </FileInputItemRemove>
                      </>
                    )}
                  </FileInputItem>
                </FileInputList>
              </Show>

              <Show when={fileError()}>
                {(msg) => (
                  <p class="field-inline-error" role="alert">
                    {msg()}
                  </p>
                )}
              </Show>

              <div class="compose-footer-bar">
                <FileInputDropzone class="compose-attach-row" pasteTarget={() => bodyRef}>
                  <FileInputTrigger class="attach-btn">
                    <IconPaperclip />
                    <span>Attach</span>
                  </FileInputTrigger>
                  <span class="compose-attach-hint">Max {MAX_ATTACHMENTS} files · 10 MB each</span>
                </FileInputDropzone>

                <div style={{ display: "flex", gap: "8px", "align-items": "center" }}>
                  <Button
                    type="button"
                    disabled={busy() || addressItems().length === 0}
                    onClick={() => void handleSaveDraft()}
                  >
                    {savingDraft() ? "Saving…" : "Save draft"}
                  </Button>
                  <Button
                    type="submit"
                    class="send-btn"
                    data-variant="solid"
                    disabled={busy() || addressItems().length === 0}
                  >
                    <IconSent />
                    <span>{sending() ? "Sending…" : "Send"}</span>
                  </Button>
                </div>
              </div>
            </FileInput>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
