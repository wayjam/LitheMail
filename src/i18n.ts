import { createSignal } from "solid-js";
import { type Locale, type MessageKey, detectInitialLocale, translate } from "./i18n/core";
import type { Folder } from "./types";

export type { Locale, MessageKey };

const LOCALE_STORAGE_KEY = "lithemail.locale";

function readInitialLocale(): Locale {
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    stored = null;
  }
  const navLangs =
    typeof navigator !== "undefined"
      ? navigator.languages?.length
        ? navigator.languages
        : navigator.language
      : undefined;
  return detectInitialLocale(stored, navLangs);
}

function applyDocumentLang(next: Locale) {
  if (typeof document !== "undefined") {
    document.documentElement.lang = next === "zh" ? "zh-CN" : "en";
  }
}

const initialLocale = readInitialLocale();
applyDocumentLang(initialLocale);

const [localeSignal, setLocaleSignal] = createSignal<Locale>(initialLocale);

export const locale = localeSignal;

export function setLocale(next: Locale): void {
  setLocaleSignal(next);
  applyDocumentLang(next);
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  return translate(localeSignal(), key, params);
}

const FOLDER_KEYS: Record<Folder, MessageKey> = {
  inbox: "folder.inbox",
  drafts: "folder.drafts",
  sent: "folder.sent",
  archive: "folder.archive",
  trash: "folder.trash",
};

export function folderLabel(folder: Folder): string {
  return t(FOLDER_KEYS[folder]);
}
