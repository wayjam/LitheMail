import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
import { Button } from "@ui-sdk/solid/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/solid/field";
import { Input } from "@ui-sdk/solid/input";
import { OTPInput, OTPInputGroup, OTPInputSeparator, OTPInputSlot } from "@ui-sdk/solid/otp-input";
import {
  PasswordInput,
  PasswordInputControl,
  PasswordInputToggle,
} from "@ui-sdk/solid/password-input";
import { For, Match, Show, Switch, createSignal } from "solid-js";
import {
  ApiError,
  postLogin,
  postPasskeyLoginOptions,
  postPasskeyLoginVerify,
  postVerify,
} from "../api";
import { formatTotpSecret } from "../format";
import { locale, setLocale, t } from "../i18n";
import { siteName } from "../site";
import type { AuthPhase } from "../types";
import { IconBrand, IconCheck, IconCopy, IconEye, IconEyeOff, IconShield } from "./Icons";

export interface AuthViewProps {
  phase: Exclude<AuthPhase, { kind: "checking" } | { kind: "authenticated" }>;
  pendingMailId: string | null;
  onPhaseChange: (next: AuthPhase) => void;
}

function isSetupQueryActive(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("setup") === "true";
  } catch {
    return false;
  }
}

function clearSetupQueryParam(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("setup")) return;
    url.searchParams.delete("setup");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Ignore history API failures in restricted contexts.
  }
}

export function AuthView(props: AuthViewProps) {
  const [email, setEmail] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [setupMode, setSetupMode] = createSignal(isSetupQueryActive());
  const [setupToken, setSetupToken] = createSignal("");
  const [joining, setJoining] = createSignal(false);

  const [code, setCode] = createSignal("");
  const [useRecoveryCode, setUseRecoveryCode] = createSignal(false);
  const [newPassword, setNewPassword] = createSignal("");
  const [confirmPassword, setConfirmPassword] = createSignal("");
  const [submitting, setSubmitting] = createSignal(false);
  const [passkeyPending, setPasskeyPending] = createSignal(false);
  const [localError, setLocalError] = createSignal<string | null>(null);
  const passkeySupported = browserSupportsWebAuthn();
  const [copiedKey, setCopiedKey] = createSignal<"secret" | "uri" | "codes" | null>(null);

  const activeError = () => {
    const err = localError();
    if (err) return err;
    const p = props.phase;
    return "error" in p ? p.error : null;
  };

  async function copyText(key: "secret" | "uri" | "codes", value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        if (copiedKey() === key) setCopiedKey(null);
      }, 2000);
    } catch {
      setLocalError("Clipboard write was blocked. Select and copy the text directly.");
    }
  }

  async function handleLoginSubmit(event: SubmitEvent) {
    event.preventDefault();
    setLocalError(null);
    const trimmedEmail = email().trim();
    if (!trimmedEmail || (!joining() && !password())) {
      setLocalError("Enter your email address and password.");
      return;
    }
    if ((setupMode() || joining()) && !setupToken().trim()) {
      setLocalError(
        joining()
          ? "Enter your invitation token."
          : "Enter the setup token for initial enrollment.",
      );
      return;
    }

    setSubmitting(true);
    try {
      const response = await postLogin({
        email: trimmedEmail,
        password: joining() ? undefined : password(),
        setupToken: setupMode() || joining() ? setupToken().trim() : undefined,
      });
      setCode("");
      setNewPassword("");
      setConfirmPassword("");
      if (response.step === "done") {
        setPassword("");
        setSetupToken("");
        props.onPhaseChange({ kind: "authenticated" });
      } else if (response.step === "setup") {
        props.onPhaseChange({
          kind: "setup",
          email: trimmedEmail,
          secret: response.secret,
          uri: response.uri,
          error: null,
        });
      } else {
        props.onPhaseChange({
          kind: "verify",
          email: trimmedEmail,
          error: null,
        });
      }
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "Sign-in failed. Try again.";
      setLocalError(message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifySubmit(event: SubmitEvent) {
    event.preventDefault();
    setLocalError(null);
    const trimmedCode = code().trim();
    if (!trimmedCode) {
      setLocalError("Enter a 6-digit authenticator code or a recovery code.");
      return;
    }

    const current = props.phase;
    if (current.kind === "setup") {
      if (newPassword().length < 12) {
        setLocalError("Choose a new password with at least 12 characters.");
        return;
      }
      if (newPassword() !== confirmPassword()) {
        setLocalError("New passwords do not match.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const result = await postVerify({
        code: trimmedCode,
        newPassword: current.kind === "setup" ? newPassword() : undefined,
      });
      setPassword("");
      setSetupToken("");
      setCode("");
      setNewPassword("");
      setConfirmPassword("");

      if (current.kind === "setup") {
        setSetupMode(false);
        clearSetupQueryParam();
      }
      if (result.recoveryCodes && result.recoveryCodes.length > 0) {
        props.onPhaseChange({ kind: "recovery-codes", codes: result.recoveryCodes });
      } else {
        props.onPhaseChange({ kind: "authenticated" });
      }
    } catch (error) {
      const message =
        error instanceof ApiError
          ? error.message
          : "Verification failed. Check the code and retry.";
      setLocalError(message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePasskeySignIn() {
    if (passkeyPending() || submitting()) return;
    setLocalError(null);
    setPasskeyPending(true);
    try {
      const options = await postPasskeyLoginOptions();
      const assertion = await startAuthentication({ optionsJSON: options });
      await postPasskeyLoginVerify(assertion);
      props.onPhaseChange({ kind: "authenticated" });
    } catch (error) {
      if (error instanceof Error && error.name === "NotAllowedError") {
        setLocalError("Passkey sign-in was cancelled.");
      } else {
        setLocalError(
          error instanceof ApiError
            ? error.message
            : "Passkey sign-in failed. Try password sign-in.",
        );
      }
    } finally {
      setPasskeyPending(false);
    }
  }

  function backToLogin() {
    setLocalError(null);
    setCode("");
    setUseRecoveryCode(false);
    setNewPassword("");
    setConfirmPassword("");
    props.onPhaseChange({ kind: "login", error: null });
  }

  return (
    <main class="auth-shell">
      <div class="auth-container">
        <header
          class="auth-brand-header"
          style={{ display: "flex", "justify-content": "space-between", "align-items": "center" }}
        >
          <div class="auth-brand-badge">
            <span class="auth-mark" aria-hidden="true">
              <IconBrand />
            </span>
            <span class="auth-wordmark">{siteName()}</span>
          </div>
          <Button
            type="button"
            class="nc-btn-sm"
            onClick={() => setLocale(locale() === "zh" ? "en" : "zh")}
          >
            {locale() === "zh" ? "EN" : "中文"}
          </Button>
        </header>

        <section class="auth-card" aria-labelledby="auth-heading">
          <Show when={props.pendingMailId}>
            <p class="auth-banner">Sign in to open the linked message.</p>
          </Show>

          <Switch>
            <Match when={props.phase.kind === "login"}>
              <div class="auth-tabs" role="tablist" aria-label="Sign in mode">
                <button
                  type="button"
                  class="auth-tab-pill"
                  role="tab"
                  aria-selected={!joining() ? "true" : "false"}
                  onClick={() => {
                    setJoining(false);
                    setLocalError(null);
                  }}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  class="auth-tab-pill"
                  role="tab"
                  aria-selected={joining() ? "true" : "false"}
                  onClick={() => {
                    setJoining(true);
                    setLocalError(null);
                  }}
                >
                  Join with invite
                </button>
              </div>

              <div class="auth-header">
                <h1 id="auth-heading">{joining() ? `Join ${siteName()}` : "Welcome back"}</h1>
                <p class="auth-lead">
                  {joining()
                    ? "Enter your invited address and invitation token to activate your mailbox."
                    : "Private single-user mailbox secured with two-factor authentication."}
                </p>
              </div>

              <Show when={activeError()}>
                {(message) => (
                  <div class="alert-error" role="alert">
                    {message()}
                  </div>
                )}
              </Show>

              <form class="auth-form" onSubmit={handleLoginSubmit}>
                <Field name="email">
                  <FieldLabel>{t("auth.email")}</FieldLabel>
                  <Input
                    type="email"
                    autocomplete="username"
                    placeholder={joining() ? "invited@example.com" : "admin@example.com"}
                    required
                    value={email()}
                    onValueChange={(next) => setEmail(next)}
                  />
                </Field>

                <Show when={!joining()}>
                  <Field name="password">
                    <FieldLabel>{t("auth.password")}</FieldLabel>
                    <PasswordInput
                      value={password()}
                      onValueChange={(next) => setPassword(next)}
                      autoComplete="current-password"
                      required
                    >
                      <PasswordInputControl placeholder="Enter password" />
                      <PasswordInputToggle aria-label="Show password">
                        {(state) => (state.visible ? <IconEyeOff /> : <IconEye />)}
                      </PasswordInputToggle>
                    </PasswordInput>
                  </Field>
                </Show>

                <Show when={joining()}>
                  <Field name="setupToken">
                    <FieldLabel>Invitation token</FieldLabel>
                    <Input
                      type="text"
                      autocomplete="off"
                      placeholder="Paste your 24-character invitation token"
                      required
                      value={setupToken()}
                      onValueChange={(next) => setSetupToken(next)}
                    />
                    <FieldDescription>
                      Generated by the administrator. Valid for 24 hours.
                    </FieldDescription>
                  </Field>
                </Show>

                <Show when={!joining() && setupMode()}>
                  <Field name="setupToken">
                    <FieldLabel>Initial setup token</FieldLabel>
                    <Input
                      type="text"
                      autocomplete="off"
                      placeholder="Paste SETUP_TOKEN from deployment"
                      required
                      value={setupToken()}
                      onValueChange={(next) => setSetupToken(next)}
                    />
                    <FieldDescription>
                      Required once to enroll your authenticator app and choose a permanent
                      password.
                    </FieldDescription>
                  </Field>
                </Show>

                <div class="auth-actions">
                  <Button
                    type="submit"
                    data-variant="solid"
                    disabled={submitting() || passkeyPending()}
                  >
                    {submitting()
                      ? t("auth.signingIn")
                      : joining()
                        ? "Continue setup"
                        : t("auth.signIn")}
                  </Button>
                </div>

                <Show when={!joining() && !setupMode() && passkeySupported}>
                  <div class="auth-divider" aria-hidden="true">
                    <span>or</span>
                  </div>
                  <button
                    type="button"
                    class="auth-passkey-btn"
                    disabled={submitting() || passkeyPending()}
                    onClick={() => void handlePasskeySignIn()}
                  >
                    <IconShield />
                    <span>{passkeyPending() ? t("auth.signingIn") : t("auth.passkey")}</span>
                  </button>
                </Show>
              </form>
            </Match>

            <Match when={props.phase.kind === "verify" ? props.phase : null}>
              {(verifyPhase) => (
                <>
                  <div class="auth-header">
                    <h1 id="auth-heading">Two-factor verification</h1>
                    <p class="auth-lead">
                      Enter the 6-digit code from your authenticator app or a one-time recovery code
                      for <span class="mono">{verifyPhase().email}</span>.
                    </p>
                  </div>

                  <Show when={activeError()}>
                    {(message) => (
                      <div class="alert-error" role="alert">
                        {message()}
                      </div>
                    )}
                  </Show>

                  <form class="auth-form" onSubmit={handleVerifySubmit}>
                    <input
                      type="email"
                      name="username"
                      autocomplete="username"
                      value={verifyPhase().email}
                      readonly
                      tabindex={-1}
                      aria-hidden="true"
                      style={{
                        position: "absolute",
                        width: "1px",
                        height: "1px",
                        padding: "0",
                        margin: "-1px",
                        overflow: "hidden",
                        clip: "rect(0, 0, 0, 0)",
                        "white-space": "nowrap",
                        border: "0",
                      }}
                    />

                    <Show
                      when={useRecoveryCode()}
                      fallback={
                        <Field name="totp">
                          <FieldLabel>6-digit verification code</FieldLabel>
                          <Input
                            id="totp-code"
                            type="text"
                            name="totp"
                            autocomplete="one-time-code"
                            inputmode="numeric"
                            pattern="[0-9]{6}"
                            maxlength={6}
                            placeholder="123456"
                            required
                            value={code()}
                            onValueChange={(next) => setCode(next)}
                          />
                        </Field>
                      }
                    >
                      <Field name="recoveryCode">
                        <FieldLabel>Recovery code</FieldLabel>
                        <Input
                          id="recovery-code"
                          type="text"
                          name="recoveryCode"
                          autocomplete="off"
                          inputmode="text"
                          placeholder="Enter recovery code"
                          required
                          value={code()}
                          onValueChange={(next) => setCode(next)}
                        />
                      </Field>
                    </Show>

                    <div>
                      <button
                        type="button"
                        disabled={submitting()}
                        style={{
                          background: "none",
                          border: "0",
                          padding: "0",
                          color: "var(--fg-secondary)",
                          "font-size": "0.8125rem",
                          cursor: "pointer",
                          "text-decoration": "underline",
                          "text-underline-offset": "3px",
                        }}
                        onClick={() => {
                          setLocalError(null);
                          setCode("");
                          setUseRecoveryCode((prev) => !prev);
                        }}
                      >
                        {useRecoveryCode()
                          ? "Use a 6-digit authenticator code instead"
                          : "Use a recovery code instead"}
                      </button>
                    </div>

                    <div class="auth-actions auth-actions-split">
                      <Button type="button" onClick={backToLogin} disabled={submitting()}>
                        Back
                      </Button>
                      <Button type="submit" data-variant="solid" disabled={submitting()}>
                        {submitting() ? "Verifying…" : "Verify and sign in"}
                      </Button>
                    </div>
                  </form>
                </>
              )}
            </Match>

            <Match when={props.phase.kind === "setup" ? props.phase : null}>
              {(setupPhase) => (
                <>
                  <div class="auth-header">
                    <h1 id="auth-heading">Complete security setup</h1>
                    <p class="auth-lead">
                      Add this secret to your TOTP authenticator app, choose a permanent password,
                      and confirm with a live 6-digit code.
                    </p>
                  </div>

                  <Show when={activeError()}>
                    {(message) => (
                      <div class="alert-error" role="alert">
                        {message()}
                      </div>
                    )}
                  </Show>

                  <div class="totp-box">
                    <div class="totp-row">
                      <div class="totp-secret-group">
                        <div class="totp-label">Authenticator secret</div>
                        <code class="totp-secret">{formatTotpSecret(setupPhase().secret)}</code>
                      </div>
                      <Button
                        type="button"
                        class="totp-copy-btn"
                        onClick={() => copyText("secret", setupPhase().secret)}
                        aria-label="Copy authenticator secret"
                      >
                        {copiedKey() === "secret" ? <IconCheck /> : <IconCopy />}
                        <span>{copiedKey() === "secret" ? "Copied" : "Copy"}</span>
                      </Button>
                    </div>

                    <div class="totp-uri-row">
                      <div class="totp-label">otpauth URI</div>
                      <div class="totp-uri-line">
                        <code class="totp-uri">{setupPhase().uri}</code>
                        <Button
                          type="button"
                          class="totp-copy-btn"
                          onClick={() => copyText("uri", setupPhase().uri)}
                          aria-label="Copy otpauth URI"
                        >
                          {copiedKey() === "uri" ? <IconCheck /> : <IconCopy />}
                          <span>{copiedKey() === "uri" ? "Copied" : "Copy URI"}</span>
                        </Button>
                      </div>
                    </div>
                  </div>

                  <form class="auth-form" onSubmit={handleVerifySubmit}>
                    <input
                      type="email"
                      name="username"
                      autocomplete="username"
                      value={setupPhase().email}
                      readonly
                      tabindex={-1}
                      aria-hidden="true"
                      style={{
                        position: "absolute",
                        width: "1px",
                        height: "1px",
                        padding: "0",
                        margin: "-1px",
                        overflow: "hidden",
                        clip: "rect(0, 0, 0, 0)",
                        "white-space": "nowrap",
                        border: "0",
                      }}
                    />

                    <Field
                      name="newPassword"
                      invalid={
                        newPassword().length > 0 && newPassword().length < 12 ? true : undefined
                      }
                    >
                      <FieldLabel>New password</FieldLabel>
                      <PasswordInput
                        value={newPassword()}
                        onValueChange={(next) => setNewPassword(next)}
                        autoComplete="new-password"
                        required
                      >
                        <PasswordInputControl placeholder="At least 12 characters" />
                        <PasswordInputToggle aria-label="Show new password">
                          {(state) => (state.visible ? <IconEyeOff /> : <IconEye />)}
                        </PasswordInputToggle>
                      </PasswordInput>
                      <FieldDescription>Minimum 12 characters.</FieldDescription>
                      <FieldError match={newPassword().length > 0 && newPassword().length < 12}>
                        Password must be at least 12 characters.
                      </FieldError>
                    </Field>

                    <Field
                      name="confirmPassword"
                      invalid={
                        confirmPassword().length > 0 && confirmPassword() !== newPassword()
                          ? true
                          : undefined
                      }
                    >
                      <FieldLabel>Confirm new password</FieldLabel>
                      <PasswordInput
                        value={confirmPassword()}
                        onValueChange={(next) => setConfirmPassword(next)}
                        autoComplete="new-password"
                        required
                      >
                        <PasswordInputControl placeholder="Re-enter new password" />
                        <PasswordInputToggle aria-label="Show password confirmation">
                          {(state) => (state.visible ? <IconEyeOff /> : <IconEye />)}
                        </PasswordInputToggle>
                      </PasswordInput>
                      <FieldError
                        match={confirmPassword().length > 0 && confirmPassword() !== newPassword()}
                      >
                        Passwords must match.
                      </FieldError>
                    </Field>

                    <Field name="code">
                      <FieldLabel>6-digit authenticator code</FieldLabel>
                      <OTPInput
                        class="otp-root"
                        maxLength={6}
                        pattern="digits"
                        autoComplete="one-time-code"
                        required
                        value={code()}
                        onValueChange={(next) => setCode(next)}
                      >
                        <OTPInputGroup class="otp-group">
                          <OTPInputSlot class="otp-slot" index={0} />
                          <OTPInputSlot class="otp-slot" index={1} />
                          <OTPInputSlot class="otp-slot" index={2} />
                        </OTPInputGroup>
                        <OTPInputSeparator class="otp-separator">—</OTPInputSeparator>
                        <OTPInputGroup class="otp-group">
                          <OTPInputSlot class="otp-slot" index={3} />
                          <OTPInputSlot class="otp-slot" index={4} />
                          <OTPInputSlot class="otp-slot" index={5} />
                        </OTPInputGroup>
                      </OTPInput>
                    </Field>

                    <div class="auth-actions auth-actions-split">
                      <Button type="button" onClick={backToLogin} disabled={submitting()}>
                        Cancel
                      </Button>
                      <Button type="submit" data-variant="solid" disabled={submitting()}>
                        {submitting() ? "Activating…" : "Activate account"}
                      </Button>
                    </div>
                  </form>
                </>
              )}
            </Match>

            <Match when={props.phase.kind === "recovery-codes" ? props.phase : null}>
              {(codesPhase) => (
                <>
                  <div class="auth-header">
                    <h1 id="auth-heading">Save your recovery codes</h1>
                    <p class="auth-lead">
                      Store these one-time codes offline. They are shown once and let you sign in if
                      you lose your authenticator device.
                    </p>
                  </div>

                  <ul class="recovery-grid" aria-label="Recovery codes">
                    <For each={codesPhase().codes}>
                      {(item) => (
                        <li class="recovery-item">
                          <code>{item}</code>
                        </li>
                      )}
                    </For>
                  </ul>

                  <div class="auth-actions auth-actions-split">
                    <Button
                      type="button"
                      onClick={() => copyText("codes", codesPhase().codes.join("\n"))}
                    >
                      {copiedKey() === "codes" ? <IconCheck /> : <IconCopy />}
                      {copiedKey() === "codes" ? "Copied all" : "Copy codes"}
                    </Button>
                    <Button
                      type="button"
                      data-variant="solid"
                      onClick={() => props.onPhaseChange({ kind: "authenticated" })}
                    >
                      Continue to mailbox
                    </Button>
                  </div>
                </>
              )}
            </Match>
          </Switch>
        </section>

        <footer class="auth-footer">
          <span>Private mailbox</span>
          <span aria-hidden="true">·</span>
          <span>Two-factor protected</span>
        </footer>
      </div>
    </main>
  );
}
