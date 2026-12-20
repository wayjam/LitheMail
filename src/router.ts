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

const ROUTE_QUERY_KEYS = ["mail", "address", "q", "unread"] as const;

export interface LocationLike {
  pathname: string;
  search: string;
  hash: string;
}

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

function getConfiguredBaseUrl(): string {
  return (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL || "/";
}

function usesHashRouting(baseUrl: string): boolean {
  return baseUrl.startsWith(".");
}

function getBasePrefix(baseUrl: string): string {
  if (usesHashRouting(baseUrl)) return "";
  const withLead = baseUrl.startsWith("/") ? baseUrl : `/${baseUrl}`;
  return withLead.endsWith("/") ? withLead.slice(0, -1) : withLead;
}

function stripBasePrefix(pathname: string, baseUrl: string): string {
  const prefix = getBasePrefix(baseUrl);
  if (!prefix) return pathname || "/";
  if (pathname === prefix) return "/";
  if (pathname.startsWith(`${prefix}/`)) return pathname.slice(prefix.length);
  return pathname || "/";
}

function getRouteParts(loc: LocationLike, baseUrl: string): { pathname: string; search: string } {
  if (usesHashRouting(baseUrl)) {
    const rawHash = loc.hash.replace(/^#/, "");
    if (!rawHash || rawHash === "/") {
      return { pathname: "/", search: loc.search };
    }
    const qIndex = rawHash.indexOf("?");
    if (qIndex === -1) {
      return {
        pathname: rawHash.startsWith("/") ? rawHash : `/${rawHash}`,
        search: "",
      };
    }
    const hashPath = rawHash.slice(0, qIndex);
    return {
      pathname: hashPath.startsWith("/") ? hashPath : `/${hashPath}`,
      search: rawHash.slice(qIndex),
    };
  }
  return {
    pathname: stripBasePrefix(loc.pathname, baseUrl),
    search: loc.search,
  };
}

function stripRouteQueryParams(search: string): string {
  if (!search) return "";
  const params = new URLSearchParams(search);
  for (const key of ROUTE_QUERY_KEYS) {
    params.delete(key);
  }
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

export function parseRouteFromLocation(
  loc: LocationLike,
  baseUrl: string = getConfiguredBaseUrl(),
): AppRouteState {
  const { pathname, search } = getRouteParts(loc, baseUrl);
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

export function parseCurrentRoute(): AppRouteState {
  return parseRouteFromLocation(window.location);
}

export function buildRoutePath(state: AppRouteState): string {
  if (state.settingsOpen) {
    return `/settings/${state.settingsTab}`;
  }
  const mailId = state.mailId?.trim() || "";
  const address = state.address.trim();
  const query = state.query.trim();
  const base = mailId ? `/${state.folder}/${encodeURIComponent(mailId)}` : `/${state.folder}`;
  const params = new URLSearchParams();
  if (address) params.set("address", address);
  if (query) params.set("q", query);
  if (state.unreadOnly) params.set("unread", "1");
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export function buildRouteUrlForLocation(
  state: AppRouteState,
  loc: LocationLike,
  baseUrl: string = getConfiguredBaseUrl(),
): string {
  const path = buildRoutePath(state);
  if (usesHashRouting(baseUrl)) {
    const cleanSearch = stripRouteQueryParams(loc.search);
    return `${loc.pathname}${cleanSearch}#${path}`;
  }
  return `${getBasePrefix(baseUrl)}${path}`;
}

export function buildRouteUrl(state: AppRouteState): string {
  return buildRouteUrlForLocation(state, window.location);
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

export function resetRouteUrl(): void {
  const baseUrl = getConfiguredBaseUrl();
  const nextUrl = usesHashRouting(baseUrl)
    ? `${window.location.pathname}${stripRouteQueryParams(window.location.search)}#/`
    : `${getBasePrefix(baseUrl)}/`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextUrl === currentUrl) return;
  window.history.replaceState({}, "", nextUrl);
}
