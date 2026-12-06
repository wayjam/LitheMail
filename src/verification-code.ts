const CODE_LABEL = String.raw`(?:\b(?:(?:verification|authentication|security|sign[ -]?in|log[ -]?in|confirmation|one[ -]time)(?:\s+(?:password|passcode|code))|passcode|OTP)\b|验证码|驗證碼|校验码|認証コード|確認コード)`;
const CODE_TOKEN = String.raw`(?<![\w-])([A-Z0-9-]{4,12})(?![\w-])`;
const CODE_AFTER_LABEL = new RegExp(
  String.raw`${CODE_LABEL}\s*(?:is\b|为|為|是)?\s*(?:[:：=]\s*)?["'\x60\x28\x5b【]?${CODE_TOKEN}`,
  "giu",
);
const CODE_BEFORE_LABEL = new RegExp(
  String.raw`${CODE_TOKEN}(?:\s+(?:is\s+)?(?:your\s+(?:[\w.-]+\s+){0,3})?|\s*(?:是|為|为)(?:您的|你的)?)${CODE_LABEL}`,
  "giu",
);
const HAS_CODE_LABEL = new RegExp(CODE_LABEL, "iu");
const STANDALONE_CODE = /^([A-Z0-9-]{4,12})[.!。]?$/;
const SCAN_LENGTH = 24_000;

function validCode(token: string): boolean {
  return (
    /^\d{4,8}$/.test(token) ||
    /^[A-Z]-\d{4,8}$/.test(token) ||
    /^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{4,10}$/.test(token)
  );
}

function currentText(text: string): string {
  return text
    .slice(0, SCAN_LENGTH)
    .normalize("NFKC")
    .split(
      /^\s*(?:On .{1,200} wrote:|-{2,}\s*(?:Original|Forwarded) Message\s*-{2,}|Begin forwarded message:)\s*$/im,
      1,
    )[0]
    .replace(/^\s*>[^\n]*$/gm, "");
}

function htmlText(html: string): string {
  // Template contents stay inert while reading visible text from the email.
  const template = document.createElement("template");
  template.innerHTML = html.slice(0, SCAN_LENGTH * 4);
  const content = template.content;
  for (const node of content.querySelectorAll(
    'head, script, style, noscript, template, iframe, object, svg, blockquote, [hidden], [aria-hidden="true"]',
  ))
    node.remove();
  for (const node of content.querySelectorAll(
    "br, div, p, h1, h2, h3, li, pre, section, tr, td, th",
  )) {
    node.before("\n");
    node.after("\n");
  }
  return content.textContent ?? "";
}

function labeledCodes(text: string): Set<string> {
  const codes = new Set<string>();
  for (const pattern of [CODE_AFTER_LABEL, CODE_BEFORE_LABEL]) {
    for (const [, token] of text.matchAll(pattern)) {
      if (validCode(token)) codes.add(token);
    }
  }
  return codes;
}

function bodyCodes(body: string, title: string): Set<string> {
  const codes = labeledCodes(body);
  if (codes.size > 0) return codes;

  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const titleHasLabel = HAS_CODE_LABEL.test(title);
  for (const [index, line] of lines.entries()) {
    const token = STANDALONE_CODE.exec(line)?.[1];
    if (
      token &&
      validCode(token) &&
      (HAS_CODE_LABEL.test(lines[index - 1] ?? "") || (index < 4 && titleHasLabel))
    )
      codes.add(token);
  }
  return codes;
}

export function findVerificationCode(
  subject: string,
  text: string | null,
  html: string | null,
): string | null {
  const title = currentText(subject);
  const subjectCodes = labeledCodes(title);
  let codes = bodyCodes(currentText(text ?? ""), title);
  if (codes.size === 0 && html) codes = bodyCodes(currentText(htmlText(html)), title);
  for (const token of subjectCodes) codes.add(token);
  return codes.size === 1 ? (codes.values().next().value ?? null) : null;
}
