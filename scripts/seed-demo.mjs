import { createHmac } from "node:crypto";

const origin = process.env.ORIGIN ?? "http://127.0.0.1:8787";
const email = process.env.ADMIN_EMAIL ?? "admin@example.com";
const mailDomain = process.env.MAIL_DOMAIN ?? "example.com";
const initialPassword = process.env.INITIAL_PASSWORD ?? "admin-demo-2026";
const nextPassword = process.env.NEXT_PASSWORD ?? "demo-password-2026";
const setupToken = process.env.SETUP_TOKEN ?? "demo-setup-token-2026";
const totpSecret = process.env.TOTP_SECRET ?? "";

const jar = new Map();
async function request(path, { method = "GET", body } = {}) {
  const response = await fetch(origin + path, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: {
      Origin: origin,
      Cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
  });
  for (const header of response.headers.getSetCookie()) {
    const [name, value] = header.split(";", 1)[0].split("=");
    if (value) jar.set(name, value);
    else jar.delete(name);
  }
  const text = await response.text();
  if (!response.ok) throw new Error(`${path} ${response.status}: ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function jmap(methodCalls) {
  return request("/jmap/api", {
    method: "POST",
    body: {
      using: [
        "urn:ietf:params:jmap:core",
        "urn:ietf:params:jmap:mail",
        "urn:ietf:params:jmap:submission",
      ],
      methodCalls,
    },
  });
}

function otp(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.toUpperCase()]
    .map((letter) => alphabet.indexOf(letter).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((group) => Number.parseInt(group, 2)));
  const time = Buffer.alloc(8);
  time.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = createHmac("sha1", key).update(time).digest();
  return String((mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1e6).padStart(6, "0");
}

async function signIn() {
  if (totpSecret) {
    const step = await request("/api/auth/login", {
      method: "POST",
      body: { email, password: nextPassword },
    });
    if (step.step !== "verify") throw new Error("Account is not enrolled.");
    await request("/api/auth/verify", {
      method: "POST",
      body: { code: otp(totpSecret) },
    });
    return null;
  }
  const step = await request("/api/auth/login", {
    method: "POST",
    body: { email, password: initialPassword, setupToken },
  });
  if (step.step !== "setup") {
    throw new Error("Account already enrolled. Pass TOTP_SECRET and NEXT_PASSWORD.");
  }
  await request("/api/auth/verify", {
    method: "POST",
    body: { code: otp(step.secret), newPassword: nextPassword },
  });
  return step.secret;
}

const aliases = ["foo", "bar", "baz", "hello"];

const messages = [
  {
    alias: "foo",
    from: "Foo Labs <hello@foolabs.dev>",
    subject: "Welcome to Foo Labs",
    text: "Hi there,\n\nWelcome aboard. Your workspace foo-team is ready.",
    html: "<h2>Welcome to Foo Labs</h2><p>Your workspace <strong>foo-team</strong> is ready.</p>",
    unread: true,
  },
  {
    alias: "foo",
    from: "Barista Weekly <news@barista.example>",
    subject: "Your weekly coffee digest",
    text: "This week: three single-origin beans worth trying and a new brew ratio calculator.",
    listUnsubscribe: "<https://barista.example/unsubscribe?id=demo>",
    unread: true,
  },
  {
    alias: "foo",
    from: "GitHub <notifications@github.com>",
    subject: "Your GitHub verification code: 482910",
    text: "Use verification code 482910 to complete your sign-in.",
    unread: true,
  },
  {
    alias: "foo",
    from: "Stripe <receipts@stripe.com>",
    subject: "Your invoice for August is ready",
    text: "Invoice #FOO-2048 has been paid. Total: $24.00",
    unread: false,
    moveTo: "archive",
  },
  {
    alias: "baz",
    from: "Baz Nguyen <baz@example.org>",
    cc: "team@example.com",
    subject: "Lunch on Thursday?",
    text: "Hey, are you free for lunch on Thursday around 12:30?",
    unread: true,
  },
  {
    alias: "baz",
    from: "MoeMail <migration@moemail.app>",
    subject: "Migration complete: 88 messages",
    text: "Your mailbox migration finished. 88 messages and 9 aliases were processed.",
    unread: false,
    moveTo: "trash",
  },
  {
    alias: "hello",
    from: "Foo Analytics <reports@foolabs.dev>",
    subject: "Monthly usage report",
    text: "Your monthly usage report is attached as CSV.",
    unread: false,
    attachments: [
      {
        name: "usage-august.csv",
        type: "text/csv",
        content: "date,messages,storage_mb\n2026-08-01,42,18.4\n2026-08-31,71,22.6\n",
      },
    ],
  },
];

async function seedInboundMessages() {
  for (const [index, message] of messages.entries()) {
    const boundary = `demo-${index}-${Math.random().toString(36).slice(2)}`;
    const altBoundary = `alt-${index}-${Math.random().toString(36).slice(2)}`;
    const parts = [
      `From: ${message.from}`,
      `To: ${message.alias}@${mailDomain}`,
      ...(message.cc ? [`Cc: ${message.cc}`] : []),
      `Subject: ${message.subject}`,
      `Message-ID: <demo-${index}-${Math.random().toString(36).slice(2)}@lithemail.test>`,
      ...(message.listUnsubscribe ? [`List-Unsubscribe: ${message.listUnsubscribe}`] : []),
      "MIME-Version: 1.0",
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      "",
      `--${altBoundary}`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      message.text,
      ...(message.html
        ? [`--${altBoundary}`, "Content-Type: text/html; charset=utf-8", "", message.html]
        : []),
      `--${altBoundary}--`,
    ];
    for (const attachment of message.attachments ?? []) {
      parts.push(
        `--${boundary}`,
        `Content-Type: ${attachment.type}; name="${attachment.name}"`,
        `Content-Disposition: attachment; filename="${attachment.name}"`,
        "Content-Transfer-Encoding: base64",
        "",
        Buffer.from(attachment.content).toString("base64"),
      );
    }
    parts.push(`--${boundary}--`, "");

    const response = await fetch(
      `${origin}/cdn-cgi/local/email?from=${encodeURIComponent(message.from)}&to=${encodeURIComponent(`${message.alias}@${mailDomain}`)}`,
      { method: "POST", body: parts.join("\r\n") },
    );
    if (!response.ok) throw new Error(`Inbound ${index} failed: ${response.status}`);
  }
}

(async () => {
  const secret = await signIn();
  for (const local of aliases) {
    await request("/api/addresses", { method: "POST", body: { local } }).catch((error) => {
      if (!String(error.message).includes("409")) throw error;
    });
  }
  await request("/api/addresses/default", {
    method: "PUT",
    body: { address: `foo@${mailDomain}` },
  });

  await seedInboundMessages();

  const session = await request("/jmap/session");
  const accountId = session.primaryAccounts["urn:ietf:params:jmap:mail"];
  const inbox = await jmap([
    ["Email/query", { accountId, filter: { inMailbox: "inbox" }, limit: 50 }, "q"],
    [
      "Email/get",
      {
        accountId,
        "#ids": { resultOf: "q", name: "Email/query", path: "/ids" },
        properties: ["id", "subject"],
      },
      "g",
    ],
  ]);
  const list = inbox.methodResponses.find(([, , cid]) => cid === "g")[1].list;
  const bySubject = new Map(list.map((item) => [item.subject, item.id]));
  const updates = {};
  for (const msg of messages) {
    const id = bySubject.get(msg.subject);
    if (!id) continue;
    const patch = {};
    if (!msg.unread) patch["keywords/$seen"] = true;
    if (msg.moveTo) patch.mailboxIds = { [msg.moveTo]: true };
    if (Object.keys(patch).length > 0) updates[id] = patch;
  }

  await jmap([
    [
      "Email/set",
      {
        accountId,
        update: updates,
        create: {
          draft1: {
            from: [{ email: `foo@${mailDomain}` }],
            to: [{ email: "partner@example.org" }],
            cc: [{ email: `hello@${mailDomain}` }],
            subject: "Q4 project proposal (Draft)",
            mailboxIds: { drafts: true },
            keywords: { $seen: true, $draft: true },
            textBody: [{ partId: "1", type: "text/plain" }],
            bodyValues: {
              1: { value: "Hi team,\n\nHere is the initial outline for Q4..." },
            },
          },
        },
      },
      "s",
    ],
  ]);

  console.log(`Demo data ready. Aliases: ${aliases.map((a) => `${a}@${mailDomain}`).join(", ")}`);
  if (secret) console.log(`TOTP secret: ${secret}`);
})();
