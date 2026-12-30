import { Button } from "@ui-sdk/solid/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/solid/checkbox";
import { Field, FieldLabel } from "@ui-sdk/solid/field";
import { Input } from "@ui-sdk/solid/input";
import {
  PasswordInput,
  PasswordInputControl,
  PasswordInputToggle,
} from "@ui-sdk/solid/password-input";
import { For, Show, createEffect, createSignal } from "solid-js";
import { ApiError, createRule, deleteRule, getRules, testRuleWebhook, updateRule } from "../../api";
import type { MailRule, RuleAction, RuleMatchField, RuleMatchOperator } from "../../types";
import { IconCheck, IconEye, IconEyeOff, IconPlay, IconPlus } from "../Icons";
import type { SettingsDialogProps } from "../SettingsDialog";

export function MailRulesSettings(props: {
  active: boolean;
  onNotify: SettingsDialogProps["onNotify"];
}) {
  const [rules, setRules] = createSignal<MailRule[]>();
  const [loading, setLoading] = createSignal(false);
  const [creating, setCreating] = createSignal(false);
  const [busyId, setBusyId] = createSignal<string | null>(null);
  const [testingId, setTestingId] = createSignal<string | null>(null);
  const [name, setName] = createSignal("");
  const [matchField, setMatchField] = createSignal<RuleMatchField>("from");
  const [matchOperator, setMatchOperator] = createSignal<RuleMatchOperator>("contains");
  const [matchValue, setMatchValue] = createSignal("");
  const [action, setAction] = createSignal<RuleAction>("skip_notify");
  const [webhookUrl, setWebhookUrl] = createSignal("");
  const [webhookSecret, setWebhookSecret] = createSignal("");
  const [webhookIncludeBody, setWebhookIncludeBody] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);

  async function loadRules() {
    if (loading()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getRules();
      setRules(res.rules);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load rules.");
    } finally {
      setLoading(false);
    }
  }

  createEffect(
    () => props.active,
    (active) => {
      if (active) void loadRules();
    },
  );

  async function handleCreate(event: SubmitEvent) {
    event.preventDefault();
    if (creating()) return;
    setError(null);
    setCreating(true);
    try {
      const isWebhook = action() === "webhook";
      const res = await createRule({
        name: name().trim(),
        matchField: matchField(),
        matchOperator: matchOperator(),
        matchValue: matchValue().trim(),
        action: action(),
        ...(isWebhook
          ? {
              webhookUrl: webhookUrl().trim(),
              webhookSecret: webhookSecret().trim() || undefined,
              webhookIncludeBody: webhookIncludeBody(),
            }
          : {}),
      });
      setName("");
      setMatchValue("");
      setWebhookUrl("");
      setWebhookSecret("");
      setWebhookIncludeBody(true);
      setRules((cur) => [...(cur ?? []), res.rule]);
      props.onNotify("Rule created", "success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create rule.");
    } finally {
      setCreating(false);
    }
  }

  async function handleToggle(rule: MailRule) {
    if (busyId()) return;
    setBusyId(rule.id);
    try {
      const res = await updateRule(rule.id, { enabled: !rule.enabled });
      setRules((cur) => cur?.map((r) => (r.id === rule.id ? res.rule : r)));
    } catch (err) {
      props.onNotify(err instanceof ApiError ? err.message : "Could not update rule.", "error");
    } finally {
      setBusyId(null);
    }
  }

  async function handleTest(rule: MailRule) {
    if (testingId()) return;
    setTestingId(rule.id);
    try {
      const res = await testRuleWebhook(rule.id);
      props.onNotify(
        `Webhook test delivered${res.status ? ` (HTTP ${res.status})` : ""}`,
        "success",
      );
    } catch (err) {
      props.onNotify(err instanceof ApiError ? err.message : "Webhook test failed.", "error");
    } finally {
      setTestingId(null);
    }
  }

  async function handleDelete(rule: MailRule) {
    if (busyId()) return;
    setBusyId(rule.id);
    try {
      await deleteRule(rule.id);
      setRules((cur) => cur?.filter((r) => r.id !== rule.id));
      props.onNotify("Rule deleted", "success");
    } catch (err) {
      props.onNotify(err instanceof ApiError ? err.message : "Could not delete rule.", "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section class="sp-card" aria-labelledby="settings-rules-heading">
      <div class="sp-card-header">
        <div class="sp-card-head-text">
          <h2 id="settings-rules-heading" class="sp-card-title">
            Inbound Routing Rules
          </h2>
          <p class="sp-card-subtitle">
            Automatically mute notifications, mark read, archive, trash, reject, or trigger an
            external Webhook on incoming mail.
          </p>
        </div>
      </div>

      <form class="alias-create-form" onSubmit={handleCreate}>
        <div class="channel-fields">
          <Field name="rule-name">
            <FieldLabel>Rule name</FieldLabel>
            <Input
              type="text"
              placeholder="Forward receipts to automation"
              required
              disabled={creating()}
              value={name()}
              onValueChange={setName}
            />
          </Field>
          <div style={{ display: "grid", "grid-template-columns": "1fr 1fr 2fr", gap: "8px" }}>
            <select
              class="alias-domain-select"
              value={matchField()}
              onChange={(e) => {
                const next = e.currentTarget.value as RuleMatchField;
                setMatchField(next);
                if (next === "is_bulk") {
                  setMatchOperator("equals");
                  if (matchValue() !== "true" && matchValue() !== "false") setMatchValue("true");
                }
              }}
            >
              <option value="from">From</option>
              <option value="domain">Sender domain</option>
              <option value="subject">Subject</option>
              <option value="to">Recipient alias</option>
              <option value="is_bulk">Bulk / Newsletter</option>
            </select>
            <Show
              when={matchField() === "is_bulk"}
              fallback={
                <>
                  <select
                    class="alias-domain-select"
                    value={matchOperator()}
                    onChange={(e) => setMatchOperator(e.currentTarget.value as RuleMatchOperator)}
                  >
                    <option value="contains">contains</option>
                    <option value="equals">equals</option>
                    <option value="ends_with">ends with</option>
                  </select>
                  <Input
                    type="text"
                    placeholder="newsletter@example.com"
                    required
                    disabled={creating()}
                    value={matchValue()}
                    onValueChange={setMatchValue}
                  />
                </>
              }
            >
              <select class="alias-domain-select" value="equals" disabled>
                <option value="equals">is</option>
              </select>
              <select
                class="alias-domain-select"
                value={matchValue() === "false" ? "false" : "true"}
                onChange={(e) => setMatchValue(e.currentTarget.value)}
                disabled={creating()}
              >
                <option value="true">Bulk / Newsletter (headers)</option>
                <option value="false">Personal / Non-bulk</option>
              </select>
            </Show>
          </div>
          <div class="alias-input-row">
            <select
              class="alias-domain-select"
              value={action()}
              onChange={(e) => setAction(e.currentTarget.value as RuleAction)}
            >
              <option value="skip_notify">Skip notifications</option>
              <option value="mark_read">Mark as read (no notify)</option>
              <option value="archive">Move to Archive</option>
              <option value="trash">Move to Trash</option>
              <option value="reject">Reject at SMTP</option>
              <option value="webhook">Trigger Webhook (POST)</option>
            </select>
            <Button type="submit" data-variant="solid" disabled={creating()}>
              <IconPlus />
              {creating() ? "Adding…" : "Add rule"}
            </Button>
          </div>

          <Show when={action() === "webhook"}>
            <Field name="rule-webhook-url">
              <FieldLabel>Webhook HTTPS URL</FieldLabel>
              <Input
                type="url"
                placeholder="https://hooks.example.com/mailworker"
                required
                disabled={creating()}
                value={webhookUrl()}
                onValueChange={setWebhookUrl}
              />
            </Field>
            <Field name="rule-webhook-secret">
              <FieldLabel>HMAC signing secret (optional)</FieldLabel>
              <PasswordInput
                value={webhookSecret()}
                onValueChange={setWebhookSecret}
                autoComplete="off"
                disabled={creating()}
              >
                <PasswordInputControl placeholder="Signed via X-Mailworker-Signature" />
                <PasswordInputToggle aria-label="Show webhook secret">
                  {(state) => (state.visible ? <IconEyeOff /> : <IconEye />)}
                </PasswordInputToggle>
              </PasswordInput>
            </Field>
            <label class="clear-secret-row">
              <Checkbox
                checked={webhookIncludeBody()}
                disabled={creating()}
                onCheckedChange={(next) => setWebhookIncludeBody(next === true)}
              >
                <CheckboxIndicator>
                  <IconCheck />
                </CheckboxIndicator>
              </Checkbox>
              <span>Include full email body (text &amp; HTML) in webhook payload</span>
            </label>
          </Show>
        </div>
      </form>

      <Show when={error()}>
        {(msg) => (
          <div class="alert-error" role="alert">
            {msg()}
          </div>
        )}
      </Show>

      <div class="settings-list-section">
        <h3 class="settings-subheading">Active rules</h3>
        <Show when={loading() && !rules()}>
          <div class="pane-status" role="status">
            Loading rules…
          </div>
        </Show>
        <Show when={rules()}>
          {(loaded) => (
            <ul class="settings-alias-list">
              <For
                each={loaded()}
                fallback={<li class="settings-alias-row">No inbound rules configured yet.</li>}
              >
                {(rule) => (
                  <li class={["settings-alias-row", { "is-disabled": !rule.enabled }]}>
                    <div class="settings-alias-info">
                      <span class="settings-alias-address">{rule.name}</span>
                      <span class="status-badge status-badge-muted">
                        {rule.matchField} {rule.matchOperator} “{rule.matchValue}” → {rule.action}
                        {rule.action === "webhook" && rule.webhookUrl
                          ? ` (${rule.webhookUrl})`
                          : ""}
                      </span>
                    </div>
                    <div class="settings-row-actions">
                      <Show when={rule.action === "webhook" && rule.webhookUrl}>
                        <Button
                          type="button"
                          class="nc-btn-sm"
                          disabled={testingId() !== null}
                          onClick={() => void handleTest(rule)}
                        >
                          <IconPlay />
                          {testingId() === rule.id ? "Testing…" : "Test"}
                        </Button>
                      </Show>
                      <Button
                        type="button"
                        class="nc-btn-sm"
                        disabled={busyId() !== null}
                        onClick={() => void handleToggle(rule)}
                      >
                        {rule.enabled ? "Disable" : "Enable"}
                      </Button>
                      <Button
                        type="button"
                        class="nc-btn-sm"
                        disabled={busyId() !== null}
                        onClick={() => void handleDelete(rule)}
                      >
                        Delete
                      </Button>
                    </div>
                  </li>
                )}
              </For>
            </ul>
          )}
        </Show>
      </div>
    </section>
  );
}
