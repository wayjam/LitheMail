import { createSignal } from "solid-js";

export type BodyFormatPreference = "html" | "plain";

const BODY_FORMAT_KEY = "lithemail.bodyFormat";
const THREAD_VIEW_KEY = "lithemail.threadView";
const TITLE_UNREAD_KEY = "lithemail.titleUnreadBadge";
const TITLE_FLASH_KEY = "lithemail.titleFlashOnNew";
const BROWSER_NOTIFY_KEY = "lithemail.browserNotifications";

function readInitialBodyFormat(): BodyFormatPreference {
  try {
    const saved = localStorage.getItem(BODY_FORMAT_KEY);
    if (saved === "plain" || saved === "html") return saved;
  } catch {
    // Fall back to HTML when storage is unavailable.
  }
  return "html";
}

function readBoolean(key: string, fallback: boolean): boolean {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "true") return true;
    if (saved === "false") return false;
  } catch {
    // Fall back when storage is unavailable.
  }
  return fallback;
}

function writeBoolean(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? "true" : "false");
  } catch {
    // The preference still applies for the current page.
  }
}

const [bodyFormatPreference, setBodyFormat] = createSignal<BodyFormatPreference>(
  readInitialBodyFormat(),
);
const [threadView, setThreadViewSignal] = createSignal<boolean>(readBoolean(THREAD_VIEW_KEY, true));
const [titleUnreadBadge, setTitleUnreadSignal] = createSignal<boolean>(
  readBoolean(TITLE_UNREAD_KEY, true),
);
const [titleFlashOnNew, setTitleFlashSignal] = createSignal<boolean>(
  readBoolean(TITLE_FLASH_KEY, true),
);
const [browserNotifications, setBrowserNotificationsSignal] = createSignal<boolean>(
  readBoolean(BROWSER_NOTIFY_KEY, false),
);

export {
  bodyFormatPreference,
  threadView,
  titleUnreadBadge,
  titleFlashOnNew,
  browserNotifications,
};

export function setBodyFormatPreference(next: BodyFormatPreference): void {
  setBodyFormat(next);
  try {
    localStorage.setItem(BODY_FORMAT_KEY, next);
  } catch {
    // The preference still applies for the current page.
  }
}

export function setThreadView(next: boolean): void {
  setThreadViewSignal(next);
  writeBoolean(THREAD_VIEW_KEY, next);
}

export function setTitleUnreadBadge(next: boolean): void {
  setTitleUnreadSignal(next);
  writeBoolean(TITLE_UNREAD_KEY, next);
}

export function setTitleFlashOnNew(next: boolean): void {
  setTitleFlashSignal(next);
  writeBoolean(TITLE_FLASH_KEY, next);
}

export function setBrowserNotifications(next: boolean): void {
  setBrowserNotificationsSignal(next);
  writeBoolean(BROWSER_NOTIFY_KEY, next);
}

export function supportsBrowserNotifications(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}
