import type { ThemePreference } from "./theme";

function createCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function buildSandboxCsp(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'unsafe-inline'",
    "img-src data:",
    "font-src 'none'",
    "connect-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}

const SANDBOX_STYLE = `
  html, body {
    margin: 0;
    padding: 0;
    overflow-x: auto;
    overflow-y: hidden;
    background: light-dark(#fcfcfa, #171715);
    color: light-dark(#181816, #f2f1ec);
    font-family: "Geist Variable", "Geist", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Segoe UI", Roboto, sans-serif;
    font-size: 15px;
    font-weight: 400;
    line-height: 1.65;
    letter-spacing: -0.011em;
    font-kerning: normal;
    text-autospace: normal;
    overflow-wrap: anywhere;
    word-break: break-word;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
  }
  body {
    padding: 16px 20px 24px;
  }
  h1, h2, h3, h4 {
    line-height: 1.3;
    letter-spacing: -0.02em;
    text-wrap: balance;
  }
  p, li, blockquote {
    text-wrap: pretty;
  }
  img {
    max-width: 100%;
    height: auto;
  }
  pre, code {
    font-family: "Geist Mono Variable", "Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 0.875em;
    white-space: pre-wrap;
  }
  pre code {
    font-size: 1em;
  }
  table {
    max-width: 100%;
  }
  a {
    color: light-dark(#1e5aa8, #5b9bd5);
    text-underline-offset: 2px;
  }
  blockquote {
    margin: 0.75em 0;
    padding-left: 12px;
    border-left: 2px solid light-dark(rgba(24, 24, 22, 0.16), rgba(255, 253, 248, 0.16));
    color: light-dark(#5c5b57, #a8a69e);
  }
`;

const STRIPPED_TAGS =
  "script, noscript, iframe, frame, frameset, object, embed, applet, base, link, meta, audio, video, source, track, template, title";

const REMOTE_CSS_PATTERN = /@import\b[^;]*;?|url\(\s*(['"]?)(?!data:)[^)]*\1\s*\)/gi;

function isSafeHref(raw: string): boolean {
  const value = raw.trim();
  if (!value) return false;
  if (value.startsWith("#")) return true;
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

export function buildSandboxedHtmlDocument(rawHtml: string, theme: ThemePreference): string {
  // Detached <template> parses into an inert DocumentFragment so remote images/frames never load during parse.
  const template = document.createElement("template");
  template.innerHTML = rawHtml;

  for (const el of template.content.querySelectorAll(STRIPPED_TAGS)) {
    el.remove();
  }

  const extraStyles: string[] = [];
  for (const styleEl of template.content.querySelectorAll("style")) {
    const cleaned = (styleEl.textContent ?? "")
      .replace(REMOTE_CSS_PATTERN, "")
      .replace(/<\/style/gi, "<\\/style");
    if (cleaned.trim()) extraStyles.push(`<style>${cleaned}</style>`);
    styleEl.remove();
  }

  // Preserve contrast for messages that bring their own text or background colors.
  const hasAuthorStyles =
    extraStyles.length > 0 ||
    Boolean(template.content.querySelector("[style], [bgcolor], [color]"));
  for (const el of template.content.querySelectorAll("*")) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (
        name.startsWith("on") ||
        name === "srcset" ||
        name === "srcdoc" ||
        name === "ping" ||
        name === "formaction" ||
        name === "action" ||
        name === "background" ||
        name === "poster" ||
        name === "xlink:href"
      ) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "style") {
        el.setAttribute("style", attr.value.replace(REMOTE_CSS_PATTERN, ""));
        continue;
      }
      if (name === "src" && !attr.value.trim().toLowerCase().startsWith("data:")) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "href") {
        if (el.tagName === "A" && isSafeHref(attr.value)) {
          el.setAttribute("target", "_blank");
          el.setAttribute("rel", "noopener noreferrer");
        } else {
          el.removeAttribute(attr.name);
        }
      }
    }
  }

  const colorScheme =
    hasAuthorStyles || theme === "light"
      ? "only light"
      : theme === "dark"
        ? "only dark"
        : "light dark";

  const nonce = createCspNonce();
  const resizeScript = `<script nonce="${nonce}">(function(){var last=0;function report(){var b=document.body,d=document.documentElement;var h=Math.ceil(Math.max(b?b.scrollHeight:0,d?d.scrollHeight:0,b?b.offsetHeight:0));if(h>0&&h!==last){last=h;window.parent.postMessage({type:"lithemail:resize",height:h},"*");}}var raf=0;function schedule(){if(raf)cancelAnimationFrame(raf);raf=requestAnimationFrame(report);}if(typeof ResizeObserver!=="undefined"){var ro=new ResizeObserver(schedule);if(document.documentElement)ro.observe(document.documentElement);if(document.body)ro.observe(document.body);}window.addEventListener("load",schedule);schedule();setTimeout(report,50);setTimeout(report,250);})();</script>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${buildSandboxCsp(nonce)}" />
<meta name="referrer" content="no-referrer" />
<style>:root { color-scheme: ${colorScheme}; }${SANDBOX_STYLE}</style>
${extraStyles.join("\n")}
</head>
<body>${template.innerHTML}${resizeScript}</body>
</html>`;
}
