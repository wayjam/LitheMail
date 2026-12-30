import assert from "node:assert/strict";
import test from "node:test";
import {
  FOLDERS,
  SETTINGS_TABS,
  buildRouteUrlForLocation,
  parseLaunchAction,
  parseMailtoHref,
  parseRouteFromLocation,
} from "../src/router.ts";
import { findVerificationCode } from "../src/verification-code.ts";
import { isBulkMail } from "../worker/bulk-mail.ts";
import { previewOf } from "../worker/preview.ts";

// Deterministic Mulberry32 PRNG for reproducible property testing
function makeRng(seed = 0x5f3759df) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function int(rng, min, max) {
  return Math.floor(rng() * (max - min + 1)) + min;
}

function forAll(name, runs, generator, predicate) {
  test(name, () => {
    const rng = makeRng(0x20261205);
    for (let i = 0; i < runs; i += 1) {
      const sample = generator(rng, i);
      try {
        predicate(sample);
      } catch (err) {
        err.message = `[run=${i}] ${err.message}\nsample=${JSON.stringify(sample)}`;
        throw err;
      }
    }
  });
}

// Mirror of mergeHeadPage from src/App.tsx for property verification
function mergeHeadPage(existing, fresh, freshNext, hasPaginated) {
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

const TRANSACTIONAL_HEADERS = [
  "Feedback-ID",
  "DKIM-Signature",
  "X-SES-Outgoing",
  "X-SG-EID",
  "Message-ID",
  "X-Mailer",
  "Return-Path",
];

forAll(
  "isBulkMail: transactional headers alone never classify as bulk",
  200,
  (rng) => {
    const count = int(rng, 0, 12);
    const headers = [];
    for (let i = 0; i < count; i += 1) {
      const key = pick(rng, TRANSACTIONAL_HEADERS);
      const cased = rng() > 0.5 ? key.toLowerCase() : key.toUpperCase();
      headers.push({ key: cased, value: `val-${int(rng, 1, 9999)}` });
    }
    if (rng() > 0.5) {
      headers.push({ key: "Precedence", value: pick(rng, ["normal", "first-class", ""]) });
    }
    return headers;
  },
  (headers) => {
    const res = isBulkMail(headers);
    assert.equal(res.bulk, false);
    assert.deepEqual(res.reasons, []);
  },
);

const BULK_TRIGGERS = [
  { key: "List-Unsubscribe", value: "<https://example.com/unsub>" },
  { key: "List-Id", value: "<news.example.com>" },
  { key: "Precedence", value: "bulk" },
  { key: "Precedence", value: "LIST" },
  { key: "Precedence", value: "Junk" },
  { key: "X-Campaign", value: "spring-2026" },
  { key: "X-Campaign-ID", value: "cmp_123" },
  { key: "X-CampaignID", value: "9981" },
];

forAll(
  "isBulkMail: any bulk header trigger classifies as bulk regardless of case or map/array form",
  200,
  (rng) => {
    const trigger = pick(rng, BULK_TRIGGERS);
    const casedKey = rng() > 0.5 ? trigger.key.toLowerCase() : trigger.key.toUpperCase();
    const entries = [{ key: casedKey, value: `  ${trigger.value}  ` }];
    const extraCount = int(rng, 0, 5);
    for (let i = 0; i < extraCount; i += 1) {
      entries.push({ key: pick(rng, TRANSACTIONAL_HEADERS), value: `x-${i}` });
    }
    return { entries, asRecord: rng() > 0.5 };
  },
  ({ entries, asRecord }) => {
    const input = asRecord ? Object.fromEntries(entries.map((e) => [e.key, e.value])) : entries;
    const res = isBulkMail(input);
    assert.equal(res.bulk, true);
    assert.ok(res.reasons.length >= 1);
  },
);

const OTP_LABELS = [
  "Verification code:",
  "Your security code is",
  "OTP =",
  "验证码：",
  "校验码为",
  "認証コード:",
];

forAll(
  "findVerificationCode: extracts unique labeled OTPs and ignores quoted history",
  200,
  (rng) => {
    const len = int(rng, 4, 8);
    let code = "";
    for (let i = 0; i < len; i += 1) code += String(int(rng, 0, 9));
    const quotedCode = String(int(rng, 100000, 999999));
    const label = pick(rng, OTP_LABELS);
    const body = `${label} ${code}\n\nOn Mon, Jan 1, 2026 Someone <a@b.com> wrote:\n> ${label} ${quotedCode}`;
    return { code, body };
  },
  ({ code, body }) => {
    assert.equal(findVerificationCode("Account notice", body, null), code);
  },
);

forAll(
  "findVerificationCode: returns null when multiple distinct codes exist in current body",
  150,
  (rng) => {
    const c1 = String(int(rng, 100000, 499999));
    const c2 = String(int(rng, 500000, 999999));
    return { c1, c2 };
  },
  ({ c1, c2 }) => {
    const body = `Verification code: ${c1}\nBackup passcode: ${c2}`;
    assert.equal(findVerificationCode("Sign-in", body, null), null);
  },
);

forAll(
  "mergeHeadPage: preserves descending (date, id) order with zero duplicates across ties",
  250,
  (rng) => {
    const makeItems = (count, prefix) => {
      const items = [];
      for (let i = 0; i < count; i += 1) {
        // Deliberately generate ties on date
        const day = int(rng, 1, 5);
        items.push({
          id: `${prefix}-${int(rng, 10, 99)}-${i}`,
          date: `2026-12-0${day}T12:00:00.000Z`,
        });
      }
      const unique = new Map(items.map((it) => [it.id, it]));
      return [...unique.values()].sort((a, b) =>
        b.date !== a.date ? (b.date > a.date ? 1 : -1) : b.id > a.id ? 1 : -1,
      );
    };
    const existing = makeItems(int(rng, 0, 40), "msg");
    const fresh = makeItems(int(rng, 1, 20), rng() > 0.5 ? "msg" : "new");
    const freshNext = rng() > 0.2 ? "cursor-1" : null;
    const hasPaginated = rng() > 0.3;
    return { existing, fresh, freshNext, hasPaginated };
  },
  ({ existing, fresh, freshNext, hasPaginated }) => {
    const { messages } = mergeHeadPage(existing, fresh, freshNext, hasPaginated);
    const ids = messages.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length, "No duplicate message IDs");
    for (let i = 1; i < messages.length; i += 1) {
      const prev = messages[i - 1];
      const curr = messages[i];
      const okOrder = prev.date > curr.date || (prev.date === curr.date && prev.id > curr.id);
      assert.equal(okOrder, true, "Strictly descending (date, id) order");
    }
  },
);

test("Node self-hosted adapter: SQLite D1 migrations, FS R2, /inbound/relay, and SSE realtime end-to-end", async () => {
  const { createHash } = await import("node:crypto");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { applyMigrations, createFsAssets, createFsR2, createNodeApp, createSqliteD1 } =
    await import("../dist-server/node.mjs");

  const dir = await mkdtemp(join(tmpdir(), "mw-selfhost-"));
  const sqlite = createSqliteD1(join(dir, "test.sqlite"));
  try {
    await applyMigrations(sqlite.raw, "migrations");

    const relaySecret = "selfhost-relay-test-secret";
    const env = {
      DB: sqlite.db,
      MAIL: createFsR2(join(dir, "r2")),
      ASSETS: createFsAssets("dist"),
      MAIL_DOMAIN: "example.com",
      ADMIN_EMAIL: "admin@example.com",
      INBOUND_RELAY_SECRET: relaySecret,
      REALTIME_TRANSPORT: "sse",
    };

    const { app } = createNodeApp();
    const ctx = {
      waitUntil(promise) {
        promise.catch(() => {});
      },
      passThroughOnException() {},
      props: {},
    };

    // 1. Unauthenticated session check + SSE endpoint auth guard
    const sessRes = await app.fetch(new Request("http://localhost/api/auth/session"), env, ctx);
    assert.equal(sessRes.status, 200);
    assert.equal((await sessRes.json()).authenticated, false);

    const unauthSse = await app.fetch(
      new Request("http://localhost/api/realtime/events"),
      env,
      ctx,
    );
    assert.equal(unauthSse.status, 401);

    // 2. Relay rejects invalid Bearer secret
    const badRes = await app.fetch(
      new Request("http://localhost/inbound/relay", {
        method: "POST",
        headers: {
          Authorization: "Bearer wrong-token",
          "X-Mail-From": "sender@example.org",
          "X-Mail-To": "box@example.com",
        },
        body: "Subject: hi\r\n\r\nhello",
      }),
      env,
      ctx,
    );
    assert.equal(badRes.status, 401);

    // 3. Relay returns 422 for unknown mailbox (explicit SMTP reject)
    const unknownRes = await app.fetch(
      new Request("http://localhost/inbound/relay", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${relaySecret}`,
          "X-Mail-From": "sender@example.org",
          "X-Mail-To": "missing@example.com",
        },
        body: "From: sender@example.org\r\nTo: missing@example.com\r\nSubject: hi\r\n\r\nhello",
      }),
      env,
      ctx,
    );
    assert.equal(unknownRes.status, 422);
    assert.equal((await unknownRes.json()).rejected, true);

    // 4. Seed account + alias + session cookie, open SSE stream, and verify immediate mail.new push
    const rawSession = "a".repeat(64);
    const sessionHash = createHash("sha256").update(rawSession).digest("hex");
    sqlite.raw.exec(`
      INSERT INTO auth_account (id, email, password_hash, totp_secret, last_totp_step, disabled)
      VALUES (1, NULL, 'hash', 'secret', 0, 0);
      INSERT INTO auth_tokens (token_hash, kind, expires_at, account_id)
      VALUES ('${sessionHash}', 'session', unixepoch() + 3600, 1);
      INSERT INTO mail_addresses (address, is_default, account_id, enabled, kind)
      VALUES ('box@example.com', 1, 1, 1, 'permanent');
    `);

    const authedSess = await app.fetch(
      new Request("http://localhost/api/auth/session", {
        headers: { Cookie: `lithemail_session=${rawSession}` },
      }),
      env,
      ctx,
    );
    const authedBody = await authedSess.json();
    assert.equal(authedBody.realtimeEnabled, true);
    assert.equal(authedBody.realtimeTransport, "sse");

    const sseRes = await app.fetch(
      new Request("http://localhost/api/realtime/events", {
        headers: { Cookie: `lithemail_session=${rawSession}` },
      }),
      env,
      ctx,
    );
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get("Content-Type") ?? "", /text\/event-stream/);
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    const firstChunk = await reader.read();
    assert.match(decoder.decode(firstChunk.value), /: connected/);

    const okRes = await app.fetch(
      new Request("http://localhost/inbound/relay", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${relaySecret}`,
          "X-Mail-From": "sender@example.org",
          "X-Mail-To": "box@example.com",
        },
        body: "From: sender@example.org\r\nTo: box@example.com\r\nSubject: Relay OTP\r\n\r\nVerification code: 918273",
      }),
      env,
      ctx,
    );
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.ok, true);
    assert.equal(okBody.delivered, true);

    const eventChunk = await reader.read();
    const eventText = decoder.decode(eventChunk.value);
    assert.match(eventText, /^data: /);
    const parsedEvent = JSON.parse(eventText.replace(/^data: /, "").trim());
    assert.equal(parsedEvent.type, "mail.new");
    assert.equal(parsedEvent.messageId, okBody.messageId);
    assert.equal(parsedEvent.alias, "box@example.com");
    await reader.cancel();

    const stored = await sqlite.db
      .prepare("SELECT subject, raw_key FROM mail_messages WHERE id = ?")
      .bind(okBody.messageId)
      .first();
    assert.equal(stored?.subject, "Relay OTP");
    const rawObj = await env.MAIL.get(stored.raw_key);
    assert.ok(rawObj);
    assert.match(await rawObj.text(), /918273/);
  } finally {
    sqlite.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("previewOf: strips head, style, script, comments, and decodes entities from HTML-only mail", () => {
  const html = `<!DOCTYPE html>
<html>
  <head>
    <title>Meta</title>
    <style>
      @media all and (max-width: 480px){*[class="mb_hide"]{display:none!important;}}
      ${".cls{color:#333;}".repeat(400)}
    </style>
  </head>
  <body>
    <!-- hidden preheader -->
    <div>Hi&nbsp;there,&zwnj;\u200b use code <strong>446878</strong> to log in &amp; verify.</div>
    <script>window.secret = 1;</script>
    <p>It expires in 10 minutes.</p>
  </body>
</html>`;
  const result = previewOf({ text: "", html });
  assert.equal(result, "Hi there, use code 446878 to log in & verify. It expires in 10 minutes.");
  assert.doesNotMatch(result, /@media|mb_hide|window\.secret|preheader|Meta/);
});

test("previewOf: falls back to html when text only contains whitespace or zero-width fillers", () => {
  assert.equal(
    previewOf({
      text: "  \u200c\u200b\ufeff \n\t ",
      html: "<p>Hello &#39;world&#39; &#x2192; ok</p>",
    }),
    "Hello 'world' → ok",
  );
});

test("previewOf: handles unclosed style/comment/tag safely and enforces 240 char limit", () => {
  assert.equal(previewOf({ text: "", html: "<style>@media all { .a { color: red;" }), "");
  assert.equal(
    previewOf({ text: "", html: "<p>Visible text</p><!-- unclosed comment" }),
    "Visible text",
  );
  assert.equal(previewOf({ text: "", html: "<p>Hello</p><div class='x" }), "Hello");
  assert.equal(previewOf({ text: "a".repeat(300), html: "" }).length, 240);
});

const ROUTE_MAIL_IDS = [null, "msg-123", "id/with/slash", "msg with space", "a+b=c&d", "café-é"];
const ROUTE_ADDRESSES = ["", "work@example.com", "shop+tag@other.example.com"];
const ROUTE_QUERIES = ["", "invoice", "中文 搜索", "a&b=c"];
const ROUTE_BASE_URLS = ["/", "/mail/", "./"];

forAll(
  "router: parseRouteFromLocation round-trips buildRouteUrlForLocation across base URLs",
  300,
  (rng) => {
    const baseUrl = pick(rng, ROUTE_BASE_URLS);
    const settingsOpen = rng() > 0.78;
    const state = settingsOpen
      ? {
          folder: "inbox",
          mailId: null,
          settingsOpen: true,
          settingsTab: pick(rng, SETTINGS_TABS),
          address: "",
          query: "",
          unreadOnly: false,
        }
      : {
          folder: pick(rng, FOLDERS),
          mailId: pick(rng, ROUTE_MAIL_IDS),
          settingsOpen: false,
          settingsTab: "general",
          address: pick(rng, ROUTE_ADDRESSES),
          query: pick(rng, ROUTE_QUERIES),
          unreadOnly: rng() > 0.5,
        };
    const originLoc =
      baseUrl === "./"
        ? { pathname: "/demo/index.html", search: "?keep=1", hash: "" }
        : { pathname: baseUrl, search: "", hash: "" };
    return { baseUrl, state, originLoc };
  },
  ({ baseUrl, state, originLoc }) => {
    const built = buildRouteUrlForLocation(state, originLoc, baseUrl);
    const parsedUrl = new URL(built, "https://lithemail.example");
    const parsed = parseRouteFromLocation(
      { pathname: parsedUrl.pathname, search: parsedUrl.search, hash: parsedUrl.hash },
      baseUrl,
    );
    assert.deepEqual(parsed, state);
  },
);

test("router: hash mode reads legacy ?mail= on initial load and strips it on navigation", () => {
  const initialLoc = { pathname: "/demo/", search: "?mail=legacy-42&keep=1", hash: "" };
  const initial = parseRouteFromLocation(initialLoc, "./");
  assert.equal(initial.folder, "inbox");
  assert.equal(initial.mailId, "legacy-42");

  const nextUrl = buildRouteUrlForLocation({ ...initial, mailId: null }, initialLoc, "./");
  assert.equal(nextUrl, "/demo/?keep=1#/inbox");

  const afterUrl = new URL(nextUrl, "https://lithemail.example");
  const after = parseRouteFromLocation(
    { pathname: afterUrl.pathname, search: afterUrl.search, hash: afterUrl.hash },
    "./",
  );
  assert.equal(after.folder, "inbox");
  assert.equal(after.mailId, null);

  const directHash = parseRouteFromLocation(
    { pathname: "/demo/", search: "?mail=stale", hash: "#/sent" },
    "./",
  );
  assert.equal(directHash.folder, "sent");
  assert.equal(directHash.mailId, null);
});

test("router: parseMailtoHref and parseLaunchAction handle protocol, compose, and new_temp shortcuts", () => {
  const scheme = `${"mail"}to:`;
  const params = new URLSearchParams({
    cc: "bob@example.test",
    Subject: "Hello World",
    body: "Line 1\nLine 2",
  });
  const parsed = parseMailtoHref(`${scheme}alice%40example.test?${params.toString()}`);
  assert.deepEqual(parsed, {
    to: "alice@example.test",
    cc: "bob@example.test",
    bcc: undefined,
    subject: "Hello World",
    body: "Line 1\nLine 2",
  });

  const encoded = encodeURIComponent(`${scheme}support@example.test?subject=Help`);
  const actionMailto = parseLaunchAction({
    pathname: "/",
    search: `?mailto=${encoded}`,
    hash: "",
  });
  assert.deepEqual(actionMailto, {
    kind: "compose",
    draft: {
      to: "support@example.test",
      cc: undefined,
      bcc: undefined,
      subject: "Help",
      body: undefined,
    },
  });

  assert.deepEqual(parseLaunchAction({ pathname: "/", search: "?compose=1", hash: "" }), {
    kind: "compose",
  });
  assert.deepEqual(parseLaunchAction({ pathname: "/", search: "?new_temp=1", hash: "" }), {
    kind: "new_temp",
  });
  assert.equal(parseLaunchAction({ pathname: "/", search: "?q=test", hash: "" }), null);
});

test("JMAP threading: Email/query collapseThreads, Email/get xThreadCount, and Thread/get", async () => {
  const { createHash } = await import("node:crypto");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { applyMigrations, createFsAssets, createFsR2, createNodeApp, createSqliteD1 } =
    await import("../dist-server/node.mjs");

  const dir = await mkdtemp(join(tmpdir(), "mw-thread-"));
  const sqlite = createSqliteD1(join(dir, "test.sqlite"));
  try {
    await applyMigrations(sqlite.raw, "migrations");

    const env = {
      DB: sqlite.db,
      MAIL: createFsR2(join(dir, "r2")),
      ASSETS: createFsAssets("dist"),
      MAIL_DOMAIN: "example.test",
      ADMIN_EMAIL: "admin@example.test",
    };

    const rawSession = "b".repeat(64);
    const sessionHash = createHash("sha256").update(rawSession).digest("hex");
    sqlite.raw.exec(`
      INSERT INTO auth_account (id, email, password_hash, totp_secret, last_totp_step, disabled)
      VALUES (1, NULL, 'hash', 'secret', 0, 0);
      INSERT INTO auth_tokens (token_hash, kind, expires_at, account_id)
      VALUES ('${sessionHash}', 'session', unixepoch() + 3600, 1);
      INSERT INTO mail_addresses (address, is_default, account_id, enabled, kind)
      VALUES ('box@example.test', 1, 1, 1, 'permanent');

      INSERT INTO mail_messages (
        id, folder, alias, sender, recipients, subject, preview, date, unread,
        text_body, html_body, size, account_id, moved_folder, thread_id
      ) VALUES
        ('m1', 'inbox', 'box@example.test', 'alice@example.test', 'box@example.test',
         'Thread A', 'First message', '2026-12-30T10:00:00.000Z', 0, 'First', '', 100, 1, NULL, 'thr-a'),
        ('m2', 'inbox', 'box@example.test', 'bob@example.test', 'box@example.test',
         'Re: Thread A', 'Second message', '2026-12-30T11:00:00.000Z', 1, 'Second', '', 100, 1, NULL, 'thr-a'),
        ('m3', 'inbox', 'box@example.test', 'alice@example.test', 'box@example.test',
         'Re: Thread A (trashed)', 'Trashed reply', '2026-12-30T12:00:00.000Z', 0, 'Trashed', '', 100, 1, 'trash', 'thr-a'),
        ('m4', 'inbox', 'box@example.test', 'carol@example.test', 'box@example.test',
         'Standalone', 'Single message', '2026-12-30T10:30:00.000Z', 1, 'Single', '', 100, 1, NULL, 'thr-b');
    `);

    const { app } = createNodeApp();
    const ctx = {
      waitUntil(promise) {
        promise.catch(() => {});
      },
      passThroughOnException() {},
      props: {},
    };

    const jmapCall = async (methodCalls) => {
      const res = await app.fetch(
        new Request("http://localhost/jmap/api", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost",
            Cookie: `lithemail_session=${rawSession}`,
          },
          body: JSON.stringify({
            using: ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"],
            methodCalls,
          }),
        }),
        env,
        ctx,
      );
      assert.equal(res.status, 200);
      return res.json();
    };

    // 1. Collapsed query returns only newest message per thread (m2 for thr-a, m4 for thr-b)
    const collapsed = await jmapCall([
      [
        "Email/query",
        {
          accountId: "1",
          filter: { inMailbox: "inbox" },
          sort: [{ property: "receivedAt", isAscending: false }],
          collapseThreads: true,
          calculateTotal: true,
        },
        "q1",
      ],
      [
        "Email/get",
        {
          accountId: "1",
          "#ids": { resultOf: "q1", name: "Email/query", path: "/ids" },
          properties: ["id", "threadId", "xThreadCount", "subject"],
        },
        "g1",
      ],
    ]);
    assert.deepEqual(collapsed.methodResponses[0][1].ids, ["m2", "m4"]);
    assert.equal(collapsed.methodResponses[0][1].total, 2);

    const list = collapsed.methodResponses[1][1].list;
    const m2 = list.find((item) => item.id === "m2");
    const m4 = list.find((item) => item.id === "m4");
    assert.equal(m2?.threadId, "thr-a");
    // Trashed m3 is excluded from xThreadCount, so thr-a has 2 active messages (m1, m2)
    assert.equal(m2?.xThreadCount, 2);
    assert.equal(m4?.xThreadCount, 1);

    // 2. Uncollapsed query returns all 3 inbox messages
    const uncollapsed = await jmapCall([
      [
        "Email/query",
        {
          accountId: "1",
          filter: { inMailbox: "inbox" },
          sort: [{ property: "receivedAt", isAscending: false }],
          collapseThreads: false,
          calculateTotal: true,
        },
        "q2",
      ],
    ]);
    assert.deepEqual(uncollapsed.methodResponses[0][1].ids, ["m2", "m4", "m1"]);
    assert.equal(uncollapsed.methodResponses[0][1].total, 3);

    // 3. Thread/get returns ordered emailIds for thr-a (excluding trashed m3 if filtered, or ordered chronologically)
    const threadRes = await jmapCall([["Thread/get", { accountId: "1", ids: ["thr-a"] }, "t1"]]);
    const threadObj = threadRes.methodResponses[0][1].list[0];
    assert.equal(threadObj.id, "thr-a");
    assert.ok(threadObj.emailIds.includes("m1"));
    assert.ok(threadObj.emailIds.includes("m2"));
  } finally {
    sqlite.close();
    await rm(dir, { recursive: true, force: true });
  }
});
