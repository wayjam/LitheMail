import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac, pbkdf2Sync, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const temp = await mkdtemp(join(tmpdir(), "lithemail-verify-"));
const wrangler = "node_modules/wrangler/bin/wrangler.js";
let origin;
const email = "admin@example.com";
const password = "synthetic-initial-password";
const nextPassword = "synthetic-rotated-password";
const setupToken = randomBytes(24).toString("hex");
const recipient = "verify@example.com";
const sender = "fixture@example.org";
const bytes = Buffer.from([0, 1, 2, 255, 13, 10, 31]);
const providerRequests = [];
const notificationRequests = [];
let runtime;
let webhookStatus = 204;
let interruptResend = true;
let cookies = new Map();

function otp(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.toUpperCase().replace(/=+$/, "")]
    .map((letter) => {
      const digit = alphabet.indexOf(letter);
      assert.ok(digit >= 0, "Valid Base32 character");
      return digit.toString(2).padStart(5, "0");
    })
    .join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((group) => Number.parseInt(group, 2)));
  const time = Buffer.alloc(8);
  time.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(time).digest();
  return String((mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function request(path, { method = "GET", body, headers = {}, jar = cookies } = {}) {
  if (
    body &&
    !(body instanceof FormData) &&
    !(body instanceof Blob) &&
    !(body instanceof Uint8Array)
  ) {
    body = JSON.stringify(body);
    headers = { ...headers, "Content-Type": "application/json" };
  }
  const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  const response = await fetch(origin + path, {
    method,
    body,
    headers: { Origin: origin, Cookie: cookie, ...headers },
  });
  for (const header of response.headers.getSetCookie()) {
    const [name, value] = header.split(";", 1)[0].split("=");
    if (value) jar.set(name, value);
    else jar.delete(name);
  }
  return response;
}

async function expect(response, status) {
  if (response.status !== status)
    assert.fail(`Expected ${status}, got ${response.status}: ${await response.text()}`);
  return response;
}

function post(path, body, options) {
  return request(path, { method: "POST", body, ...options });
}

async function ok(pending) {
  const result = await pending;
  if (!result.ok) assert.fail(`Expected success, got ${result.status}: ${await result.text()}`);
  return result;
}

async function jmap(methodCalls, options = {}) {
  const res = await ok(
    post(
      "/jmap/api",
      {
        using: [
          "urn:ietf:params:jmap:core",
          "urn:ietf:params:jmap:mail",
          "urn:ietf:params:jmap:submission",
        ],
        methodCalls,
      },
      options,
    ),
  );
  return res.json();
}

async function jmapList({
  folder = "inbox",
  address,
  query,
  unreadOnly,
  before,
  jar = cookies,
} = {}) {
  const filter = { inMailbox: folder };
  if (address) filter.alias = address;
  if (query) filter.text = query;
  if (unreadOnly) filter.notKeyword = "$seen";
  const payload = await jmap(
    [
      ["Mailbox/get", { accountId: "1", ids: ["inbox"] }, "mb"],
      [
        "Email/query",
        {
          accountId: "1",
          filter,
          sort: [{ property: "receivedAt", isAscending: false }],
          limit: 30,
          calculateTotal: true,
          ...(before ? { xBeforeCursor: before } : {}),
        },
        "q",
      ],
      [
        "Email/get",
        {
          accountId: "1",
          "#ids": { resultOf: "q", name: "Email/query", path: "/ids" },
          properties: [
            "id",
            "mailboxIds",
            "keywords",
            "from",
            "to",
            "subject",
            "preview",
            "receivedAt",
            "xOriginalFolder",
          ],
        },
        "g",
      ],
    ],
    { jar },
  );
  const mb = payload.methodResponses.find(([, , cid]) => cid === "mb")[1];
  const q = payload.methodResponses.find(([, , cid]) => cid === "q")[1];
  const g = payload.methodResponses.find(([, , cid]) => cid === "g")[1];
  return {
    messages: g.list,
    next: q.xNextCursor,
    counts: { total: q.total, unread: q.xUnreadCount },
    inboxUnread: mb.list[0]?.unreadEmails ?? 0,
    unreadByAlias: mb.list[0]?.xUnreadByAlias ?? {},
    emailState: g.state,
  };
}

async function jmapSend({
  from = recipient,
  to = sender,
  subject = "Local send proof",
  text = "Synthetic outbound body",
  idempotencyKey,
  jar = cookies,
} = {}) {
  const uploaded = await (
    await ok(
      post("/jmap/upload/1", bytes, {
        headers: { "Content-Type": "application/octet-stream" },
        jar,
      }),
    )
  ).json();
  return post(
    "/jmap/api",
    {
      using: [
        "urn:ietf:params:jmap:core",
        "urn:ietf:params:jmap:mail",
        "urn:ietf:params:jmap:submission",
      ],
      methodCalls: [
        [
          "Email/set",
          {
            accountId: "1",
            create: {
              draft: {
                from: [{ email: from }],
                to: [{ email: to }],
                subject,
                keywords: { $seen: true, $draft: true },
                textBody: [{ partId: "1", type: "text/plain" }],
                bodyValues: { 1: { value: text } },
                attachments: [
                  {
                    blobId: uploaded.blobId,
                    name: "proof.bin",
                    type: "application/octet-stream",
                    size: bytes.length,
                  },
                ],
              },
            },
          },
          "e",
        ],
        [
          "EmailSubmission/set",
          {
            accountId: "1",
            create: { send: { identityId: from, emailId: "#draft" } },
            onSuccessUpdateEmail: { "#send": { "keywords/$draft": null, "keywords/$seen": true } },
          },
          "s",
        ],
      ],
    },
    { jar, headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {} },
  );
}

async function outbound(request) {
  const url = new URL(request.url);
  if (url.hostname === "cloudflare-dns.com") {
    return Response.json(
      url.searchParams.get("type") === "A"
        ? { Status: 0, Answer: [{ type: 1, data: "93.184.216.34" }] }
        : { Status: 0 },
    );
  }
  const responses = {
    "api.telegram.org": { ok: true },
    "ntfy.example.com": { event: "message", topic: "fixture-mail", id: "fixture-id" },
    "bark.example.com": { code: 200 },
  };
  if (url.hostname === "api.resend.com") {
    providerRequests.push({
      key: request.headers.get("idempotency-key"),
      authorization: request.headers.get("authorization"),
      body: await request.json(),
    });
    if (interruptResend) {
      interruptResend = false;
      await delay(16_000, undefined, { ref: false });
    }
    return Response.json({ id: "fixture-resend-id" });
  }
  if (url.hostname === "hooks.example.com" || Object.hasOwn(responses, url.hostname)) {
    notificationRequests.push({ url, headers: request.headers, body: await request.text() });
    if (url.hostname === "hooks.example.com") return new Response(null, { status: webhookStatus });
    return Response.json(responses[url.hostname]);
  }
  assert.fail(`Unexpected outbound hostname ${url.hostname}`);
}

try {
  const bundle = spawnSync(process.execPath, [wrangler, "deploy", "--dry-run", "--outdir", temp], {
    encoding: "utf8",
  });
  assert.equal(bundle.status, 0, bundle.stdout + bundle.stderr);
  const salt = randomBytes(16);
  const digest = pbkdf2Sync(password, salt, 100_000, 32, "sha256");
  const workerConfig = JSON.parse(await readFile("wrangler.jsonc", "utf8"));
  runtime = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 0,
      unsafeTriggerHandlers: true,
      modules: true,
      rootPath: temp,
      scriptPath: join(temp, "index.js"),
      compatibilityDate: workerConfig.compatibility_date,
      compatibilityFlags: workerConfig.compatibility_flags,
      d1Databases: ["DB"],
      r2Buckets: ["MAIL"],
      bindings: {
        ...workerConfig.vars,
        ADMIN_PASSWORD_HASH: `pbkdf2-sha256:100000:${salt.toString("hex")}:${digest.toString("hex")}`,
        SETUP_TOKEN: setupToken,
        NOTIFICATION_SECRET: randomBytes(32).toString("hex"),
        RESEND_API_KEY: "synthetic-resend-key",
        PUBLIC_URL: "https://mailworker.example.org",
      },
      outboundService: async (request) => {
        try {
          return await outbound(request);
        } catch (error) {
          console.error("Provider fixture failure:", error);
          throw error;
        }
      },
    }),
  );
  origin = (await runtime.ready).origin;
  const db = await runtime.getD1Database("DB");
  const migrations = (await readdir("migrations")).filter((name) => name.endsWith(".sql")).sort();
  for (const name of migrations) {
    const sql = (await readFile(join("migrations", name), "utf8")).replace(/--.*$/gm, "");
    const statements = [];
    let buffer = "";
    let inTrigger = false;
    for (const part of sql.split(";")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      buffer += (buffer ? "; " : "") + trimmed;
      if (/\bBEGIN\b/i.test(trimmed)) inTrigger = true;
      if (inTrigger && /\bEND\b/i.test(trimmed)) inTrigger = false;
      if (!inTrigger) {
        statements.push(buffer);
        buffer = "";
      }
    }
    if (buffer) statements.push(buffer);
    await db.batch(statements.map((statement) => db.prepare(statement)));
  }
  await ok(fetch(`${origin}/api/auth/session`));
  console.log("PASS Wrangler dry-run bundle and D1 schema");

  await expect(await request("/jmap/session"), 401);
  await expect(
    await post(
      "/api/auth/login",
      { email, password },
      { headers: { Origin: "https://elsewhere.invalid" } },
    ),
    403,
  );
  assert.equal((await request("/api/auth/session").then((r) => r.json())).authenticated, false);
  const setup = await (await ok(post("/api/auth/login", { email, password, setupToken }))).json();
  assert.equal(setup.step, "setup");
  assert.match(setup.uri, /^otpauth:\/\/totp\//);
  const verify = await (
    await ok(post("/api/auth/verify", { code: otp(setup.secret), newPassword: nextPassword }))
  ).json();
  assert.ok(verify.recoveryCodes.length >= 6);
  assert.equal((await request("/api/auth/session").then((r) => r.json())).authenticated, true);
  console.log(
    "PASS password enrollment, independent TOTP, signed-in session and origin protection",
  );

  // JMAP discovery & App Token auth (Bearer + Basic without Origin)
  const wellKnown = await fetch(`${origin}/.well-known/jmap`, {
    headers: { Cookie: [...cookies].map(([n, v]) => `${n}=${v}`).join("; ") },
  });
  assert.equal(wellKnown.status, 200);
  const sessionObj = await wellKnown.json();
  assert.equal(sessionObj.primaryAccounts["urn:ietf:params:jmap:mail"], "1");
  assert.equal(sessionObj.apiUrl, `${origin}/jmap/api`);

  const createdToken = await (await ok(post("/api/auth/app-tokens", { name: "aerc-test" }))).json();
  assert.match(createdToken.token, /^mw_jmap_/);
  const bearerEcho = await fetch(`${origin}/jmap/api`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${createdToken.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      using: ["urn:ietf:params:jmap:core"],
      methodCalls: [["Core/echo", { hello: "jmap" }, "0"]],
    }),
  });
  assert.equal(bearerEcho.status, 200);
  assert.equal((await bearerEcho.json()).methodResponses[0][1].hello, "jmap");

  const basicEcho = await fetch(`${origin}/jmap/api`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${email}:${createdToken.token}`).toString("base64")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      using: ["urn:ietf:params:jmap:core"],
      methodCalls: [["Core/echo", { ok: true }, "0"]],
    }),
  });
  assert.equal(basicEcho.status, 200);
  await ok(request(`/api/auth/app-tokens/${createdToken.item.id}`, { method: "DELETE" }));
  const revokedEcho = await fetch(`${origin}/jmap/session`, {
    headers: { Authorization: `Bearer ${createdToken.token}` },
  });
  assert.equal(revokedEcho.status, 401);
  console.log("PASS JMAP session discovery, Bearer/Basic app token auth, and token revocation");

  await ok(post("/api/addresses", { local: "verify" }));
  await ok(request("/api/addresses/default", { method: "PUT", body: { address: recipient } }));
  const addresses = await (await ok(request("/api/addresses"))).json();
  assert.equal(addresses.addresses.length, 1);
  assert.equal(addresses.addresses[0].address, recipient);
  assert.equal(addresses.addresses[0].isDefault, true);
  assert.equal(addresses.addresses[0].enabled, true);
  assert.equal(addresses.addresses[0].kind, "permanent");
  assert.equal(addresses.catchAllEnabled, false);
  assert.equal(addresses.domain, "example.com");
  assert.deepEqual(addresses.domains, ["example.com", "other.example.com"]);

  const identityRes = await jmap([["Identity/get", { accountId: "1" }, "id0"]]);
  assert.equal(identityRes.methodResponses[0][1].list[0].email, recipient);

  // Multi-domain creation check
  const multiAlias = await (
    await ok(post("/api/addresses", { local: "secondary", domain: "other.example.com" }))
  ).json();
  assert.equal(multiAlias.address, "secondary@other.example.com");
  await expect(await post("/api/addresses", { local: "bad", domain: "notallowed.org" }), 400);

  const localEmail = new URL("/cdn-cgi/local/email", origin);
  localEmail.searchParams.set("from", sender);
  localEmail.searchParams.set("to", recipient);
  const eml = [
    `From: Fixture <${sender}>`,
    `To: ${recipient}`,
    "Subject: Local receipt proof",
    "Message-ID: <acceptance@example.org>",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="proof"',
    "",
    "--proof",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Synthetic inbound body",
    "--proof",
    "Content-Type: application/octet-stream",
    'Content-Disposition: attachment; filename="proof.bin"',
    "Content-Transfer-Encoding: base64",
    "",
    bytes.toString("base64"),
    "--proof--",
    "",
  ].join("\r\n");
  for (let i = 0; i < 2; i++) {
    await ok(
      fetch(localEmail, {
        method: "POST",
        headers: { "Content-Type": "message/rfc822" },
        body: eml,
      }),
    );
  }

  const inbox = await jmapList({ folder: "inbox" });
  assert.equal(inbox.messages.length, 1);
  assert.equal(inbox.inboxUnread, 1);
  assert.deepEqual(inbox.unreadByAlias, { [recipient]: 1 });
  const mailId = inbox.messages[0].id;
  const detailPayload = await jmap([
    [
      "Email/get",
      { accountId: "1", ids: [mailId], fetchTextBodyValues: true, fetchHTMLBodyValues: true },
      "d",
    ],
  ]);
  const mail = detailPayload.methodResponses[0][1].list[0];
  assert.equal(mail.mailboxIds.inbox, true);
  assert.match(mail.bodyValues["1"].value, /Synthetic inbound body/);
  assert.equal(mail.attachments[0].name, "proof.bin");
  assert.equal(mail.attachments[0].size, bytes.length);

  const attachmentPath = `/jmap/download/1/${encodeURIComponent(mail.attachments[0].blobId)}/file`;
  await expect(await request(attachmentPath, { jar: new Map() }), 401);
  const downloaded = await ok(request(attachmentPath));
  assert.match(downloaded.headers.get("content-disposition"), /^attachment; filename="proof\.bin"/);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);
  assert.equal(
    await (
      await ok(request(`/jmap/download/1/${encodeURIComponent(mail.blobId)}/message.eml`))
    ).text(),
    eml,
  );
  assert.equal(Boolean(mail.keywords.$seen), false);

  const prevEmailState = inbox.emailState;
  await jmap([
    ["Email/set", { accountId: "1", update: { [mailId]: { "keywords/$seen": true } } }, "u"],
  ]);
  const afterRead = await jmapList({ unreadOnly: true });
  assert.deepEqual(afterRead.messages, []);
  assert.equal(afterRead.inboxUnread, 0);
  assert.deepEqual(afterRead.unreadByAlias, {});

  const changesRes = await jmap([
    [
      "Email/changes",
      { accountId: "1", sinceState: String(Math.max(0, Number(prevEmailState) - 1)) },
      "c",
    ],
  ]);
  assert.ok(
    changesRes.methodResponses[0][1].updated.includes(mailId) ||
      changesRes.methodResponses[0][1].created.includes(mailId),
  );

  await jmap([
    ["Email/set", { accountId: "1", update: { [mailId]: { "keywords/$seen": null } } }, "u"],
  ]);
  const afterUnread = await jmapList({ unreadOnly: true });
  assert.equal(afterUnread.messages.length, 1);
  assert.equal(afterUnread.inboxUnread, 1);
  assert.deepEqual(afterUnread.unreadByAlias, { [recipient]: 1 });
  await jmap([
    ["Email/set", { accountId: "1", update: { [mailId]: { "keywords/$seen": true } } }, "u"],
  ]);
  console.log(
    "PASS JMAP inbox replay deduplication, D1 metadata, exact .eml and attachment bytes, unread state & changes",
  );

  const key = randomUUID();
  await expect(await jmapSend({ idempotencyKey: key }), 504);
  assert.equal(providerRequests.length, 1, "The provider accepted the payload before the timeout.");
  for (let i = 0; i < 2; i++) await ok(jmapSend({ idempotencyKey: key }));
  const sent = await jmapList({ folder: "sent" });
  assert.equal(sent.messages.length, 1);
  const sentDetail = (
    await jmap([["Email/get", { accountId: "1", ids: [sent.messages[0].id] }, "d"]])
  ).methodResponses[0][1].list[0];
  assert.equal(sentDetail.mailboxIds.sent, true);
  const sentAttachment = await ok(
    request(`/jmap/download/1/${encodeURIComponent(sentDetail.attachments[0].blobId)}/file`),
  );
  assert.deepEqual(Buffer.from(await sentAttachment.arrayBuffer()), bytes);
  assert.equal(providerRequests.length, 2);
  assert.deepEqual(providerRequests[0], providerRequests[1]);
  assert.equal(providerRequests[0].authorization, "Bearer synthetic-resend-key");
  assert.ok(providerRequests[0].key);
  const mintedMessageId = providerRequests[0].body.headers?.["Message-ID"];
  assert.match(mintedMessageId ?? "", /^<[^@<>]+@example\.com>$/);
  assert.deepEqual(sentDetail.messageId, [mintedMessageId.slice(1, -1)]);
  assert.equal(providerRequests[0].body.attachments[0].filename, "proof.bin");
  assert.equal(providerRequests[0].body.attachments[0].content, bytes.toString("base64"));

  // JMAP header filter (Message-ID with/without angle brackets) & strict unsupportedFilter
  const byHeaderBare = await jmap([
    [
      "Email/query",
      { accountId: "1", filter: { header: ["Message-ID", mintedMessageId.slice(1, -1)] } },
      "hb",
    ],
  ]);
  assert.deepEqual(byHeaderBare.methodResponses[0][1].ids, [sentDetail.id]);
  const byHeaderAngle = await jmap([
    ["Email/query", { accountId: "1", filter: { header: ["message-id", mintedMessageId] } }, "ha"],
  ]);
  assert.deepEqual(byHeaderAngle.methodResponses[0][1].ids, [sentDetail.id]);
  const badHeader = await jmap([
    ["Email/query", { accountId: "1", filter: { header: ["X-Unsupported-Header", "1"] } }, "bh"],
  ]);
  assert.equal(badHeader.methodResponses[0][0], "error");
  assert.equal(badHeader.methodResponses[0][1].type, "unsupportedFilter");

  // Verify inbound reply to outbound Message-ID threads into the same threadId
  const replyEml = [
    `From: Fixture <${sender}>`,
    `To: ${recipient}`,
    "Subject: Re: Local send proof",
    "Message-ID: <reply-to-outbound@example.org>",
    `In-Reply-To: ${mintedMessageId}`,
    `References: ${mintedMessageId}`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Threaded reply body",
  ].join("\r\n");
  await ok(
    fetch(localEmail, {
      method: "POST",
      headers: { "Content-Type": "message/rfc822" },
      body: replyEml,
    }),
  );
  const threadedReplyQuery = await jmap([
    [
      "Email/query",
      { accountId: "1", filter: { header: ["Message-ID", "<reply-to-outbound@example.org>"] } },
      "tr",
    ],
  ]);
  const replyId = threadedReplyQuery.methodResponses[0][1].ids[0];
  assert.ok(replyId);
  const replyDetail = (await jmap([["Email/get", { accountId: "1", ids: [replyId] }, "rd"]]))
    .methodResponses[0][1].list[0];
  assert.equal(replyDetail.threadId, sentDetail.threadId);
  await jmap([["Email/set", { accountId: "1", destroy: [replyId] }, "clean-reply"]]);
  console.log(
    "PASS JMAP Blob/upload, Resend Message-ID threading, header filter, & idempotent retry",
  );

  const initial = await (await ok(request("/api/notifications"))).json();
  assert.deepEqual(initial.channels.map(({ kind }) => kind).sort(), [
    "bark",
    "ntfy",
    "telegram",
    "webhook",
  ]);
  await ok(
    request("/api/notifications/ntfy", {
      method: "PUT",
      body: { enabled: false, url: "", topic: "fixture-mail" },
    }),
  );
  await ok(
    request("/api/notifications/bark", { method: "PUT", body: { enabled: false, url: "" } }),
  );
  const defaults = await (await ok(request("/api/notifications"))).json();
  assert.equal(defaults.channels.find(({ kind }) => kind === "ntfy").url, "https://ntfy.sh/");
  assert.equal(defaults.channels.find(({ kind }) => kind === "bark").url, "https://api.day.app/");
  const config = [
    ["webhook", { url: "https://hooks.example.com/mail", secret: "fixture-webhook-secret" }],
    ["telegram", { chatId: "-100000001", secret: "12345:fixture-token" }],
    [
      "ntfy",
      { url: "https://ntfy.example.com/", topic: "fixture-mail", secret: "fixture-ntfy-secret" },
    ],
    ["bark", { url: "https://bark.example.com/", secret: "fixture-bark-key" }],
  ];
  for (const [kind, settings] of config) {
    await ok(
      request(`/api/notifications/${kind}`, {
        method: "PUT",
        body: { enabled: false, ...settings },
      }),
    );
    await ok(post(`/api/notifications/${kind}/test`));
  }
  const configured = await (await ok(request("/api/notifications"))).text();
  for (const [, { secret }] of config) assert.ok(!configured.includes(secret));
  assert.ok(
    JSON.parse(configured).channels.every((channel) => channel.hasSecret && !channel.enabled),
  );
  console.log("PASS four independent notification configurations with redacted secrets");
  const syntheticWebhook = notificationRequests.find(
    ({ url }) => url.hostname === "hooks.example.com",
  );
  assert.equal(JSON.parse(syntheticWebhook.body).type, "notification.test");
  assert.equal(
    syntheticWebhook.headers.get("x-lithemail-signature"),
    `sha256=${createHmac("sha256", config[0][1].secret).update(syntheticWebhook.body).digest("hex")}`,
  );
  assert.equal(new Set(notificationRequests.map(({ url }) => url.hostname)).size, 4);
  for (const [kind] of config)
    await ok(request(`/api/notifications/${kind}`, { method: "PUT", body: { enabled: true } }));
  notificationRequests.length = 0;
  webhookStatus = 429;
  const noticeEml = eml.replace("<acceptance@example.org>", "<notification@example.org>");
  for (let i = 0; i < 2; i++) {
    await ok(
      fetch(localEmail, {
        method: "POST",
        headers: { "Content-Type": "message/rfc822" },
        body: noticeEml,
      }),
    );
    await ok(fetch(`${origin}/cdn-cgi/local/scheduled`));
  }
  assert.equal(notificationRequests.length, 4);
  const webhook = notificationRequests.find(({ url }) => url.hostname === "hooks.example.com");
  const event = JSON.parse(webhook.body);
  assert.equal(event.type, "mail.received");
  assert.equal(event.alias, recipient);
  assert.match(event.link, /^https:\/\/mailworker\.example\.org\/\?mail=/);
  assert.ok(notificationRequests.every(({ body }) => !body.includes("Synthetic inbound body")));
  assert.equal((await jmapList({ folder: "inbox" })).messages.length, 2);
  const failure = await (await ok(request("/api/notifications"))).json();
  assert.match(failure.channels.find(({ kind }) => kind === "webhook").lastStatus, /retry/i);
  webhookStatus = 204;
  await db
    .prepare("UPDATE notification_deliveries SET due_at = 0 WHERE state = ?")
    .bind("pending")
    .run();
  await ok(fetch(`${origin}/cdn-cgi/local/scheduled`));
  const retried = notificationRequests.filter(({ url }) => url.hostname === "hooks.example.com");
  assert.equal(retried.length, 2);
  assert.equal(retried[0].body, retried[1].body);
  assert.equal(notificationRequests.length, 5);
  const history = await (await ok(request("/api/notifications/deliveries?limit=10"))).json();
  assert.ok(Array.isArray(history.deliveries) && history.deliveries.length >= 4);
  assert.ok(history.deliveries.some((d) => d.kind === "webhook" && d.outcome === "sent"));
  console.log(
    "PASS four provider requests, signed Webhook, one retry after HTTP 429, failure isolation and replay deduplication",
  );
  const scope = `?${new URLSearchParams({ address: recipient })}`;
  await ok(
    request(`/api/notifications/webhook${scope}`, {
      method: "PUT",
      body: { mode: "override", enabled: true, url: "https://hooks.example.com/override" },
    }),
  );
  await ok(
    request(`/api/notifications/telegram${scope}`, { method: "PUT", body: { mode: "off" } }),
  );
  const scoped = await (await ok(request(`/api/notifications${scope}`))).json();
  assert.equal(scoped.channels.find(({ kind }) => kind === "webhook").mode, "override");
  assert.equal(scoped.channels.find(({ kind }) => kind === "telegram").enabled, false);
  assert.equal(scoped.channels.find(({ kind }) => kind === "bark").source, "account");
  notificationRequests.length = 0;
  await ok(
    fetch(localEmail, {
      method: "POST",
      body: eml.replace("<acceptance@example.org>", "<override@example.org>"),
    }),
  );
  await ok(fetch(`${origin}/cdn-cgi/local/scheduled`));
  for (let attempt = 0; attempt < 40 && notificationRequests.length < 3; attempt++) await delay(25);
  assert.deepEqual(notificationRequests.map(({ url }) => url.hostname).sort(), [
    "bark.example.com",
    "hooks.example.com",
    "ntfy.example.com",
  ]);
  assert.equal(
    notificationRequests.find(({ url }) => url.hostname === "hooks.example.com").url.pathname,
    "/override",
  );
  await ok(
    request(`/api/notifications/webhook${scope}`, { method: "PUT", body: { mode: "inherit" } }),
  );
  assert.equal(
    (await (await ok(request(`/api/notifications${scope}`))).json()).channels.find(
      ({ kind }) => kind === "webhook",
    ).source,
    "account",
  );
  console.log("PASS alias-specific notification override, mute, and restore inheritance");

  assert.equal((await jmapList({ folder: "inbox", query: "nonexistent" })).messages.length, 0);
  assert.ok(
    (await jmapList({ folder: "inbox", query: "receipt" })).messages.some(
      ({ id }) => id === mailId,
    ),
  );
  for (const [move, folder] of [
    ["archive", "archive"],
    ["trash", "trash"],
    ["restore", "inbox"],
  ]) {
    await jmap([
      [
        "Email/set",
        { accountId: "1", update: { [mailId]: { mailboxIds: { [move]: true } } } },
        "m",
      ],
    ]);
    assert.ok((await jmapList({ folder })).messages.some(({ id }) => id === mailId));
  }

  const invitedEmail = "friend@example.org";
  const invited = new Map();
  const { token } = await (await ok(post("/api/auth/invitations", { email: invitedEmail }))).json();
  const friendSetup = await (
    await ok(post("/api/auth/login", { email: invitedEmail, setupToken: token }, { jar: invited }))
  ).json();
  await ok(
    post(
      "/api/auth/verify",
      { code: otp(friendSetup.secret), newPassword: "friend-synthetic-password" },
      { jar: invited },
    ),
  );
  await expect(await request("/api/auth/accounts", { jar: invited }), 403);
  const invitedSession = await (await ok(request("/jmap/session", { jar: invited }))).json();
  const invitedAccountId = invitedSession.primaryAccounts["urn:ietf:params:jmap:mail"];
  assert.notEqual(invitedAccountId, "1");
  const foreignGet = await jmap(
    [["Email/get", { accountId: invitedAccountId, ids: [mailId] }, "d"]],
    { jar: invited },
  );
  assert.ok(foreignGet.methodResponses[0][1].notFound.includes(mailId));
  await expect(
    await request(`/jmap/download/1/${encodeURIComponent(mail.blobId)}/message.eml`, {
      jar: invited,
    }),
    403,
  );
  await expect(
    await request(
      `/jmap/download/${invitedAccountId}/${encodeURIComponent(mail.attachments[0].blobId)}/file`,
      { jar: invited },
    ),
    404,
  );
  await expect(await request(`/api/notifications${scope}`, { jar: invited }), 404);

  await ok(post("/api/addresses", { local: "friend" }, { jar: invited }));
  const { accounts } = await (await ok(request("/api/auth/accounts"))).json();
  const friend = accounts.find(({ email }) => email === invitedEmail);
  assert.ok(friend);
  await ok(request(`/api/auth/accounts/${friend.id}`, { method: "PUT", body: { disabled: true } }));
  await expect(await request("/jmap/session", { jar: invited }), 401);
  await ok(
    request("/api/addresses/state", {
      method: "PUT",
      body: { address: recipient, enabled: false },
    }),
  );
  const myAddresses = await (await ok(request("/api/addresses"))).json();
  assert.equal(myAddresses.addresses.find(({ address }) => address === recipient).enabled, false);
  console.log(
    "PASS invitation, account isolation, revocation, message moves, search and alias deactivation",
  );

  const secondary = "secondary@other.example.com";
  await db
    .prepare(`
    WITH RECURSIVE fixture(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM fixture WHERE n < 34)
    INSERT INTO mail_messages (id, folder, alias, sender, recipients, subject, preview, date, unread, text_body, html_body, moved_folder)
    SELECT 'filter-' || n, 'inbox', ?, 'sender@example.org', ?, 'Unread filter fixture', '',
           strftime('%Y-%m-%dT%H:%M:%fZ', '2026-11-01', '+' || n || ' minutes'), n <> 33, '', '',
           CASE WHEN n = 34 THEN 'archive' END
    FROM fixture
  `)
    .bind(secondary, secondary)
    .run();
  const first = await jmapList({
    folder: "inbox",
    unreadOnly: true,
    query: "Unread filter fixture",
    address: secondary,
  });
  assert.deepEqual(first.counts, { total: 32, unread: 32 });
  assert.equal(first.messages.length, 30);
  assert.equal(first.unreadByAlias[secondary], 32);
  assert.ok(first.inboxUnread > 32);
  const next = await jmapList({
    folder: "inbox",
    unreadOnly: true,
    query: "Unread filter fixture",
    address: secondary,
    before: first.next,
  });
  assert.deepEqual(
    next.messages.map(({ id }) => id),
    ["filter-2", "filter-1"],
  );
  assert.equal(next.next, null);
  assert.equal(next.inboxUnread, first.inboxUnread);
  await jmap([
    [
      "Email/set",
      { accountId: "1", update: { "filter-34": { mailboxIds: { restore: true } } } },
      "r",
    ],
  ]);
  const restored = await jmapList({ folder: "archive", unreadOnly: true });
  assert.equal(restored.unreadByAlias[secondary], 33);
  assert.equal(restored.inboxUnread, first.inboxUnread + 1);
  assert.ok(!restored.messages.some(({ id }) => id === "filter-34"));
  console.log("PASS unread search across pages, account and alias counts, and Inbox restore");

  // FTS5 body search check (query word only in body, not in subject/sender)
  const ftsHit = await jmapList({ folder: "inbox", query: "inbound" });
  assert.ok(ftsHit.messages.some(({ id }) => id === mailId));

  // Drafts + Cc/Bcc + EmailSubmission + Destroy
  const draftRes = await jmap([
    [
      "Email/set",
      {
        accountId: "1",
        create: {
          d1: {
            from: [{ email: secondary }],
            to: [{ email: sender }],
            cc: [{ email: "cc@example.org" }],
            bcc: [{ email: "bcc@example.org" }],
            subject: "Draft subject",
            mailboxIds: { drafts: true },
            keywords: { $seen: true, $draft: true },
            textBody: [{ partId: "1", type: "text/plain" }],
            bodyValues: { 1: { value: "Draft body text" } },
          },
        },
      },
      "ed",
    ],
  ]);
  const draftId = draftRes.methodResponses[0][1].created.d1.id;
  assert.equal((await jmapList({ folder: "drafts" })).messages.length, 1);
  await jmap([
    [
      "Email/set",
      { accountId: "1", update: { [draftId]: { subject: "Updated draft subject" } } },
      "u",
    ],
    ["Email/set", { accountId: "1", destroy: [draftId] }, "del"],
  ]);
  assert.equal((await jmapList({ folder: "drafts" })).messages.length, 0);

  // Inbound Rules (/api/rules)
  await ok(
    request("/api/addresses/state", { method: "PUT", body: { address: recipient, enabled: true } }),
  );
  const ruleRes = await (
    await ok(
      post("/api/rules", {
        name: "Archive promo",
        matchField: "subject",
        matchOperator: "contains",
        matchValue: "PromoAlert",
        action: "archive",
      }),
    )
  ).json();
  const markReadRule = await (
    await ok(
      post("/api/rules", {
        name: "Mute promo",
        matchField: "subject",
        matchOperator: "contains",
        matchValue: "PromoAlert",
        action: "mark_read",
      }),
    )
  ).json();
  notificationRequests.length = 0;
  await ok(
    fetch(localEmail, {
      method: "POST",
      headers: { "Content-Type": "message/rfc822" },
      body: eml
        .replace("Local receipt proof", "PromoAlert newsletter")
        .replace("<acceptance@example.org>", "<promo@example.org>"),
    }),
  );
  await ok(fetch(`${origin}/cdn-cgi/local/scheduled`));
  assert.equal(notificationRequests.length, 0);
  const archivedPromo = (await jmapList({ folder: "archive" })).messages.find(
    (m) => m.subject === "PromoAlert newsletter",
  );
  assert.ok(archivedPromo && !archivedPromo.keywords.$seen === false);
  await ok(request(`/api/rules/${ruleRes.rule.id}`, { method: "DELETE" }));
  await ok(request(`/api/rules/${markReadRule.rule.id}`, { method: "DELETE" }));

  // Pure-header bulk mail detection (is_bulk rule)
  const bulkRule = await (
    await ok(
      post("/api/rules", {
        name: "Archive bulk newsletters",
        matchField: "is_bulk",
        matchOperator: "equals",
        matchValue: "true",
        action: "archive",
      }),
    )
  ).json();
  const bulkEml = [
    `From: Digest <${sender}>`,
    `To: ${recipient}`,
    "Subject: Weekly Bulk Digest",
    "Message-ID: <bulk-digest@example.org>",
    "List-Unsubscribe: <https://example.org/unsubscribe>",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Newsletter content",
  ].join("\r\n");
  const receiptEml = [
    `From: Billing <${sender}>`,
    `To: ${recipient}`,
    "Subject: Payment Receipt 42",
    "Message-ID: <receipt-42@example.org>",
    "Feedback-ID: 123:receipt:ses",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Your receipt",
  ].join("\r\n");
  await ok(
    fetch(localEmail, {
      method: "POST",
      headers: { "Content-Type": "message/rfc822" },
      body: bulkEml,
    }),
  );
  await ok(
    fetch(localEmail, {
      method: "POST",
      headers: { "Content-Type": "message/rfc822" },
      body: receiptEml,
    }),
  );
  assert.ok(
    (await jmapList({ folder: "archive" })).messages.some(
      (m) => m.subject === "Weekly Bulk Digest",
    ),
  );
  assert.ok(
    (await jmapList({ folder: "inbox" })).messages.some((m) => m.subject === "Payment Receipt 42"),
  );
  await ok(request(`/api/rules/${bulkRule.rule.id}`, { method: "DELETE" }));
  console.log(
    "PASS pure-header is_bulk rule (archives bulk without misclassifying Feedback-ID receipts)",
  );

  // .eml import + CF status
  const importForm = new FormData();
  importForm.set("folder", "inbox");
  importForm.append(
    "files",
    new Blob(
      [
        eml
          .replace("<acceptance@example.org>", "<imported@example.org>")
          .replace("Local receipt proof", "Imported EML Proof"),
      ],
      { type: "message/rfc822" },
    ),
    "test.eml",
  );
  const importRes = await (await ok(post("/api/import/eml", importForm))).json();
  assert.equal(importRes.imported, 1);
  assert.ok(
    (await jmapList({ folder: "inbox", query: "Imported" })).messages.some(
      (m) => m.subject === "Imported EML Proof",
    ),
  );
  const cfStatus = await (await ok(request("/api/addresses/cf-status"))).json();
  assert.equal(cfStatus.configured, false);

  // MCP Streamable HTTP endpoint (/mcp)
  const mcpTokenRes = await (await ok(post("/api/auth/app-tokens", { name: "mcp-test" }))).json();
  const mcpInit = await fetch(`${origin}/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${mcpTokenRes.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
  });
  assert.equal(mcpInit.status, 200);
  assert.equal((await mcpInit.json()).result.serverInfo.name, "LitheMail");
  const mcpSearch = await fetch(`${origin}/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${mcpTokenRes.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "search_emails", arguments: { query: "Imported" } },
    }),
  });
  assert.equal(mcpSearch.status, 200);
  assert.match((await mcpSearch.json()).result.content[0].text, /Imported EML Proof/);

  // Temp alias + Catch-all + MCP alias lifecycle
  const mcpCreateTemp = await fetch(`${origin}/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${mcpTokenRes.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "create_temp_alias", arguments: { note: "MCP QA", ttl_minutes: 60 } },
    }),
  });
  assert.equal(mcpCreateTemp.status, 200);
  const tempAlias = JSON.parse((await mcpCreateTemp.json()).result.content[0].text);
  assert.equal(tempAlias.kind, "temp");
  assert.equal(tempAlias.note, "MCP QA");
  assert.ok(tempAlias.expiresAt > Math.floor(Date.now() / 1000));

  await ok(request("/api/addresses/catch-all", { method: "PUT", body: { enabled: true } }));
  const autoUrl = new URL("/cdn-cgi/local/email", origin);
  autoUrl.searchParams.set("from", sender);
  autoUrl.searchParams.set("to", "qa-auto@example.com");
  await ok(
    fetch(autoUrl, {
      method: "POST",
      headers: { "Content-Type": "message/rfc822" },
      body: eml
        .replace(recipient, "qa-auto@example.com")
        .replace("<acceptance@example.org>", "<auto-cap@example.org>")
        .replace("Local receipt proof", "Your OTP is 739104"),
    }),
  );
  const mcpAliases = await fetch(`${origin}/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${mcpTokenRes.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "list_aliases", arguments: {} },
    }),
  });
  const aliasList = JSON.parse((await mcpAliases.json()).result.content[0].text);
  assert.ok(aliasList.some((a) => a.address === "qa-auto@example.com" && a.kind === "auto"));

  const mcpByAlias = await fetch(`${origin}/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${mcpTokenRes.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "search_emails", arguments: { alias: "qa-auto@example.com" } },
    }),
  });
  assert.match((await mcpByAlias.json()).result.content[0].text, /739104/);

  const mcpBurn = await fetch(`${origin}/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${mcpTokenRes.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "disable_alias", arguments: { address: tempAlias.address } },
    }),
  });
  assert.equal(JSON.parse((await mcpBurn.json()).result.content[0].text).enabled, false);

  // Auto-purge after expiry policy
  await ok(
    request("/api/addresses/temp-policy", {
      method: "PUT",
      body: { tempAutoPurge: true, tempPurgeGraceSeconds: 0 },
    }),
  );
  const purgeTemp = await (
    await ok(post("/api/addresses", { kind: "temp", note: "PurgeTest", ttlMinutes: 10 }))
  ).json();
  assert.equal(purgeTemp.autoPurge, true);
  const purgeUrl = new URL("/cdn-cgi/local/email", origin);
  purgeUrl.searchParams.set("from", sender);
  purgeUrl.searchParams.set("to", purgeTemp.address);
  await ok(
    fetch(purgeUrl, {
      method: "POST",
      headers: { "Content-Type": "message/rfc822" },
      body: eml
        .replace(recipient, purgeTemp.address)
        .replace("<acceptance@example.org>", "<purge-msg@example.org>"),
    }),
  );
  assert.equal(
    (await jmapList({ folder: "inbox", address: purgeTemp.address })).messages.length,
    1,
  );
  await db
    .prepare("UPDATE mail_addresses SET expires_at = unixepoch() - 10 WHERE address = ?")
    .bind(purgeTemp.address)
    .run();
  await ok(fetch(`${origin}/cdn-cgi/local/scheduled`));
  assert.equal(
    (await jmapList({ folder: "inbox", address: purgeTemp.address })).messages.length,
    0,
  );
  const afterPurgeAliases = await (await ok(request("/api/addresses"))).json();
  const purgedRow = afterPurgeAliases.addresses.find((a) => a.address === purgeTemp.address);
  assert.equal(purgedRow.enabled, false);
  assert.ok(purgedRow.purgedAt > 0);

  await ok(request(`/api/auth/app-tokens/${mcpTokenRes.item.id}`, { method: "DELETE" }));
  console.log(
    "PASS FTS5 body search, Drafts/Cc/Bcc/Destroy, Inbound Rules, .eml import, CF status, and MCP endpoint",
  );

  await ok(post("/api/auth/logout"));
  const pairs = [new Map(), new Map()];
  for (const jar of pairs) {
    const step = await (
      await ok(post("/api/auth/login", { email, password: nextPassword }, { jar }))
    ).json();
    assert.equal(step.step, "verify");
  }
  const statuses = (
    await Promise.all(
      pairs.map((jar) => post("/api/auth/verify", { code: verify.recoveryCodes[0] }, { jar })),
    )
  ).map((res) => res.status);
  assert.equal(statuses.filter((status) => status < 300).length, 1);
  assert.equal(statuses.filter((status) => status >= 400 && status < 500).length, 1);
  cookies = new Map();
  assert.equal((await request("/api/auth/session").then((r) => r.json())).authenticated, false);
  console.log("PASS one-time recovery code under concurrent requests");
} finally {
  await runtime?.dispose();
  await rm(temp, { recursive: true, force: true });
}
