import type { Folder, SettingsTab } from "./types";

export const FOLDERS: readonly Folder[] = ["inbox", "drafts", "sent", "archive", "trash"];
export const SETTINGS_TABS: readonly SettingsTab[] = [
  "general",
  "aliases",
  "rules",
  "deliveries",
  "mcp",
  "channels",
  "security",
  "about",
];

export interface AppRouteState {
  folder: Folder;
  mailId: string | null;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  address: string;
  query: string;
  unreadOnly: boolean;
}

export function isFolder(value: unknown): value is Folder {
  return typeof value === "string" && (FOLDERS as readonly string[]).includes(value);
}

export function isSettingsTab(value: unknown): value is SettingsTab {
  return typeof value === "string" && (SETTINGS_TABS as readonly string[]).includes(value);
}

function getBasePrefix(): string {
  const raw = import.meta.env.BASE_URL || "/";
  if (raw.startsWith(".")) return "";
  const withLead = raw.startsWith("/") ? raw : `/${raw}`;
  return withLead.endsWith("/") ? withLead.slice(0, -1) : withLead;
}

function usesHashRouting(): boolean {
  const raw = import.meta.env.BASE_URL || "/";
  return raw.startsWith(".");
}

function stripBasePrefix(pathname: string): string {
  const prefix = getBasePrefix();
  if (!prefix) return pathname || "/";
  if (pathname === prefix) return "/";
  if (pathname.startsWith(`${prefix}/`)) return pathname.slice(prefix.length);
  return pathname || "/";
}

function getRouteParts(): { pathname: string; search: string } {
  if (usesHashRouting()) {
    const rawHash = window.location.hash.replace(/^#/, "");
    if (!rawHash) return { pathname: "/", search: window.location.search };
    const qIndex = rawHash.indexOf("?");
    if (qIndex === -1) {
      return {
        pathname: rawHash.startsWith("/") ? rawHash : `/${rawHash}`,
        search: window.location.search,
      };
    }
    return {
      pathname: rawHash.slice(0, qIndex).startsWith("/")
        ? rawHash.slice(0, qIndex)
        : `/${rawHash.slice(0, qIndex)}`,
      search: rawHash.slice(qIndex),
    };
  }
  return {
    pathname: stripBasePrefix(window.location.pathname),
    search: window.location.search,
  };
}

export function parseCurrentRoute(): AppRouteState {
  const { pathname, search } = getRouteParts();
  const params = new URLSearchParams(search);
  const legacyMailId = params.get("mail")?.trim() || null;
  const address = params.get("address")?.trim() || "";
  const query = params.get("q")?.trim() || "";
  const unreadOnly = params.get("unread") === "1";

  const segments = pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });

  if (segments[0] === "settings") {
    const tabCandidate = segments[1];
    const settingsTab: SettingsTab = isSettingsTab(tabCandidate) ? tabCandidate : "general";
    return {
      folder: "inbox",
      mailId: null,
      settingsOpen: true,
      settingsTab,
      address: "",
      query: "",
      unreadOnly: false,
    };
  }

  if (isFolder(segments[0])) {
    return {
      folder: segments[0],
      mailId: segments[1]?.trim() || legacyMailId,
      settingsOpen: false,
      settingsTab: "general",
      address,
      query,
      unreadOnly,
    };
  }

  return {
    folder: "inbox",
    mailId: legacyMailId,
    settingsOpen: false,
    settingsTab: "general",
    address,
    query,
    unreadOnly,
  };
}

export function buildRoutePath(state: AppRouteState): string {
  if (state.settingsOpen) {
    return `/settings/${state.settingsTab}`;
  }
  const base = state.mailId
    ? `/${state.folder}/${encodeURIComponent(state.mailId)}`
    : `/${state.folder}`;
  const params = new URLSearchParams();
  if (state.address) params.set("address", state.address);
  if (state.query) params.set("q", state.query);
  if (state.unreadOnly) params.set("unread", "1");
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export function buildRouteUrl(state: AppRouteState): string {
  const path = buildRoutePath(state);
  if (usesHashRouting()) {
    return `${window.location.pathname}${window.location.search}#${path}`;
  }
  return `${getBasePrefix()}${path}`;
}

export function syncRouteUrl(state: AppRouteState, mode: "push" | "replace" = "push"): void {
  const nextUrl = buildRouteUrl(state);
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextUrl === currentUrl) return;
  if (mode === "replace") {
    window.history.replaceState({}, "", nextUrl);
  } else {
    window.history.pushState({}, "", nextUrl);
  }
}
