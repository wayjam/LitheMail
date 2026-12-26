import {
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { and, desc, eq, gt, lte, sql } from "drizzle-orm";
import { Hono } from "hono";
import {
  authenticate,
  createSessionForAccount,
  hashToken,
  hex,
  randomBytes,
  readCookie,
  setCookie,
  useSecureCookies,
} from "./auth";
import { authAccount, authPasskeys, authWebauthnChallenges, getDb } from "./db";
import { HttpError, readJson } from "./http";
import { resolveSiteName } from "./site";
import type { AppEnv } from "./types";

const WEBAUTHN_CHALLENGE_SECONDS = 5 * 60;
const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function parseTransports(raw: string | null): AuthenticatorTransport[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is AuthenticatorTransport => typeof v === "string")
      : undefined;
  } catch {
    return undefined;
  }
}

async function resolveAccountEmail(env: AppEnv["Bindings"], accountId: number): Promise<string> {
  const db = getDb(env.DB);
  const [row] = await db
    .select({ email: authAccount.email })
    .from(authAccount)
    .where(eq(authAccount.id, accountId))
    .limit(1);
  return (
    row?.email ??
    (accountId === 1 ? (env.ADMIN_EMAIL?.trim().toLowerCase() ?? "admin") : `account-${accountId}`)
  );
}

export const passkeyRoutes = new Hono<AppEnv>();

// List passkeys for the signed-in account
passkeyRoutes.get("/passkeys", async (c) => {
  const account = await authenticate(c.req.raw, c.env);
  if (!account) throw new HttpError(401, "Sign in to continue.");
  const db = getDb(c.env.DB);
  const rows = await db
    .select({
      id: authPasskeys.id,
      label: authPasskeys.label,
      deviceType: authPasskeys.deviceType,
      backedUp: authPasskeys.backedUp,
      createdAt: authPasskeys.createdAt,
      lastUsedAt: authPasskeys.lastUsedAt,
    })
    .from(authPasskeys)
    .where(eq(authPasskeys.accountId, account.id))
    .orderBy(desc(authPasskeys.createdAt));

  return c.json({
    passkeys: rows.map((row) => ({
      id: row.id,
      label: row.label,
      deviceType: row.deviceType,
      backedUp: row.backedUp === 1,
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt,
    })),
  });
});

// Delete a passkey for the signed-in account
passkeyRoutes.delete("/passkeys/:id", async (c) => {
  const account = await authenticate(c.req.raw, c.env);
  if (!account) throw new HttpError(401, "Sign in to continue.");
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  const deleted = await db
    .delete(authPasskeys)
    .where(and(eq(authPasskeys.id, id), eq(authPasskeys.accountId, account.id)))
    .returning({ id: authPasskeys.id });
  if (!deleted.length) throw new HttpError(404, "Passkey not found.");
  return c.json({ ok: true });
});

// Begin passkey registration (authenticated)
passkeyRoutes.post("/passkey/register/options", async (c) => {
  const account = await authenticate(c.req.raw, c.env);
  if (!account) throw new HttpError(401, "Sign in to continue.");

  const url = new URL(c.req.url);
  const secure = useSecureCookies(url);
  const db = getDb(c.env.DB);
  const [userName, existing] = await Promise.all([
    resolveAccountEmail(c.env, account.id),
    db
      .select({ id: authPasskeys.id, transports: authPasskeys.transports })
      .from(authPasskeys)
      .where(eq(authPasskeys.accountId, account.id)),
  ]);

  const options = await generateRegistrationOptions({
    rpName: resolveSiteName(c.env),
    rpID: url.hostname,
    userName,
    userID: new Uint8Array(encoder.encode(String(account.id))),
    attestationType: "none",
    excludeCredentials: existing.map((item) => ({
      id: item.id,
      transports: parseTransports(item.transports),
    })),
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred",
    },
  });

  const token = hex(randomBytes(32));
  const now = Math.floor(Date.now() / 1000);
  await db.delete(authWebauthnChallenges).where(lte(authWebauthnChallenges.expiresAt, now));
  await db.insert(authWebauthnChallenges).values({
    tokenHash: await hashToken(token),
    kind: "register",
    accountId: account.id,
    challenge: options.challenge,
    expiresAt: now + WEBAUTHN_CHALLENGE_SECONDS,
  });

  const response = c.json(options);
  setCookie(response, "webauthn", secure, token, WEBAUTHN_CHALLENGE_SECONDS);
  return response;
});

// Complete passkey registration (authenticated)
passkeyRoutes.post("/passkey/register/verify", async (c) => {
  const account = await authenticate(c.req.raw, c.env);
  if (!account) throw new HttpError(401, "Sign in to continue.");

  const url = new URL(c.req.url);
  const secure = useSecureCookies(url);
  const token = readCookie(c.req.raw, "webauthn", secure);
  if (!token) throw new HttpError(401, "Passkey registration expired. Start again.");

  const body = await readJson(c.req.raw);
  const attestation = body.response as RegistrationResponseJSON | undefined;
  const rawLabel = typeof body.label === "string" ? body.label.trim().slice(0, 64) : "";
  const label = rawLabel || "Passkey";
  if (!attestation || typeof attestation !== "object") {
    throw new HttpError(400, "Missing passkey registration response.");
  }

  const db = getDb(c.env.DB);
  const tokenHash = await hashToken(token);
  const now = Math.floor(Date.now() / 1000);
  const [challengeRow] = await db
    .delete(authWebauthnChallenges)
    .where(
      and(
        eq(authWebauthnChallenges.tokenHash, tokenHash),
        eq(authWebauthnChallenges.kind, "register"),
        eq(authWebauthnChallenges.accountId, account.id),
        gt(authWebauthnChallenges.expiresAt, now),
      ),
    )
    .returning();
  if (!challengeRow) throw new HttpError(401, "Passkey registration expired. Start again.");

  let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
  try {
    verification = await verifyRegistrationResponse({
      response: attestation,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: url.origin,
      expectedRPID: url.hostname,
      requireUserVerification: false,
    });
  } catch {
    throw new HttpError(400, "Could not verify passkey registration.");
  }

  if (!verification.verified || !verification.registrationInfo) {
    throw new HttpError(400, "Passkey verification failed.");
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  const createdAt = Math.floor(Date.now() / 1000);
  try {
    await db.insert(authPasskeys).values({
      id: credential.id,
      accountId: account.id,
      publicKey: toBase64Url(credential.publicKey),
      counter: credential.counter,
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp ? 1 : 0,
      transports: credential.transports ? JSON.stringify(credential.transports) : null,
      label,
      createdAt,
    });
  } catch {
    throw new HttpError(409, "This passkey is already registered.");
  }

  const response = c.json({
    ok: true,
    passkey: {
      id: credential.id,
      label,
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
      createdAt,
      lastUsedAt: null,
    },
  });
  setCookie(response, "webauthn", secure, "", 0);
  return response;
});

// Begin passkey login (public, discoverable credentials)
passkeyRoutes.post("/passkey/login/options", async (c) => {
  const url = new URL(c.req.url);
  const secure = useSecureCookies(url);
  const db = getDb(c.env.DB);

  const options = await generateAuthenticationOptions({
    rpID: url.hostname,
    userVerification: "preferred",
  });

  const token = hex(randomBytes(32));
  const now = Math.floor(Date.now() / 1000);
  await db.delete(authWebauthnChallenges).where(lte(authWebauthnChallenges.expiresAt, now));
  await db.insert(authWebauthnChallenges).values({
    tokenHash: await hashToken(token),
    kind: "login",
    accountId: null,
    challenge: options.challenge,
    expiresAt: now + WEBAUTHN_CHALLENGE_SECONDS,
  });

  const response = c.json(options);
  setCookie(response, "webauthn", secure, token, WEBAUTHN_CHALLENGE_SECONDS);
  return response;
});

// Complete passkey login (public -> issues standard Mailworker session cookie)
passkeyRoutes.post("/passkey/login/verify", async (c) => {
  const url = new URL(c.req.url);
  const secure = useSecureCookies(url);
  const token = readCookie(c.req.raw, "webauthn", secure);
  if (!token) throw new HttpError(401, "Passkey sign-in expired. Try again.");

  const body = await readJson(c.req.raw);
  const assertion = body.response as AuthenticationResponseJSON | undefined;
  if (!assertion || typeof assertion !== "object" || typeof assertion.id !== "string") {
    throw new HttpError(400, "Missing passkey authentication response.");
  }

  const db = getDb(c.env.DB);
  const tokenHash = await hashToken(token);
  const now = Math.floor(Date.now() / 1000);
  const [challengeRow] = await db
    .delete(authWebauthnChallenges)
    .where(
      and(
        eq(authWebauthnChallenges.tokenHash, tokenHash),
        eq(authWebauthnChallenges.kind, "login"),
        gt(authWebauthnChallenges.expiresAt, now),
      ),
    )
    .returning();
  if (!challengeRow) throw new HttpError(401, "Passkey sign-in expired. Try again.");

  const [match] = await db
    .select({
      passkey: authPasskeys,
      accountDisabled: authAccount.disabled,
    })
    .from(authPasskeys)
    .innerJoin(authAccount, eq(authAccount.id, authPasskeys.accountId))
    .where(eq(authPasskeys.id, assertion.id))
    .limit(1);

  if (!match || match.accountDisabled !== 0) {
    throw new HttpError(401, "Passkey not recognized or account disabled.");
  }

  let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
  try {
    verification = await verifyAuthenticationResponse({
      response: assertion,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: url.origin,
      expectedRPID: url.hostname,
      credential: {
        id: match.passkey.id,
        publicKey: fromBase64Url(match.passkey.publicKey),
        counter: match.passkey.counter,
        transports: parseTransports(match.passkey.transports),
      },
      requireUserVerification: false,
    });
  } catch {
    throw new HttpError(401, "Passkey verification failed.");
  }

  if (!verification.verified) {
    throw new HttpError(401, "Passkey verification failed.");
  }

  await db
    .update(authPasskeys)
    .set({
      counter: verification.authenticationInfo.newCounter,
      backedUp: verification.authenticationInfo.credentialBackedUp ? 1 : 0,
      lastUsedAt: sql`unixepoch()`,
    })
    .where(eq(authPasskeys.id, match.passkey.id));

  const response = await createSessionForAccount(c.env, match.passkey.accountId, secure);
  setCookie(response, "webauthn", secure, "", 0);
  return response;
});
