import { Button } from "@ui-sdk/solid/button";
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@ui-sdk/solid/drawer";
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
  createToaster,
} from "@ui-sdk/solid/toast";
import { Errored, Show, createEffect, createMemo, createSignal, lazy, onSettled } from "solid-js";
import {
  ApiError,
  batchMarkRead,
  batchMoveMail,
  createAddress,
  destroyEmails,
  getAddresses,
  getMailDetail,
  getMailList,
  getSession,
  getThreadMessages,
  markMailRead,
  markMailUnread,
  moveMail,
  postLogout,
  setAddressEnabled,
  setUnauthorizedHandler,
} from "./api";
import { AuthView } from "./components/AuthView";
import { IconClose } from "./components/Icons";
import { MailboxNav } from "./components/MailboxNav";
import { MessageList } from "./components/MessageList";
import { MessageReader } from "./components/MessageReader";

const ComposeDialog = lazy(() =>
  import("./components/ComposeDialog").then((m) => ({ default: m.ComposeDialog })),
);
const SettingsDialog = lazy(() =>
  import("./components/SettingsDialog").then((m) => ({ default: m.SettingsDialog })),
);
import { buildReplyQuote, buildReplySubject, extractEmailAddress, withBasePath } from "./format";
import {
  browserNotifications,
  supportsBrowserNotifications,
  threadView,
  titleFlashOnNew,
  titleUnreadBadge,
} from "./preferences";
import {
  type AppRouteState,
  type MailtoDraft,
  isFolder,
  parseCurrentRoute,
  parseLaunchAction,
  resetRouteUrl,
  syncRouteUrl,
} from "./router";
import { setSiteName, siteName } from "./site";
import { type TabSyncController, createTabSync } from "./tab-sync";
import type {
  AddressItem,
  AuthPhase,
  ComposeDraft,
  Folder,
  MailDetail,
  MailListResponse,
  MailMove,
  MailSummary,
  SettingsTab,
} from "./types";
import { isSplitDesktop, transitionMailClose, transitionMailOpen } from "./view-transition";

const FOLDER_TITLES: Record<Folder, string> = {
  inbox: "Inbox",
  drafts: "Drafts",
  sent: "Sent",
  archive: "Archive",
  trash: "Trash",
};

const SEARCH_DEBOUNCE_MS = 250;
const BACKGROUND_REFRESH_MS = 30_000;
const BACKGROUND_HIDDEN_REFRESH_MS = 120_000;
const POLL_TICK_MS = 15_000;
const FOREGROUND_REFRESH_MIN_GAP_MS = 5_000;

function mergeHeadPage(
  existing: MailSummary[],
  fresh: MailSummary[],
  freshNext: string | null,
  hasPaginated: boolean,
): { messages: MailSummary[]; resetCursorToNull: boolean } {
  if (!hasPaginated || existing.length === 0) {
    return { messages: fresh, resetCursorToNull: freshNext === null };
  }
  if (freshNext === null) {
    return { messages: fresh, resetCursorToNull: true };
  }
  const cutoff = fresh.at(-1);
  if (!cutoff) {
    return { messages: fresh, resetCursorToNull: true };
  }
  const freshIds = new Set(fresh.map((item) => item.id));
  const preservedTail = existing.filter(
    (item) =>
      !freshIds.has(item.id) &&
      (item.date < cutoff.date || (item.date === cutoff.date && item.id < cutoff.id)),
  );
  return {
    messages: [...fresh, ...preservedTail],
    resetCursorToNull: false,
  };
}

interface MailboxWorkspaceProps {
  initialMailId: string | null;
  onConsumeInitialMailId: () => void;
  onSignedOut: (message?: string) => void;
  onNotify: (message: string, kind?: "success" | "error") => void;
}

function MailboxWorkspace(props: MailboxWorkspaceProps) {
  const initialRoute = parseCurrentRoute();
  const [folder, setFolder] = createSignal<Folder>(initialRoute.folder);
  const [addresses, setAddresses] = createSignal<AddressItem[]>([]);
  const [domain, setDomain] = createSignal("");
  const [domains, setDomains] = createSignal<string[]>([]);
  const [catchAllEnabled, setCatchAllEnabled] = createSignal(false);
  const [tempAutoPurge, setTempAutoPurge] = createSignal(false);
  const [tempPurgeGraceSeconds, setTempPurgeGraceSeconds] = createSignal(86400);
  const [selectedAddress, setSelectedAddress] = createSignal(initialRoute.address);
  const [isAdmin, setIsAdmin] = createSignal(false);
  const [userEmail, setUserEmail] = createSignal("");
  const [recoveryCodesRemaining, setRecoveryCodesRemaining] = createSignal<number | undefined>(
    undefined,
  );
  const [searchInput, setSearchInput] = createSignal(initialRoute.query);
  const [searchQuery, setSearchQuery] = createSignal(initialRoute.query);
  const [searchPending, setSearchPending] = createSignal(false);
  const [unreadOnly, setUnreadOnly] = createSignal(initialRoute.unreadOnly);
  const [inboxUnread, setInboxUnread] = createSignal(0);
  const [unreadByAlias, setUnreadByAlias] = createSignal<Record<string, number>>({});
  const [hasNewMailAlert, setHasNewMailAlert] = createSignal(false);

  const [messages, setMessages] = createSignal<MailSummary[]>([]);
  const [nextCursor, setNextCursor] = createSignal<string | null>(null);
  const [paginated, setPaginated] = createSignal(false);
  const [listCounts, setListCounts] = createSignal({ total: 0, unread: 0 });
  const [listLoading, setListLoading] = createSignal(true);
  const [refreshing, setRefreshing] = createSignal(false);
  const [loadingMore, setLoadingMore] = createSignal(false);
  const [listError, setListError] = createSignal<string | null>(null);

  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [checkedIds, setCheckedIds] = createSignal<Set<string>>(new Set());
  const [activeMessage, setActiveMessage] = createSignal<MailDetail | null>(null);
  const [threadMessages, setThreadMessages] = createSignal<MailDetail[]>([]);
  const [readerLoading, setReaderLoading] = createSignal(false);
  const [movingMessage, setMovingMessage] = createSignal(false);
  const [readerError, setReaderError] = createSignal<string | null>(null);

  const [drawerOpen, setDrawerOpen] = createSignal(false);
  const [composeOpen, setComposeOpen] = createSignal(false);
  const [composeDraft, setComposeDraft] = createSignal<ComposeDraft | null>(null);
  const [settingsOpen, setSettingsOpen] = createSignal(initialRoute.settingsOpen);
  const [settingsTab, setSettingsTab] = createSignal<SettingsTab>(initialRoute.settingsTab);

  function currentRouteState(overrides: Partial<AppRouteState> = {}): AppRouteState {
    const fallbackQuery = searchPending() ? searchInput().trim() : searchQuery();
    return {
      folder: overrides.folder ?? folder(),
      mailId: overrides.mailId !== undefined ? overrides.mailId : selectedId(),
      settingsOpen: overrides.settingsOpen ?? settingsOpen(),
      settingsTab: overrides.settingsTab ?? settingsTab(),
      address: overrides.address ?? selectedAddress(),
      query: overrides.query ?? fallbackQuery,
      unreadOnly: overrides.unreadOnly ?? unreadOnly(),
    };
  }

  function commitRoute(overrides: Partial<AppRouteState> = {}, mode: "push" | "replace" = "push") {
    syncRouteUrl(currentRouteState(overrides), mode);
  }

  const enabledAddresses = createMemo(() => addresses().filter((item) => item.enabled));
  const selectedSummary = createMemo(() => {
    const id = selectedId();
    return id ? (messages().find((item) => item.id === id) ?? null) : null;
  });
  const searching = createMemo(() => {
    const input = searchInput().trim();
    const active = searchQuery();
    return (searchPending() && input !== "") || (listLoading() && active !== "");
  });

  let disposed = false;
  let viewSeq = 0;
  let detailRequestSeq = 0;
  let threadRequestSeq = 0;
  let readerPushedByUi = false;
  let settingsPushedByUi = false;
  let refreshInFlight = false;
  let lastRefreshAt = 0;
  let hasLoadedCountsOnce = false;
  let lastInboxUnread = 0;
  let lastRealtimeNotifyAt = 0;
  let searchTimer: number | undefined;
  let realtimeSocket: WebSocket | null = null;
  let realtimeEventSource: EventSource | null = null;
  let realtimePingTimer: number | undefined;
  let realtimeReconnectTimer: number | undefined;
  let realtimeReconnectAttempt = 0;
  let realtimeConnected = false;
  let realtimeConfig: { enabled: boolean; transport: "ws" | "sse" } = {
    enabled: false,
    transport: "ws",
  };
  let tabSync: TabSyncController | null = null;

  function clearSearchTimer() {
    if (searchTimer !== undefined) {
      window.clearTimeout(searchTimer);
      searchTimer = undefined;
    }
    setSearchPending(false);
  }

  function closeRealtime() {
    realtimeConnected = false;
    if (realtimePingTimer !== undefined) {
      window.clearInterval(realtimePingTimer);
      realtimePingTimer = undefined;
    }
    if (realtimeReconnectTimer !== undefined) {
      window.clearTimeout(realtimeReconnectTimer);
      realtimeReconnectTimer = undefined;
    }
    if (realtimeEventSource) {
      const es = realtimeEventSource;
      realtimeEventSource = null;
      es.onopen = null;
      es.onmessage = null;
      es.onerror = null;
      es.close();
    }
    if (realtimeSocket) {
      const sock = realtimeSocket;
      realtimeSocket = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onclose = null;
      sock.onerror = null;
      try {
        sock.close(1000, "Client closed");
      } catch {
        // ignore close errors
      }
    }
  }

  function notifyNewMail(info: { messageId?: string; alias?: string; count?: number }) {
    const isBackground = document.visibilityState !== "visible" || !document.hasFocus();
    if (!isBackground) return;

    if (titleFlashOnNew()) {
      setHasNewMailAlert(true);
    }

    if (
      browserNotifications() &&
      supportsBrowserNotifications() &&
      Notification.permission === "granted"
    ) {
      const brand = siteName();
      const body = info.alias
        ? `New message for ${info.alias}`
        : info.count && info.count > 1
          ? `${info.count} new messages arrived`
          : "You have a new message";
      try {
        const notification = new Notification(brand, {
          body,
          tag: info.messageId ? `mail-${info.messageId}` : "lithemail-new-mail",
          icon: withBasePath("/apple-touch-icon.png"),
        });
        notification.onclick = () => {
          window.focus();
          setHasNewMailAlert(false);
          notification.close();
          if (info.messageId) {
            void openMessage(info.messageId, { syncUrl: true, syncFolder: true });
          }
        };
      } catch {
        // Ignore browsers that disallow direct Notification construction.
      }
    }
  }

  function handleRealtimePayload(raw: string, options: { broadcast?: boolean } = {}) {
    try {
      const payload = JSON.parse(raw) as { type?: string; messageId?: string; alias?: string };
      if (payload.type === "mail.new" || payload.type === "state.changed") {
        refreshAfterMailChange({ broadcast: false });
        if (options.broadcast !== false) {
          tabSync?.broadcastRealtimeEvent({
            eventType: payload.type,
            messageId: payload.messageId,
            alias: payload.alias,
          });
        }
        if (payload.type === "mail.new") {
          lastRealtimeNotifyAt = Date.now();
          notifyNewMail({ messageId: payload.messageId, alias: payload.alias });
          void loadAddresses();
        }
      }
    } catch {
      // ignore malformed realtime frame
    }
  }

  function connectRealtime(transport: "ws" | "sse" = "ws") {
    if (disposed || realtimeSocket || realtimeEventSource) return;

    if (transport === "sse") {
      const es = new EventSource(withBasePath("/api/realtime/events"));
      realtimeEventSource = es;

      es.onopen = () => {
        if (disposed || realtimeEventSource !== es) {
          es.close();
          return;
        }
        realtimeConnected = true;
      };

      es.onmessage = (event) => {
        if (disposed || typeof event.data !== "string") return;
        handleRealtimePayload(event.data);
      };

      es.onerror = () => {
        if (realtimeEventSource !== es) return;
        realtimeConnected = false;
        // EventSource auto-reconnects when readyState === CONNECTING; if permanently closed, stop polling guard.
        if (es.readyState === EventSource.CLOSED) {
          realtimeEventSource = null;
        }
      };
      return;
    }

    const wsUrl = new URL(withBasePath("/api/realtime"), window.location.href);
    wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(wsUrl.toString());
    realtimeSocket = socket;

    socket.onopen = () => {
      if (disposed || realtimeSocket !== socket) {
        socket.close(1000);
        return;
      }
      realtimeConnected = true;
      realtimeReconnectAttempt = 0;
      if (realtimePingTimer !== undefined) window.clearInterval(realtimePingTimer);
      realtimePingTimer = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send("ping");
        }
      }, 30_000);
    };

    socket.onmessage = (event) => {
      if (disposed || typeof event.data !== "string" || event.data === "pong") return;
      handleRealtimePayload(event.data);
    };

    socket.onclose = (event) => {
      if (realtimeSocket !== socket) return;
      realtimeSocket = null;
      realtimeConnected = false;
      if (realtimePingTimer !== undefined) {
        window.clearInterval(realtimePingTimer);
        realtimePingTimer = undefined;
      }
      if (disposed || event.code === 1008) return;
      const delayMs = Math.min(30_000, 2_000 * 2 ** realtimeReconnectAttempt);
      realtimeReconnectAttempt += 1;
      realtimeReconnectTimer = window.setTimeout(() => {
        realtimeReconnectTimer = undefined;
        connectRealtime("ws");
      }, delayMs);
    };

    socket.onerror = () => {
      socket.close();
    };
  }

  async function loadSessionRole() {
    try {
      const session = await getSession();
      setSiteName(session.siteName);
      if (!disposed) {
        setIsAdmin(session.authenticated === true && session.isAdmin === true);
        setUserEmail(session.email ?? "");
        setRecoveryCodesRemaining(session.recoveryCodesRemaining);
        realtimeConfig = {
          enabled: Boolean(session.authenticated && session.realtimeEnabled),
          transport: session.realtimeTransport ?? "ws",
        };
        if (realtimeConfig.enabled && (!tabSync || tabSync.isLeader())) {
          connectRealtime(realtimeConfig.transport);
        }
      }
    } catch {
      if (!disposed) setIsAdmin(false);
    }
  }
  async function loadAddresses() {
    try {
      const response = await getAddresses();
      setAddresses(response.addresses);
      setDomain(response.domain);
      setDomains(response.domains ?? (response.domain ? [response.domain] : []));
      setCatchAllEnabled(Boolean(response.catchAllEnabled));
      setTempAutoPurge(Boolean(response.tempAutoPurge));
      setTempPurgeGraceSeconds(response.tempPurgeGraceSeconds ?? 86400);
      const currentFilter = selectedAddress();
      if (currentFilter && !response.addresses.some((item) => item.address === currentFilter)) {
        readerPushedByUi = false;
        setSelectedAddress("");
        commitRoute({ address: "" }, "replace");
        void loadMessages({ address: "" });
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      props.onNotify(
        error instanceof ApiError ? error.message : "Could not load mailbox aliases.",
        "error",
      );
    }
  }

  function getVisibleMail(
    options: {
      folder?: Folder;
      address?: string;
      query?: string;
      unreadOnly?: boolean;
      before?: string;
    } = {},
  ) {
    const targetFolder = options.folder ?? folder();
    const targetAddress = options.address ?? selectedAddress();
    const targetQuery = options.query ?? searchQuery();
    const collapseThreads = threadView() && targetFolder !== "drafts" && targetFolder !== "trash";
    return getMailList({
      folder: targetFolder,
      address: targetAddress || undefined,
      query: targetQuery || undefined,
      unreadOnly: options.unreadOnly ?? unreadOnly(),
      before: options.before,
      collapseThreads,
    });
  }

  function applyMailCounts(response: MailListResponse) {
    setListCounts(response.counts);
    const nextUnread = response.inboxUnread;
    if (
      hasLoadedCountsOnce &&
      nextUnread > lastInboxUnread &&
      Date.now() - lastRealtimeNotifyAt > 5_000
    ) {
      notifyNewMail({ count: nextUnread - lastInboxUnread });
    }
    hasLoadedCountsOnce = true;
    lastInboxUnread = nextUnread;
    setInboxUnread(nextUnread);
    setUnreadByAlias(response.unreadByAlias);
  }

  async function loadMessages(
    options: { folder?: Folder; address?: string; query?: string; unreadOnly?: boolean } = {},
  ) {
    const seq = ++viewSeq;

    setPaginated(false);
    setNextCursor(null);
    setLoadingMore(false);
    setListLoading(true);
    setListError(null);
    try {
      const response = await getVisibleMail(options);
      if (disposed || seq !== viewSeq) return;
      setMessages(response.messages);
      setNextCursor(response.next);
      applyMailCounts(response);
      lastRefreshAt = Date.now();
    } catch (error) {
      if (disposed || seq !== viewSeq) return;
      if (error instanceof ApiError && error.status === 401) return;
      setListError(error instanceof ApiError ? error.message : "Could not load messages.");
    } finally {
      if (!disposed && seq === viewSeq) setListLoading(false);
    }
  }

  async function refreshMessages(options: { silent?: boolean } = {}) {
    const silent = options.silent ?? false;
    if (disposed || refreshInFlight || listLoading() || loadingMore()) return;
    if (!silent && messages().length === 0 && listError()) {
      await loadMessages();
      return;
    }
    const seq = viewSeq;
    refreshInFlight = true;
    if (!silent) {
      setRefreshing(true);
      setListError(null);
    }
    try {
      const response = await getVisibleMail();
      if (disposed || seq !== viewSeq) return;

      // The loaded tail can contain messages marked read in another session.
      const keepTail =
        paginated() && (!unreadOnly() || response.counts.total === listCounts().total);
      const merged = mergeHeadPage(messages(), response.messages, response.next, keepTail);
      setMessages(merged.messages);
      applyMailCounts(response);
      if (!keepTail || merged.resetCursorToNull) {
        setNextCursor(response.next);
        setPaginated(false);
      }
      if (silent) {
        setListError(null);
      }
      lastRefreshAt = Date.now();
    } catch (error) {
      if (disposed || seq !== viewSeq) return;
      if (error instanceof ApiError && error.status === 401) return;
      if (!silent) {
        setListError(error instanceof ApiError ? error.message : "Could not load messages.");
      }
    } finally {
      refreshInFlight = false;
      if (!disposed && !silent) setRefreshing(false);
    }
  }

  async function loadMore() {
    const cursor = nextCursor();
    if (!cursor || loadingMore()) return;
    const seq = viewSeq;
    setLoadingMore(true);
    try {
      const response = await getVisibleMail({ before: cursor });
      if (disposed || seq !== viewSeq) return;
      setMessages((existing) => {
        const seen = new Set(existing.map((item) => item.id));
        const added = response.messages.filter((item) => !seen.has(item.id));
        return [...existing, ...added];
      });
      setNextCursor(response.next);
      applyMailCounts(response);
      setPaginated(true);
    } catch (error) {
      if (disposed || seq !== viewSeq) return;
      if (error instanceof ApiError && error.status === 401) return;
      props.onNotify(
        error instanceof ApiError ? error.message : "Could not load older messages.",
        "error",
      );
    } finally {
      if (!disposed && seq === viewSeq) setLoadingMore(false);
    }
  }

  async function loadThreadForDetail(detail: MailDetail) {
    if (!threadView() || !detail.threadId || detail.folder === "drafts") {
      setThreadMessages([]);
      return;
    }
    const seq = ++threadRequestSeq;
    try {
      const list = await getThreadMessages(detail.threadId);
      if (disposed || seq !== threadRequestSeq || selectedId() !== detail.id) return;
      setThreadMessages(list);
    } catch {
      if (!disposed && seq === threadRequestSeq) setThreadMessages([]);
    }
  }

  function refreshAfterMailChange(options: { broadcast?: boolean } = {}) {
    if (disposed) return;
    if (options.broadcast !== false) {
      tabSync?.broadcastMailChanged();
    }
    if (listLoading() || loadingMore() || refreshInFlight) {
      void loadMessages();
    } else {
      void refreshMessages({ silent: true });
    }
  }

  async function openMessage(
    id: string,
    options: { syncUrl?: boolean; animate?: boolean; syncFolder?: boolean } = {},
  ) {
    const prevSelectedId = selectedId();
    const isSameSelection = prevSelectedId === id && !readerError();
    const seq = ++detailRequestSeq;
    const shouldMorph =
      options.animate !== false &&
      !isSameSelection &&
      (prevSelectedId === null || !isSplitDesktop());

    if (options.syncUrl !== false) {
      if (prevSelectedId === null) {
        readerPushedByUi = true;
        commitRoute({ mailId: id, settingsOpen: false }, "push");
      } else {
        commitRoute({ mailId: id, settingsOpen: false }, "replace");
      }
    }

    const detailPromise = getMailDetail(id);
    let prefetchedDetail: MailDetail | null = null;

    if (shouldMorph) {
      const fastDetail = await Promise.race([
        detailPromise.catch(() => null),
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 60)),
      ]);
      if (disposed || seq !== detailRequestSeq) return;
      prefetchedDetail = fastDetail;
      transitionMailOpen(id, () => {
        setSelectedId(id);
        setReaderError(null);
        if (prefetchedDetail) {
          setActiveMessage(prefetchedDetail);
          setReaderLoading(false);
        } else {
          if (prevSelectedId !== id) setActiveMessage(null);
          setReaderLoading(true);
        }
      });
    } else {
      setSelectedId(id);
      setReaderLoading(true);
      setReaderError(null);
    }

    if (!threadMessages().some((m) => m.id === id)) {
      setThreadMessages([]);
    }

    try {
      const detail = prefetchedDetail ?? (await detailPromise);
      if (disposed || seq !== detailRequestSeq) return;
      if (!prefetchedDetail) {
        setActiveMessage(detail);
      }
      setReaderLoading(false);
      void loadThreadForDetail(detail);

      if (options.syncFolder && detail.folder !== folder()) {
        readerPushedByUi = false;
        setFolder(detail.folder);
        commitRoute({ folder: detail.folder, mailId: detail.id }, "replace");
        void loadMessages({ folder: detail.folder });
      }

      const summaryUnread = messages().find((item) => item.id === id)?.unread ?? false;
      if (detail.unread || summaryUnread) {
        try {
          if (detail.unread) await markMailRead(id);
        } catch (error) {
          if (!disposed && !(error instanceof ApiError && error.status === 401)) {
            props.onNotify("Could not mark the message as read.", "error");
          }
          return;
        }
        if (disposed) return;
        setMessages((existing) =>
          unreadOnly()
            ? existing.filter((item) => item.id !== id)
            : existing.map((item) => (item.id === id ? { ...item, unread: false } : item)),
        );
        setActiveMessage((current) =>
          current?.id === id ? { ...current, unread: false } : current,
        );
        refreshAfterMailChange();
      }
    } catch (error) {
      if (seq !== detailRequestSeq) return;
      if (error instanceof ApiError && error.status === 401) return;
      setActiveMessage(null);
      setReaderError(error instanceof ApiError ? error.message : "Could not open this message.");
    } finally {
      if (seq === detailRequestSeq) setReaderLoading(false);
    }
  }

  function closeMessage(options: { syncUrl?: boolean; animate?: boolean } = {}) {
    const closingId = selectedId();
    detailRequestSeq += 1;
    threadRequestSeq += 1;
    const applyClose = () => {
      setSelectedId(null);
      setActiveMessage(null);
      setThreadMessages([]);
      setReaderError(null);
      setReaderLoading(false);
    };
    if (options.animate !== false && closingId) {
      transitionMailClose(closingId, applyClose);
    } else {
      applyClose();
    }
    if (options.syncUrl !== false) {
      if (readerPushedByUi) {
        readerPushedByUi = false;
        window.history.back();
      } else {
        commitRoute({ mailId: null }, "replace");
      }
    }
  }

  function handleSelectFolder(nextFolder: Folder) {
    setDrawerOpen(false);
    setCheckedIds(new Set<string>());
    setSettingsOpen(false);
    readerPushedByUi = false;
    if (nextFolder === folder()) {
      commitRoute({ folder: nextFolder, mailId: selectedId(), settingsOpen: false }, "replace");
      void refreshMessages({ silent: false });
      return;
    }
    setFolder(nextFolder);
    closeMessage({ animate: false, syncUrl: false });
    commitRoute({ folder: nextFolder, mailId: null, settingsOpen: false }, "push");
    void loadMessages({ folder: nextFolder });
  }

  function handleSelectAddress(nextAddress: string) {
    setDrawerOpen(false);
    setSettingsOpen(false);
    readerPushedByUi = false;
    if (nextAddress === selectedAddress()) return;
    setSelectedAddress(nextAddress);
    closeMessage({ animate: false, syncUrl: false });
    commitRoute({ address: nextAddress, mailId: null, settingsOpen: false }, "push");
    void loadMessages({ address: nextAddress });
  }

  function handleToggleUnread() {
    const next = !unreadOnly();
    readerPushedByUi = false;
    setUnreadOnly(next);
    commitRoute({ unreadOnly: next }, "replace");
    void loadMessages({ unreadOnly: next });
  }

  function applySearch(raw: string) {
    const normalized = raw.trim();
    if (normalized === searchQuery()) return;
    readerPushedByUi = false;
    setSearchQuery(normalized);
    closeMessage({ syncUrl: false });
    commitRoute({ query: normalized, mailId: null }, "replace");
    void loadMessages({ query: normalized });
  }

  function handleSearchInput(next: string) {
    setSearchInput(next);
    clearSearchTimer();
    const normalized = next.trim();
    commitRoute({ query: normalized }, "replace");
    if (normalized === "" && searchQuery() !== "") {
      applySearch("");
      return;
    }
    if (normalized !== searchQuery()) {
      setSearchPending(true);
      searchTimer = window.setTimeout(() => {
        searchTimer = undefined;
        setSearchPending(false);
        applySearch(next);
      }, SEARCH_DEBOUNCE_MS);
    }
  }

  function handleSearchSubmit(raw: string) {
    clearSearchTimer();
    const normalized = raw.trim();
    if (normalized !== searchQuery()) {
      applySearch(raw);
    } else {
      void refreshMessages({ silent: false });
    }
  }

  function handleClearSearch() {
    clearSearchTimer();
    setSearchInput("");
    commitRoute({ query: "" }, "replace");
    if (searchQuery() !== "") {
      applySearch("");
    }
  }

  async function handleMoveMessage(message: MailDetail, target: MailMove) {
    if (movingMessage()) return;
    setMovingMessage(true);
    try {
      const result = await moveMail(message.id, target);
      if (disposed) return;
      const returnedFolder =
        typeof result === "object" &&
        result !== null &&
        "folder" in result &&
        isFolder(result.folder)
          ? result.folder
          : null;
      const destination: Folder =
        returnedFolder ?? (target === "restore" ? message.originalFolder : target);

      if (destination !== folder()) {
        setMessages((existing) => existing.filter((item) => item.id !== message.id));
        if (selectedId() === message.id) {
          closeMessage();
        }
      } else {
        setActiveMessage((current) =>
          current && current.id === message.id ? { ...current, folder: destination } : current,
        );
      }
      refreshAfterMailChange();

      const notice =
        target === "archive"
          ? "Moved to Archive"
          : target === "trash"
            ? "Moved to Trash"
            : `Restored to ${destination === "sent" ? "Sent" : "Inbox"}`;
      props.onNotify(notice, "success");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      props.onNotify(
        error instanceof ApiError ? error.message : "Could not move message.",
        "error",
      );
    } finally {
      if (!disposed) setMovingMessage(false);
    }
  }

  async function handleMarkUnread(message: MailDetail) {
    if (movingMessage()) return;
    setMovingMessage(true);
    try {
      await markMailUnread(message.id);
      if (disposed) return;
      setMessages((existing) =>
        existing.map((item) => (item.id === message.id ? { ...item, unread: true } : item)),
      );
      if (selectedId() === message.id) {
        closeMessage();
      }
      props.onNotify("Marked as unread", "success");
      refreshAfterMailChange();
    } catch (error) {
      if (disposed) return;
      if (error instanceof ApiError && error.status === 401) return;
      props.onNotify(
        error instanceof ApiError ? error.message : "Could not mark message as unread.",
        "error",
      );
    } finally {
      if (!disposed) setMovingMessage(false);
    }
  }

  function preferredSenderAlias(candidate?: string): string {
    const list = enabledAddresses();
    if (candidate) {
      const normalized = extractEmailAddress(candidate).toLowerCase();
      const matched = list.find((item) => item.address.toLowerCase() === normalized);
      if (matched) return matched.address;
    }
    const filtered = selectedAddress();
    if (filtered && list.some((item) => item.address === filtered)) {
      return filtered;
    }
    return list.find((item) => item.isDefault)?.address ?? list[0]?.address ?? "";
  }

  function openNewCompose(prefill?: MailtoDraft) {
    const draft = prefill && typeof prefill === "object" && "to" in prefill ? prefill : undefined;
    setDrawerOpen(false);
    setComposeDraft({
      from: preferredSenderAlias(),
      to: draft?.to ?? "",
      cc: draft?.cc ?? "",
      bcc: draft?.bcc ?? "",
      subject: draft?.subject ?? "",
      text: draft?.body ?? "",
    });
    setComposeOpen(true);
  }

  function openReplyCompose(message: MailDetail) {
    const isSent = message.originalFolder === "sent";
    setComposeDraft({
      from: preferredSenderAlias(isSent ? message.from : message.alias || message.to),
      to: isSent ? message.to : extractEmailAddress(message.from),
      subject: buildReplySubject(message.subject),
      text: buildReplyQuote(message),
      replyToId: message.id,
    });
    setComposeOpen(true);
  }

  function openForwardCompose(message: MailDetail) {
    const isSent = message.originalFolder === "sent";
    const body = message.text?.trim() || "";
    const header = `---------- Forwarded message ---------\nFrom: ${message.from}\nDate: ${message.date}\nSubject: ${message.subject}\nTo: ${message.to}\n\n`;
    setComposeDraft({
      from: preferredSenderAlias(isSent ? message.from : message.alias || message.to),
      to: "",
      subject: message.subject.toLowerCase().startsWith("fwd:")
        ? message.subject
        : `Fwd: ${message.subject}`,
      text: `${header}${body}`,
    });
    setComposeOpen(true);
  }

  function openDraftCompose(message: MailDetail) {
    setComposeDraft({
      id: message.id,
      from: preferredSenderAlias(message.from),
      to: message.to,
      cc: message.cc,
      bcc: message.bcc,
      subject: message.subject,
      text: message.text ?? "",
      attachments: message.attachments,
    });
    setComposeOpen(true);
  }

  async function handleDestroyMessage(message: MailDetail) {
    if (movingMessage()) return;
    setMovingMessage(true);
    try {
      await destroyEmails([message.id]);
      if (disposed) return;
      setMessages((existing) => existing.filter((item) => item.id !== message.id));
      if (selectedId() === message.id) closeMessage();
      props.onNotify("Deleted permanently", "success");
      refreshAfterMailChange();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      props.onNotify(
        error instanceof ApiError ? error.message : "Could not delete message.",
        "error",
      );
    } finally {
      if (!disposed) setMovingMessage(false);
    }
  }

  function toggleChecked(id: string) {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    const list = messages();
    if (checkedIds().size === list.length) setCheckedIds(new Set<string>());
    else setCheckedIds(new Set(list.map((m) => m.id)));
  }

  async function handleBatchMarkRead(read: boolean) {
    const ids = [...checkedIds()];
    if (!ids.length) return;
    try {
      await batchMarkRead(ids, read);
      setMessages((existing) =>
        existing.map((m) => (ids.includes(m.id) ? { ...m, unread: !read } : m)),
      );
      setCheckedIds(new Set<string>());
      props.onNotify(read ? "Marked as read" : "Marked as unread", "success");
      refreshAfterMailChange();
    } catch (error) {
      props.onNotify(error instanceof ApiError ? error.message : "Batch update failed.", "error");
    }
  }

  async function handleBatchMove(target: MailMove) {
    const ids = [...checkedIds()];
    if (!ids.length) return;
    try {
      await batchMoveMail(ids, target);
      setMessages((existing) => existing.filter((m) => !ids.includes(m.id)));
      if (selectedId() && ids.includes(selectedId()!)) closeMessage();
      setCheckedIds(new Set<string>());
      props.onNotify(target === "archive" ? "Archived selected" : "Moved to Trash", "success");
      refreshAfterMailChange();
    } catch (error) {
      props.onNotify(error instanceof ApiError ? error.message : "Batch move failed.", "error");
    }
  }

  async function handleBatchDestroy() {
    const ids = [...checkedIds()];
    if (!ids.length) return;
    try {
      await destroyEmails(ids);
      setMessages((existing) => existing.filter((m) => !ids.includes(m.id)));
      if (selectedId() && ids.includes(selectedId()!)) closeMessage();
      setCheckedIds(new Set<string>());
      props.onNotify("Deleted permanently", "success");
      refreshAfterMailChange();
    } catch (error) {
      props.onNotify(error instanceof ApiError ? error.message : "Batch delete failed.", "error");
    }
  }

  async function handleQuickMarkRead(item: MailSummary, read: boolean) {
    try {
      if (read) await markMailRead(item.id);
      else await markMailUnread(item.id);
      if (disposed) return;
      setMessages((existing) =>
        unreadOnly() && read
          ? existing.filter((m) => m.id !== item.id)
          : existing.map((m) => (m.id === item.id ? { ...m, unread: !read } : m)),
      );
      setActiveMessage((current) =>
        current?.id === item.id ? { ...current, unread: !read } : current,
      );
      if (!read && selectedId() === item.id) {
        closeMessage();
      }
      props.onNotify(read ? "Marked as read" : "Marked as unread", "success");
      refreshAfterMailChange();
    } catch (error) {
      if (disposed) return;
      if (error instanceof ApiError && error.status === 401) return;
      props.onNotify(
        error instanceof ApiError ? error.message : "Could not update message.",
        "error",
      );
    }
  }

  async function handleQuickMoveMessage(item: MailSummary, target: MailMove) {
    try {
      const result = await moveMail(item.id, target);
      if (disposed) return;
      const returnedFolder =
        typeof result === "object" &&
        result !== null &&
        "folder" in result &&
        isFolder(result.folder)
          ? result.folder
          : null;
      const destination: Folder =
        returnedFolder ?? (target === "restore" ? item.originalFolder : target);

      if (destination !== folder()) {
        setMessages((existing) => existing.filter((m) => m.id !== item.id));
        if (selectedId() === item.id) closeMessage({ animate: false });
      }
      refreshAfterMailChange();
      const notice =
        target === "archive"
          ? "Moved to Archive"
          : target === "trash"
            ? "Moved to Trash"
            : `Restored to ${destination === "sent" ? "Sent" : "Inbox"}`;
      props.onNotify(notice, "success");
    } catch (error) {
      if (disposed) return;
      if (error instanceof ApiError && error.status === 401) return;
      props.onNotify(
        error instanceof ApiError ? error.message : "Could not move message.",
        "error",
      );
    }
  }

  async function handleQuickDestroyMessage(item: MailSummary) {
    try {
      await destroyEmails([item.id]);
      if (disposed) return;
      setMessages((existing) => existing.filter((m) => m.id !== item.id));
      if (selectedId() === item.id) closeMessage({ animate: false });
      props.onNotify("Deleted permanently", "success");
      refreshAfterMailChange();
    } catch (error) {
      if (disposed) return;
      if (error instanceof ApiError && error.status === 401) return;
      props.onNotify(
        error instanceof ApiError ? error.message : "Could not delete message.",
        "error",
      );
    }
  }

  function openSettings(tab: SettingsTab = "general") {
    setDrawerOpen(false);
    readerPushedByUi = false;
    settingsPushedByUi = true;
    setSettingsTab(tab);
    setSettingsOpen(true);
    commitRoute({ settingsOpen: true, settingsTab: tab }, "push");
  }

  async function handleLogout() {
    try {
      await postLogout();
    } catch (error) {
      props.onNotify(
        error instanceof ApiError ? error.message : "Could not sign out. Try again.",
        "error",
      );
      return;
    }
    props.onSignedOut();
  }

  async function handleCreateTempAddress(options: {
    domain?: string;
    note?: string;
    ttlMinutes?: number | null;
    autoPurge?: boolean;
  }) {
    try {
      const created = await createAddress("", options.domain || domain() || undefined, {
        kind: "temp",
        note: options.note,
        ttlMinutes: options.ttlMinutes,
        autoPurge: options.autoPurge,
      });
      await loadAddresses();
      tabSync?.broadcastAddressesChanged();
      try {
        await navigator.clipboard.writeText(created.address);
        props.onNotify(`Created & copied ${created.address}`, "success");
      } catch {
        props.onNotify(`Created ${created.address}`, "success");
      }
    } catch (error) {
      props.onNotify(
        error instanceof ApiError ? error.message : "Could not create temporary alias.",
        "error",
      );
    }
  }

  async function handleCopyAddress(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      props.onNotify(`Copied ${address}`, "success");
    } catch {
      props.onNotify("Could not copy address.", "error");
    }
  }

  async function handleToggleAddress(item: AddressItem) {
    try {
      await setAddressEnabled(item.address, !item.enabled);
      await loadAddresses();
      tabSync?.broadcastAddressesChanged();
      props.onNotify(`${item.address} ${item.enabled ? "disabled" : "enabled"}`, "success");
    } catch (error) {
      props.onNotify(
        error instanceof ApiError ? error.message : "Could not update alias.",
        "error",
      );
    }
  }

  createEffect(
    () => {
      const open = settingsOpen();
      const id = selectedId();
      const active = activeMessage();
      return {
        open,
        id,
        subject: active?.id === id ? active.subject : null,
        query: searchQuery(),
        currentFolder: folder(),
        unread: inboxUnread(),
        brand: siteName(),
        showUnread: titleUnreadBadge(),
        flashing: hasNewMailAlert() && titleFlashOnNew(),
      };
    },
    ({ open, id, subject, query, currentFolder, unread, brand, showUnread, flashing }) => {
      const prefix = showUnread && unread > 0 ? `(${unread}) ` : "";
      let baseTitle: string;
      if (open) {
        baseTitle = `${prefix}Settings · ${brand}`;
      } else if (id && subject !== null) {
        baseTitle = `${prefix}${subject || "(No subject)"} · ${brand}`;
      } else {
        const folderLabel = FOLDER_TITLES[currentFolder];
        baseTitle = query
          ? `${prefix}“${query}” · ${folderLabel} · ${brand}`
          : `${prefix}${folderLabel} · ${brand}`;
      }

      if (!flashing) {
        document.title = baseTitle;
        return;
      }

      const alertTitle = `${prefix}New mail · ${brand}`;
      let showAlert = true;
      document.title = alertTitle;
      const timer = window.setInterval(() => {
        showAlert = !showAlert;
        document.title = showAlert ? alertTitle : baseTitle;
      }, 1200);
      return () => {
        window.clearInterval(timer);
      };
    },
  );

  let initializedThreadView = false;
  createEffect(
    () => threadView(),
    (enabled) => {
      if (!initializedThreadView) {
        initializedThreadView = true;
        return;
      }
      void loadMessages();
      const current = activeMessage();
      if (current) {
        if (enabled) void loadThreadForDetail(current);
        else setThreadMessages([]);
      }
    },
  );

  onSettled(() => {
    disposed = false;
    tabSync = createTabSync({
      onMessage: (msg) => {
        if (disposed) return;
        if (msg.type === "mail.changed") {
          refreshAfterMailChange({ broadcast: false });
        } else if (msg.type === "addresses.changed") {
          void loadAddresses();
        } else if (msg.type === "realtime.event") {
          handleRealtimePayload(
            JSON.stringify({
              type: msg.eventType,
              messageId: msg.messageId,
              alias: msg.alias,
            }),
            { broadcast: false },
          );
        }
      },
      onLeaderChange: (leader) => {
        if (disposed) return;
        if (leader) {
          if (realtimeConfig.enabled) {
            connectRealtime(realtimeConfig.transport);
          }
        } else {
          closeRealtime();
        }
      },
    });
    const launchAction = parseLaunchAction(window.location);
    void loadSessionRole();
    const addressesReady = loadAddresses();
    void loadMessages();

    const deepLinkId = props.initialMailId ?? initialRoute.mailId;
    commitRoute({ mailId: deepLinkId }, "replace");
    if (deepLinkId) {
      props.onConsumeInitialMailId();
      void openMessage(deepLinkId, { syncUrl: false, animate: false, syncFolder: true });
    }
    if (launchAction) {
      void addressesReady.then(() => {
        if (disposed) return;
        if (launchAction.kind === "compose") {
          openNewCompose(launchAction.draft);
        } else if (launchAction.kind === "new_temp") {
          void handleCreateTempAddress({ autoPurge: tempAutoPurge() });
        }
      });
    }

    const onPopState = () => {
      readerPushedByUi = false;
      settingsPushedByUi = false;
      const next = parseCurrentRoute();
      if (next.settingsOpen) {
        setSettingsTab(next.settingsTab);
        setSettingsOpen(true);
        return;
      }
      if (settingsOpen()) {
        setSettingsOpen(false);
      }
      const listChanged =
        next.folder !== folder() ||
        next.address !== selectedAddress() ||
        next.query !== searchQuery() ||
        next.unreadOnly !== unreadOnly();

      if (listChanged) {
        clearSearchTimer();
        setFolder(next.folder);
        setSelectedAddress(next.address);
        setSearchInput(next.query);
        setSearchQuery(next.query);
        setUnreadOnly(next.unreadOnly);
        setCheckedIds(new Set<string>());
        void loadMessages({
          folder: next.folder,
          address: next.address,
          query: next.query,
          unreadOnly: next.unreadOnly,
        });
      }

      if (next.mailId) {
        if (next.mailId !== selectedId()) {
          void openMessage(next.mailId, { syncUrl: false });
        }
      } else if (selectedId()) {
        closeMessage({ syncUrl: false });
      }
    };

    const triggerBackgroundRefresh = (minGapMs: number, allowHidden = false) => {
      if (!allowHidden && document.visibilityState !== "visible") return;
      if (Date.now() - lastRefreshAt < minGapMs) return;
      void refreshMessages({ silent: true });
    };

    const intervalId = window.setInterval(() => {
      if (realtimeConnected) return;
      if (tabSync && !tabSync.isLeader()) return;
      const isVisible = document.visibilityState === "visible";
      const minGap = isVisible
        ? BACKGROUND_REFRESH_MS - 1_000
        : BACKGROUND_HIDDEN_REFRESH_MS - 1_000;
      triggerBackgroundRefresh(minGap, true);
    }, POLL_TICK_MS);

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        setHasNewMailAlert(false);
        triggerBackgroundRefresh(FOREGROUND_REFRESH_MIN_GAP_MS);
      }
    };

    const onFocus = () => {
      setHasNewMailAlert(false);
      triggerBackgroundRefresh(FOREGROUND_REFRESH_MIN_GAP_MS);
    };

    const onOnline = () => {
      triggerBackgroundRefresh(0);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (composeOpen() || settingsOpen() || drawerOpen()) return;
      if (document.querySelector('[role="menu"]')) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = event.key;
      if (key === "j" || key === "ArrowDown" || key === "k" || key === "ArrowUp") {
        const list = messages();
        if (!list.length) return;
        event.preventDefault();
        const currentIndex = list.findIndex((item) => item.id === selectedId());
        const nextIndex =
          key === "j" || key === "ArrowDown"
            ? currentIndex < 0
              ? 0
              : Math.min(list.length - 1, currentIndex + 1)
            : currentIndex < 0
              ? list.length - 1
              : Math.max(0, currentIndex - 1);
        const next = list[nextIndex];
        if (next && next.id !== selectedId()) {
          void openMessage(next.id);
        }
        return;
      }

      if (key === "c") {
        event.preventDefault();
        openNewCompose();
        return;
      }

      if (key === "/") {
        const searchEl = document.querySelector<HTMLInputElement>(".search-input");
        if (searchEl) {
          event.preventDefault();
          if (searchEl.offsetParent === null) {
            document.querySelector<HTMLButtonElement>("[data-mobile-search-toggle]")?.click();
            window.requestAnimationFrame(() => {
              const revealed = document.querySelector<HTMLInputElement>(".search-input");
              revealed?.focus();
              revealed?.select();
            });
          } else {
            searchEl.focus();
            searchEl.select();
          }
        }
        return;
      }

      if (key === "Escape" && selectedId()) {
        event.preventDefault();
        closeMessage();
        return;
      }

      const current = activeMessage();
      if (!current || readerLoading() || current.id !== selectedId()) return;

      if (key === "r") {
        event.preventDefault();
        openReplyCompose(current);
      } else if (key === "e" && current.folder !== "archive") {
        event.preventDefault();
        void handleMoveMessage(current, "archive");
      } else if (key === "u" && !current.unread && current.originalFolder === "inbox") {
        event.preventDefault();
        void handleMarkUnread(current);
      }
    };

    window.addEventListener("popstate", onPopState);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      disposed = true;
      document.title = siteName();
      clearSearchTimer();
      closeRealtime();
      tabSync?.dispose();
      tabSync = null;
      window.clearInterval(intervalId);
      window.removeEventListener("popstate", onPopState);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("keydown", onKeyDown);
    };
  });

  return (
    <div class={["mail-shell", { "reader-active": selectedId() !== null }]}>
      <aside class="sidebar-pane" aria-label="Mailbox navigation">
        <MailboxNav
          folder={folder()}
          selectedAddress={selectedAddress()}
          addresses={addresses()}
          inboxUnread={inboxUnread()}
          unreadByAlias={unreadByAlias()}
          domain={domain()}
          domains={domains()}
          tempAutoPurge={tempAutoPurge()}
          onSelectFolder={handleSelectFolder}
          onSelectAddress={handleSelectAddress}
          onOpenCompose={openNewCompose}
          onOpenSettings={openSettings}
          onLogout={handleLogout}
          onCreateTempAddress={handleCreateTempAddress}
          onCopyAddress={handleCopyAddress}
          onToggleAddress={handleToggleAddress}
        />
      </aside>

      <MessageList
        folder={folder()}
        selectedAddress={selectedAddress()}
        searchQuery={searchInput()}
        activeSearch={searchQuery()}
        searching={searching()}
        counts={listCounts()}
        inboxUnread={inboxUnread()}
        unreadOnly={unreadOnly()}
        onToggleUnread={handleToggleUnread}
        addresses={addresses()}
        domain={domain()}
        domains={domains()}
        messages={messages()}
        selectedId={selectedId()}
        checkedIds={checkedIds()}
        loading={listLoading()}
        refreshing={refreshing()}
        loadingMore={loadingMore()}
        hasMore={nextCursor() !== null}
        error={listError()}
        onSelectMessage={(id) => {
          void openMessage(id);
        }}
        onToggleChecked={toggleChecked}
        onToggleSelectAll={toggleSelectAll}
        onClearChecked={() => setCheckedIds(new Set<string>())}
        onBatchMarkRead={handleBatchMarkRead}
        onBatchMove={handleBatchMove}
        onBatchDestroy={handleBatchDestroy}
        onQuickMarkRead={handleQuickMarkRead}
        onQuickMoveMessage={handleQuickMoveMessage}
        onQuickDestroyMessage={handleQuickDestroyMessage}
        onSelectFolder={handleSelectFolder}
        onSelectAddress={handleSelectAddress}
        onSearchInput={handleSearchInput}
        onSearchSubmit={handleSearchSubmit}
        onClearSearch={handleClearSearch}
        onRefresh={() => refreshMessages({ silent: false })}
        onLoadMore={() => loadMore()}
        onOpenDrawer={() => setDrawerOpen(true)}
        onOpenCompose={openNewCompose}
        onNotify={props.onNotify}
      />

      <MessageReader
        folder={folder()}
        previewSummary={selectedSummary()}
        message={activeMessage()}
        threadMessages={threadMessages()}
        loading={readerLoading()}
        onSelectThreadMessage={(id) => {
          void openMessage(id, { animate: false });
        }}
        moving={movingMessage()}
        error={readerError()}
        onBack={() => closeMessage()}
        onReply={openReplyCompose}
        onForward={openForwardCompose}
        onEditDraft={openDraftCompose}
        onMarkUnread={handleMarkUnread}
        onMove={handleMoveMessage}
        onDestroy={handleDestroyMessage}
        onRetry={() => {
          const id = selectedId();
          if (id) void openMessage(id, { syncUrl: false });
        }}
        onNotify={props.onNotify}
      />

      <Drawer side="left" open={drawerOpen()} onOpenChange={(next) => setDrawerOpen(next)}>
        <DrawerBackdrop />
        <DrawerContent class="mobile-nav-drawer">
          <div class="drawer-header">
            <div>
              <DrawerTitle>Mailbox</DrawerTitle>
              <DrawerDescription>Folders, aliases, and settings.</DrawerDescription>
            </div>
            <DrawerClose class="icon-btn" aria-label="Close navigation drawer">
              <IconClose />
            </DrawerClose>
          </div>
          <MailboxNav
            folder={folder()}
            selectedAddress={selectedAddress()}
            addresses={addresses()}
            inboxUnread={inboxUnread()}
            unreadByAlias={unreadByAlias()}
            domain={domain()}
            domains={domains()}
            tempAutoPurge={tempAutoPurge()}
            onSelectFolder={handleSelectFolder}
            onSelectAddress={handleSelectAddress}
            onOpenCompose={openNewCompose}
            onOpenSettings={openSettings}
            onLogout={handleLogout}
            onCreateTempAddress={handleCreateTempAddress}
            onCopyAddress={handleCopyAddress}
            onToggleAddress={handleToggleAddress}
          />
        </DrawerContent>
      </Drawer>

      <Show when={composeOpen()}>
        <ComposeDialog
          open={composeOpen()}
          draft={composeDraft()}
          addresses={enabledAddresses()}
          onOpenChange={(next) => setComposeOpen(next)}
          onSent={() => {
            props.onNotify("Message sent", "success");
            tabSync?.broadcastMailChanged();
            if (folder() === "sent" || folder() === "drafts") {
              void refreshMessages({ silent: true });
            }
          }}
          onDraftSaved={(opts) => {
            if (!opts?.silent) props.onNotify("Draft saved", "success");
            tabSync?.broadcastMailChanged();
            if (folder() === "drafts") void refreshMessages({ silent: true });
          }}
        />
      </Show>

      <Show when={settingsOpen()}>
        <SettingsDialog
          open={settingsOpen()}
          initialTab={settingsTab()}
          addresses={addresses()}
          domain={domain()}
          domains={domains()}
          catchAllEnabled={catchAllEnabled()}
          tempAutoPurge={tempAutoPurge()}
          tempPurgeGraceSeconds={tempPurgeGraceSeconds()}
          isAdmin={isAdmin()}
          userEmail={userEmail()}
          recoveryCodesRemaining={recoveryCodesRemaining()}
          onOpenChange={(next) => {
            if (!next) {
              setSettingsOpen(false);
              if (settingsPushedByUi) {
                settingsPushedByUi = false;
                window.history.back();
              } else {
                commitRoute({ settingsOpen: false }, "replace");
              }
            } else {
              setSettingsOpen(true);
            }
          }}
          onTabChange={(tab) => {
            setSettingsTab(tab);
            commitRoute({ settingsOpen: true, settingsTab: tab }, "replace");
          }}
          onAddressesChanged={async () => {
            await loadAddresses();
            tabSync?.broadcastAddressesChanged();
          }}
          onLogout={handleLogout}
          onNotify={props.onNotify}
        />
      </Show>
    </div>
  );
}

export function App() {
  const toaster = createToaster();
  const [authPhase, setAuthPhase] = createSignal<AuthPhase>({ kind: "checking" });
  const [pendingMailId, setPendingMailId] = createSignal<string | null>(parseCurrentRoute().mailId);

  function notify(message: string, kind: "success" | "error" = "success") {
    if (kind === "error") {
      toaster.error(message);
    } else {
      toaster.success(message);
    }
  }

  onSettled(() => {
    setUnauthorizedHandler(() => {
      const currentDeepLink = parseCurrentRoute().mailId;
      if (currentDeepLink) setPendingMailId(currentDeepLink);
      setAuthPhase({
        kind: "login",
        error: "Your session expired. Sign in again to continue.",
      });
    });

    void (async () => {
      try {
        const session = await getSession();
        setSiteName(session.siteName);
        if (session.authenticated) {
          setAuthPhase({ kind: "authenticated" });
        } else {
          setAuthPhase({ kind: "login", error: null });
        }
      } catch (error) {
        setAuthPhase({
          kind: "login",
          error:
            error instanceof ApiError
              ? error.message
              : "Could not verify session. Sign in to continue.",
        });
      }
    })();

    return () => {
      setUnauthorizedHandler(null);
      toaster.dismiss();
    };
  });

  return (
    <Errored
      fallback={(err, reset) => (
        <main class="auth-shell">
          <section class="auth-panel" role="alert">
            <div class="auth-header">
              <h1>Something went wrong</h1>
              <p class="auth-lead">{String(err())}</p>
            </div>
            <div class="auth-actions">
              <Button type="button" data-variant="solid" onClick={reset}>
                Reload view
              </Button>
            </div>
          </section>
        </main>
      )}
    >
      <Show
        when={authPhase().kind !== "checking"}
        fallback={
          <main class="auth-shell">
            <div class="boot-status" role="status" aria-live="polite">
              Checking session…
            </div>
          </main>
        }
      >
        <Show
          when={authPhase().kind === "authenticated"}
          fallback={
            <AuthView
              phase={
                authPhase() as Exclude<AuthPhase, { kind: "checking" } | { kind: "authenticated" }>
              }
              pendingMailId={pendingMailId()}
              onPhaseChange={(next) => setAuthPhase(next)}
            />
          }
        >
          <MailboxWorkspace
            initialMailId={pendingMailId()}
            onConsumeInitialMailId={() => setPendingMailId(null)}
            onSignedOut={(message) => {
              setPendingMailId(null);
              resetRouteUrl();
              document.title = siteName();
              setAuthPhase({ kind: "login", error: message ?? null });
            }}
            onNotify={notify}
          />
        </Show>
      </Show>

      <ToastRegion toaster={toaster} side="bottom" align="end">
        {() => (
          <Toast class="mw-toast">
            <div class="mw-toast-body">
              <ToastTitle />
              <ToastDescription />
            </div>
            <ToastClose aria-label="Dismiss notification">
              <IconClose />
            </ToastClose>
          </Toast>
        )}
      </ToastRegion>
    </Errored>
  );
}
