import { and, asc, count, desc, eq, gt, lte } from "drizzle-orm";
import { Hono } from "hono";
import { primaryDb } from "./d1-session";
import { authAccount, authAppTokens, authRecoveryCodes, authTokens, getDb } from "./db";
import type { Env } from "./env";
import { HttpError, json, readValidatedJson } from "./http";
import {
  createAppTokenSchema,
  createInvitationSchema,
  loginSchema,
  updateAccountSchema,
  verifySchema,
} from "./schemas";
import { resolveSiteName } from "./site";
import type { AppEnv } from "./types";

const PBKDF2_ITERATIONS = 100_000;
const CHALLENGE_SECONDS = 5 * 60;
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const INVITATION_SECONDS = 24 * 60 * 60;
const ATTEMPT_WINDOW_SECONDS = 15 * 60;
const ATTEMPT_LIMIT = 10;
const TOTP_PERIOD_SECONDS = 30;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const encoder = new TextEncoder();

export type TokenKind = "challenge" | "session" | "webauthn";
type RateLimitFactor = "password" | "otp";
type AccountCredentials = { id: number; password_hash: string; disabled: 0 | 1 };
type Challenge =
  | { setup_secret: string; account_id: 1; invitation_hash: null; invite_email: null }
  | { setup_secret: string; account_id: null; invitation_hash: string; invite_email: string }
  | { setup_secret: null; account_id: number; totp_secret: string; last_totp_step: number };
type Invitation = { hash: string; email: string };
type Verification =
  | {
      kind: "setup";
      secret: string;
      step: number;
      passwordHash: string;
      recoveryHashes: string[];
      invitation: Invitation | null;
    }
  | { kind: "totp"; step: number }
  | { kind: "recovery"; hash: string };

export function hex(bytes: Uint8Array): string {
  let result = "";
  for (const byte of bytes) result += byte.toString(16).padStart(2, "0");
  return result;
}

function fromHex(value: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function base32(bytes: Uint8Array): string {
  let result = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += BASE32_ALPHABET[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) result += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  return result;
}

export function randomBytes(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return bytes;
}

function digest(value: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", encoder.encode(value));
}

export async function hashToken(value: string): Promise<string> {
  return hex(new Uint8Array(await digest(value)));
}

async function derivePassword(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  return crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
}

export function timingSafeBytesEqual(
  a: ArrayBuffer | ArrayBufferView,
  b: ArrayBuffer | ArrayBufferView,
): boolean {
  const x =
    a instanceof ArrayBuffer
      ? new Uint8Array(a)
      : new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const y =
    b instanceof ArrayBuffer
      ? new Uint8Array(b)
      : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  if (x.byteLength !== y.byteLength) return false;
  if (typeof crypto.subtle.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(x, y);
  }
  let diff = 0;
  for (let i = 0; i < x.byteLength; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const fields = /^pbkdf2-sha256:([0-9]+):((?:[a-f0-9]{2})+):([a-f0-9]{64})$/i.exec(storedHash);
  if (!fields || Number(fields[1]) !== PBKDF2_ITERATIONS) {
    throw new HttpError(503, "The mailbox password hash is invalid.");
  }
  const actual = await derivePassword(password, fromHex(fields[2]));
  return timingSafeBytesEqual(actual, fromHex(fields[3]));
}

async function createPasswordHash(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derivePassword(password, salt);
  return `pbkdf2-sha256:${PBKDF2_ITERATIONS}:${hex(salt)}:${hex(new Uint8Array(hash))}`;
}

async function matchTotp(code: string, secret: string, lastStep: number): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null;
  const key = await crypto.subtle.importKey(
    "raw",
    fromHex(secret),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const currentStep = Math.floor(Date.now() / (1000 * TOTP_PERIOD_SECONDS));
  const supplied = encoder.encode(code);
  const counter = new DataView(new ArrayBuffer(8));
  for (const step of [currentStep, currentStep - 1, currentStep + 1]) {
    if (step <= lastStep) continue;
    counter.setBigUint64(0, BigInt(step));
    const signature = new DataView(await crypto.subtle.sign("HMAC", key, counter.buffer));
    const offset = signature.getUint8(signature.byteLength - 1) & 15;
    const digits = (signature.getUint32(offset) & 0x7fff_ffff) % 1_000_000;
    const expected = encoder.encode(digits.toString().padStart(6, "0"));
    if (timingSafeBytesEqual(supplied, expected)) return step;
  }
  return null;
}

export function useSecureCookies(url: URL): boolean {
  return url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
}

function cookieName(kind: TokenKind, secure: boolean): string {
  return `${secure ? "__Host-" : ""}lithemail_${kind}`;
}

export function readCookie(request: Request, kind: TokenKind, secure: boolean): string | null {
  const name = `${cookieName(kind, secure)}=`;
  for (const field of request.headers.get("Cookie")?.split(";") ?? []) {
    const cookie = field.trimStart();
    if (cookie.startsWith(name)) {
      const token = cookie.slice(name.length);
      return /^[a-f0-9]{64}$/.test(token) ? token : null;
    }
  }
  return null;
}

export function setCookie(
  response: Response,
  kind: TokenKind,
  secure: boolean,
  value: string,
  maxAge: number,
): void {
  response.headers.append(
    "Set-Cookie",
    `${cookieName(kind, secure)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`,
  );
}

export async function createSessionForAccount(
  env: Env,
  accountId: number,
  secure: boolean,
): Promise<Response> {
  const db = getDb(env.DB);
  const session = hex(randomBytes(32));
  const now = Math.floor(Date.now() / 1000);
  await db.delete(authTokens).where(lte(authTokens.expiresAt, now));
  await db.insert(authTokens).values({
    tokenHash: await hashToken(session),
    kind: "session",
    expiresAt: now + SESSION_SECONDS,
    setupSecret: null,
    accountId,
    invitationHash: null,
  });
  const response = json({ ok: true });
  setCookie(response, "challenge", secure, "", 0);
  setCookie(response, "session", secure, session, SESSION_SECONDS);
  return response;
}

async function takeAttempt(
  db: D1Database,
  subject: string,
  factor: RateLimitFactor,
): Promise<void> {
  const [result] = await db.batch([
    db
      .prepare(`
      INSERT INTO auth_rate_limits (subject, factor, expires_at, attempts) VALUES (?, ?, unixepoch() + ?, 1)
      ON CONFLICT (subject, factor) DO UPDATE SET
        attempts = CASE WHEN expires_at <= unixepoch() THEN 1 ELSE attempts + 1 END,
        expires_at = CASE WHEN expires_at <= unixepoch() THEN excluded.expires_at ELSE expires_at END
      WHERE expires_at <= unixepoch() OR attempts < ?
    `)
      .bind(subject, factor, ATTEMPT_WINDOW_SECONDS, ATTEMPT_LIMIT),
    db.prepare("DELETE FROM auth_rate_limits WHERE expires_at <= unixepoch()"),
  ]);
  if (!result.meta.changes) {
    const label = factor === "otp" ? "verification" : "password";
    throw new HttpError(429, `Too many ${label} attempts. Try again in up to 15 minutes.`);
  }
}

async function login(request: Request, env: Env, secure: boolean): Promise<Response> {
  const { email, password, setupToken } = await readValidatedJson(
    request,
    loginSchema,
    "Enter your email and password.",
  );
  const adminEmail = env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!adminEmail) throw new HttpError(503, "The mailbox admin email is not configured.");
  const isAdmin = email === adminEmail;
  const db = env.DB;
  let account: AccountCredentials | null = null;
  let invitationHash: string | null = null;
  const subject = isAdmin ? "account:1" : `email:${email}`;

  if (!isAdmin && setupToken) {
    await takeAttempt(db, subject, "password");
    invitationHash = await hashToken(setupToken);
  } else {
    if (typeof password !== "string" || !password)
      throw new HttpError(400, "Enter your email and password.");
    await takeAttempt(db, subject, "password");
    account = await db
      .prepare("SELECT id, password_hash, disabled FROM auth_account WHERE id = ? OR email = ?")
      .bind(isAdmin ? 1 : null, isAdmin ? null : email)
      .first<AccountCredentials>();
    if (account?.disabled || (!isAdmin && !account))
      throw new HttpError(401, "Incorrect email or password.");
    const passwordHash = account?.password_hash ?? env.ADMIN_PASSWORD_HASH;
    if (!passwordHash || (!account && !env.SETUP_TOKEN))
      throw new HttpError(503, "Mailbox enrollment is not configured.");
    if (!(await verifyPassword(password, passwordHash)))
      throw new HttpError(401, "Incorrect email or password.");
    if (!account) {
      const [provided, configured] = await Promise.all([
        digest(setupToken ?? ""),
        digest(env.SETUP_TOKEN ?? ""),
      ]);
      if (!timingSafeBytesEqual(provided, configured)) {
        throw new HttpError(401, "A valid setup token is required to enroll.");
      }
    }
  }

  const [eligible, ...bindings] = invitationHash
    ? [
        "EXISTS (SELECT 1 FROM auth_invitations WHERE token_hash = ? AND email = ? AND expires_at > unixepoch())",
        invitationHash,
        email,
      ]
    : account
      ? [
          "EXISTS (SELECT 1 FROM auth_account WHERE id = ? AND password_hash = ? AND disabled = 0)",
          account.id,
          account.password_hash,
        ]
      : ["NOT EXISTS (SELECT 1 FROM auth_account WHERE id = 1)"];
  const setupSecret = account ? null : randomBytes(20);
  const token = hex(randomBytes(32));
  const [created] = await db.batch([
    db
      .prepare(`
      INSERT INTO auth_tokens (token_hash, kind, expires_at, setup_secret, account_id, invitation_hash)
      SELECT ?, 'challenge', unixepoch() + ?, ?, ?, ? WHERE ${eligible}
    `)
      .bind(
        await hashToken(token),
        CHALLENGE_SECONDS,
        setupSecret && hex(setupSecret),
        invitationHash ? null : (account?.id ?? 1),
        invitationHash,
        ...bindings,
      ),
    db.prepare("DELETE FROM auth_tokens WHERE expires_at <= unixepoch()"),
  ]);
  if (!created.meta.changes) {
    if (invitationHash) throw new HttpError(401, "Incorrect or expired invitation.");
    throw new HttpError(409, "Mailbox enrollment changed. Sign in again.");
  }

  let response: Response;
  if (setupSecret) {
    const secret = base32(setupSecret);
    const siteName = resolveSiteName(env);
    const uri = `otpauth://totp/${encodeURIComponent(siteName)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(siteName)}&algorithm=SHA1&digits=6&period=${TOTP_PERIOD_SECONDS}`;
    response = json({ step: "setup", secret, uri });
  } else {
    response = json({ step: "verify" });
  }
  setCookie(response, "challenge", secure, token, CHALLENGE_SECONDS);
  return response;
}

async function commitVerification(
  db: D1Database,
  challengeHash: string,
  sessionHash: string,
  proof: Verification,
): Promise<boolean> {
  const promote = `
    UPDATE auth_tokens
    SET token_hash = ?, expires_at = unixepoch() + ?, kind = 'session', setup_secret = NULL,
        account_id = COALESCE(account_id, (SELECT COALESCE(MAX(id), 1) + 1 FROM auth_account)),
        invitation_hash = NULL
    WHERE token_hash = ? AND kind = 'challenge' AND expires_at > unixepoch()
  `;
  const promotion = [sessionHash, SESSION_SECONDS, challengeHash];
  // The session identifies the winning challenge inside the transaction.
  const promotedAccount =
    "SELECT account_id FROM auth_tokens WHERE token_hash = ? AND kind = 'session'";
  let statements: D1PreparedStatement[];
  switch (proof.kind) {
    case "setup": {
      const invitation = proof.invitation;
      const eligibility = invitation
        ? `invitation_hash = ? AND EXISTS (
        SELECT 1 FROM auth_invitations WHERE token_hash = auth_tokens.invitation_hash AND expires_at > unixepoch()
      )`
        : "account_id = 1 AND NOT EXISTS (SELECT 1 FROM auth_account WHERE id = 1)";
      statements = [
        db
          .prepare(`${promote} AND setup_secret = ? AND ${eligibility}`)
          .bind(...promotion, proof.secret, ...(invitation ? [invitation.hash] : [])),
        db
          .prepare(`
          INSERT INTO auth_account (id, email, password_hash, totp_secret, last_totp_step)
          SELECT account_id, ?, ?, ?, ? FROM (${promotedAccount})
        `)
          .bind(
            invitation?.email ?? null,
            proof.passwordHash,
            proof.secret,
            proof.step,
            sessionHash,
          ),
        db
          .prepare(`
          INSERT INTO auth_recovery_codes (account_id, code_hash)
          SELECT account_id, value FROM (${promotedAccount}), json_each(?)
        `)
          .bind(sessionHash, JSON.stringify(proof.recoveryHashes)),
      ];
      if (invitation) {
        statements.push(
          db
            .prepare(
              `DELETE FROM auth_invitations WHERE token_hash = ? AND EXISTS (${promotedAccount})`,
            )
            .bind(invitation.hash, sessionHash),
          db
            .prepare(
              `DELETE FROM auth_tokens WHERE invitation_hash = ? AND EXISTS (${promotedAccount})`,
            )
            .bind(invitation.hash, sessionHash),
        );
      } else {
        statements.push(
          db
            .prepare(`
          DELETE FROM auth_tokens WHERE account_id = 1 AND setup_secret IS NOT NULL AND EXISTS (${promotedAccount})
        `)
            .bind(sessionHash),
        );
      }
      break;
    }
    case "totp":
      statements = [
        db
          .prepare(`${promote} AND setup_secret IS NULL AND EXISTS (
          SELECT 1 FROM auth_account WHERE id = auth_tokens.account_id AND disabled = 0 AND last_totp_step < ?
        )`)
          .bind(...promotion, proof.step),
        db
          .prepare(`UPDATE auth_account SET last_totp_step = ? WHERE id = (${promotedAccount})`)
          .bind(proof.step, sessionHash),
      ];
      break;
    case "recovery":
      statements = [
        db
          .prepare(`${promote} AND setup_secret IS NULL AND EXISTS (
          SELECT 1 FROM auth_recovery_codes r JOIN auth_account a ON a.id = r.account_id
          WHERE r.account_id = auth_tokens.account_id AND r.code_hash = ? AND a.disabled = 0
        )`)
          .bind(...promotion, proof.hash),
        db
          .prepare(
            `DELETE FROM auth_recovery_codes WHERE account_id = (${promotedAccount}) AND code_hash = ?`,
          )
          .bind(sessionHash, proof.hash),
      ];
      break;
  }
  const [result] = await db.batch(statements);
  return result.meta.changes === 1;
}

async function verify(request: Request, env: Env, secure: boolean): Promise<Response> {
  const { code, newPassword } = await readValidatedJson(
    request,
    verifySchema,
    "Enter a verification code.",
  );
  const token = readCookie(request, "challenge", secure);
  if (!token) throw new HttpError(401, "Sign in again to request a verification code.");
  const challengeHash = await hashToken(token);
  const db = env.DB;
  const challenge = await db
    .prepare(`
    SELECT c.setup_secret, c.account_id, c.invitation_hash, i.email AS invite_email, a.totp_secret, a.last_totp_step
    FROM auth_tokens c
    LEFT JOIN auth_account a ON a.id = c.account_id
    LEFT JOIN auth_invitations i ON i.token_hash = c.invitation_hash
    WHERE c.token_hash = ? AND c.kind = 'challenge' AND c.expires_at > unixepoch()
      AND (
        (c.setup_secret IS NULL AND a.disabled = 0)
        OR (c.setup_secret IS NOT NULL AND c.account_id = 1 AND a.id IS NULL)
        OR i.expires_at > unixepoch()
      )
  `)
    .bind(challengeHash)
    .first<Challenge>();
  if (!challenge) throw new HttpError(401, "Sign in again to request a verification code.");
  const subject =
    challenge.account_id === null
      ? `email:${challenge.invite_email}`
      : `account:${challenge.account_id}`;
  await takeAttempt(db, subject, "otp");

  const submitted = code.trim();
  let proof: Verification;
  let recoveryCodes: string[] | undefined;
  if (challenge.setup_secret !== null) {
    const step = await matchTotp(submitted, challenge.setup_secret, -1);
    if (step === null) throw new HttpError(401, "Incorrect or expired verification code.");
    if (!newPassword || !/^.{12}/su.test(newPassword)) {
      throw new HttpError(400, "Choose a new password with at least 12 characters.");
    }
    if (challenge.invitation_hash === null) {
      if (!env.ADMIN_PASSWORD_HASH)
        throw new HttpError(503, "Mailbox enrollment is not configured.");
      if (await verifyPassword(newPassword, env.ADMIN_PASSWORD_HASH)) {
        throw new HttpError(400, "Choose a password different from your initial password.");
      }
    }
    const codes = Array.from({ length: 10 }, () => base32(randomBytes(10)));
    recoveryCodes = codes.map((value) => value.replace(/(.{4})(?=.)/g, "$1-"));
    proof = {
      kind: "setup",
      secret: challenge.setup_secret,
      step,
      passwordHash: await createPasswordHash(newPassword),
      recoveryHashes: await Promise.all(codes.map(hashToken)),
      invitation:
        challenge.invitation_hash === null
          ? null
          : { hash: challenge.invitation_hash, email: challenge.invite_email },
    };
  } else if (/^\d{6}$/.test(submitted)) {
    const step = await matchTotp(submitted, challenge.totp_secret, challenge.last_totp_step);
    if (step === null) throw new HttpError(401, "Incorrect or expired verification code.");
    proof = { kind: "totp", step };
  } else {
    const recoveryCode = submitted.replaceAll("-", "").toUpperCase();
    if (!/^[A-Z2-7]{16}$/.test(recoveryCode))
      throw new HttpError(401, "Incorrect or expired verification code.");
    proof = { kind: "recovery", hash: await hashToken(recoveryCode) };
  }

  const session = hex(randomBytes(32));
  if (!(await commitVerification(db, challengeHash, await hashToken(session), proof))) {
    throw new HttpError(401, "Incorrect or expired verification code.");
  }
  const response = json(recoveryCodes ? { recoveryCodes } : {});
  setCookie(response, "challenge", secure, "", 0);
  setCookie(response, "session", secure, session, SESSION_SECONDS);
  return response;
}

async function logout(request: Request, env: Env, secure: boolean): Promise<Response> {
  const challenge = readCookie(request, "challenge", secure);
  const session = readCookie(request, "session", secure);
  if (challenge || session) {
    const [challengeHash, sessionHash] = await Promise.all([
      challenge ? hashToken(challenge) : null,
      session ? hashToken(session) : null,
    ]);
    await env.DB.prepare(`
      DELETE FROM auth_tokens WHERE (kind = 'challenge' AND token_hash = ?) OR (kind = 'session' AND token_hash = ?)
    `)
      .bind(challengeHash, sessionHash)
      .run();
  }
  const response = json({ ok: true });
  setCookie(response, "challenge", secure, "", 0);
  setCookie(response, "session", secure, "", 0);
  return response;
}

export async function authenticate(
  request: Request,
  env: Env,
): Promise<{ id: number; isAdmin: boolean } | null> {
  const token = readCookie(request, "session", useSecureCookies(new URL(request.url)));
  if (!token) return null;
  const db = getDb(primaryDb(env));
  const now = Math.floor(Date.now() / 1000);
  const [account] = await db
    .select({ id: authAccount.id })
    .from(authTokens)
    .innerJoin(authAccount, eq(authAccount.id, authTokens.accountId))
    .where(
      and(
        eq(authTokens.tokenHash, await hashToken(token)),
        eq(authTokens.kind, "session"),
        gt(authTokens.expiresAt, now),
        eq(authAccount.disabled, 0),
      ),
    )
    .limit(1);
  return account ? { id: account.id, isAdmin: account.id === 1 } : null;
}

function extractAppToken(request: Request): string | null {
  const authHeader = request.headers.get("Authorization")?.trim();
  if (!authHeader) return null;
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    return token || null;
  }
  if (authHeader.toLowerCase().startsWith("basic ")) {
    try {
      const decoded = atob(authHeader.slice(6).trim());
      const colon = decoded.indexOf(":");
      if (colon >= 0) {
        const password = decoded.slice(colon + 1).trim();
        const username = decoded.slice(0, colon).trim();
        return password || username || null;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export async function authenticateJmap(
  request: Request,
  env: Env,
): Promise<{ id: number; isAdmin: boolean; via: "cookie" | "token" } | null> {
  const appToken = extractAppToken(request);
  if (appToken) {
    const db = getDb(primaryDb(env));
    const tokenHash = await hashToken(appToken);
    const [row] = await db
      .select({
        tokenId: authAppTokens.id,
        accountId: authAccount.id,
        lastUsedAt: authAppTokens.lastUsedAt,
      })
      .from(authAppTokens)
      .innerJoin(authAccount, eq(authAccount.id, authAppTokens.accountId))
      .where(and(eq(authAppTokens.tokenHash, tokenHash), eq(authAccount.disabled, 0)))
      .limit(1);
    if (!row) return null;
    const now = Math.floor(Date.now() / 1000);
    if (row.lastUsedAt === null || now - row.lastUsedAt >= 300) {
      await db
        .update(authAppTokens)
        .set({ lastUsedAt: now })
        .where(eq(authAppTokens.id, row.tokenId));
    }
    return { id: row.accountId, isAdmin: row.accountId === 1, via: "token" };
  }
  const cookieAuth = await authenticate(request, env);
  return cookieAuth ? { ...cookieAuth, via: "cookie" } : null;
}

async function requireAdmin(request: Request, env: Env): Promise<void> {
  const account = await authenticate(request, env);
  if (!account) throw new HttpError(401, "Sign in to continue.");
  if (!account.isAdmin) throw new HttpError(403, "Administrator access is required.");
}

async function listAccounts(request: Request, env: Env): Promise<Response> {
  await requireAdmin(request, env);
  const db = getDb(env.DB);
  const results = await db
    .select({ id: authAccount.id, email: authAccount.email, disabled: authAccount.disabled })
    .from(authAccount)
    .orderBy(asc(authAccount.id));
  const adminEmail = env.ADMIN_EMAIL?.trim().toLowerCase() ?? "";
  return json({
    accounts: results.map((account) => ({
      id: account.id,
      email: account.email ?? adminEmail,
      disabled: account.disabled === 1,
    })),
  });
}

async function createInvitation(request: Request, env: Env): Promise<Response> {
  await requireAdmin(request, env);
  const { email } = await readValidatedJson(
    request,
    createInvitationSchema,
    "Enter a valid email.",
  );
  if (email === env.ADMIN_EMAIL?.trim().toLowerCase())
    throw new HttpError(409, "This email already has an account.");

  const token = hex(randomBytes(32));
  const result = await env.DB.prepare(`
    INSERT INTO auth_invitations (email, token_hash, expires_at)
    SELECT ?, ?, unixepoch() + ? WHERE NOT EXISTS (SELECT 1 FROM auth_account WHERE email = ?)
    ON CONFLICT (email) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at
  `)
    .bind(email, await hashToken(token), INVITATION_SECONDS, email)
    .run();
  if (!result.meta.changes) throw new HttpError(409, "This email already has an account.");
  return json({ token });
}

async function updateAccount(request: Request, env: Env, id: number): Promise<Response> {
  await requireAdmin(request, env);
  if (!Number.isSafeInteger(id)) throw new HttpError(404, "Account not found.");
  const { disabled } = await readValidatedJson(
    request,
    updateAccountSchema,
    "Set disabled to true or false.",
  );
  if (id === 1 && disabled)
    throw new HttpError(400, "The administrator account cannot be disabled.");

  const db = env.DB;
  const statements = [
    db.prepare("UPDATE auth_account SET disabled = ? WHERE id = ?").bind(Number(disabled), id),
  ];
  if (disabled)
    statements.push(db.prepare("DELETE FROM auth_tokens WHERE account_id = ?").bind(id));
  const [result] = await db.batch(statements);
  if (!result.meta.changes) throw new HttpError(404, "Account not found.");
  return json({ ok: true });
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.get("/session", async (c) => {
  const siteName = resolveSiteName(c.env);
  const account = await authenticate(c.req.raw, c.env);
  if (!account) return c.json({ authenticated: false, isAdmin: false, siteName });
  const db = getDb(c.env.DB);
  const [[row], [codes]] = await Promise.all([
    db
      .select({ email: authAccount.email })
      .from(authAccount)
      .where(eq(authAccount.id, account.id))
      .limit(1),
    db
      .select({ count: count() })
      .from(authRecoveryCodes)
      .where(eq(authRecoveryCodes.accountId, account.id)),
  ]);
  const email =
    row?.email ?? (account.id === 1 ? (c.env.ADMIN_EMAIL?.trim().toLowerCase() ?? "") : "");
  const realtimeTransport = c.env.REALTIME ? "ws" : (c.env.REALTIME_TRANSPORT ?? null);
  return c.json({
    authenticated: true,
    accountId: String(account.id),
    isAdmin: account.isAdmin,
    email,
    recoveryCodesRemaining: Number(codes?.count ?? 0),
    siteName,
    realtimeEnabled: Boolean(realtimeTransport),
    ...(realtimeTransport ? { realtimeTransport } : {}),
  });
});

authRoutes.post("/login", (c) => login(c.req.raw, c.env, useSecureCookies(new URL(c.req.url))));
authRoutes.post("/verify", (c) => verify(c.req.raw, c.env, useSecureCookies(new URL(c.req.url))));
authRoutes.post("/logout", (c) => logout(c.req.raw, c.env, useSecureCookies(new URL(c.req.url))));
authRoutes.get("/accounts", (c) => listAccounts(c.req.raw, c.env));
authRoutes.post("/invitations", (c) => createInvitation(c.req.raw, c.env));
authRoutes.put("/accounts/:id", (c) => {
  const raw = c.req.param("id");
  if (!/^[1-9]\d*$/.test(raw)) throw new HttpError(404, "Account not found.");
  return updateAccount(c.req.raw, c.env, Number(raw));
});

authRoutes.get("/app-tokens", async (c) => {
  const account = await authenticate(c.req.raw, c.env);
  if (!account) throw new HttpError(401, "Sign in to continue.");
  const db = getDb(c.env.DB);
  const rows = await db
    .select({
      id: authAppTokens.id,
      name: authAppTokens.name,
      tokenPrefix: authAppTokens.tokenPrefix,
      createdAt: authAppTokens.createdAt,
      lastUsedAt: authAppTokens.lastUsedAt,
    })
    .from(authAppTokens)
    .where(eq(authAppTokens.accountId, account.id))
    .orderBy(desc(authAppTokens.createdAt));
  return c.json({ tokens: rows });
});

authRoutes.post("/app-tokens", async (c) => {
  const account = await authenticate(c.req.raw, c.env);
  if (!account) throw new HttpError(401, "Sign in to continue.");
  const { name } = await readValidatedJson(c.req.raw, createAppTokenSchema, "Enter a token name.");
  const rawToken = `mw_jmap_${hex(randomBytes(24))}`;
  const id = crypto.randomUUID();
  const tokenPrefix = rawToken.slice(0, 14);
  const now = Math.floor(Date.now() / 1000);
  const db = getDb(c.env.DB);
  await db.insert(authAppTokens).values({
    id,
    accountId: account.id,
    name,
    tokenHash: await hashToken(rawToken),
    tokenPrefix,
    createdAt: now,
  });
  return c.json(
    {
      token: rawToken,
      item: { id, name, tokenPrefix, createdAt: now, lastUsedAt: null },
    },
    201,
  );
});

authRoutes.delete("/app-tokens/:id", async (c) => {
  const account = await authenticate(c.req.raw, c.env);
  if (!account) throw new HttpError(401, "Sign in to continue.");
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  const deleted = await db
    .delete(authAppTokens)
    .where(and(eq(authAppTokens.id, id), eq(authAppTokens.accountId, account.id)))
    .returning({ id: authAppTokens.id });
  if (!deleted.length) throw new HttpError(404, "Token not found.");
  return c.json({ ok: true });
});
