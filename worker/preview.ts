const MAX_TEXT_SCAN = 4096;
const MAX_HTML_SCAN = 131_072;
const MAX_PREVIEW_LENGTH = 240;

const ZERO_WIDTH_PATTERN =
  /\u034f|[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

const NON_CONTENT_BLOCK_PATTERN =
  /<(head|style|script|noscript|template|svg|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

const UNCLOSED_NON_CONTENT_PATTERN =
  /<(head|style|script|noscript|template|svg|title)\b[^>]*>[\s\S]*$/i;

const BLOCK_TAG_PATTERN =
  /<\/?(?:address|article|aside|blockquote|br|caption|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi;

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  zwnj: "",
  zwj: "",
  lrm: "",
  rlm: "",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
};

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        return code === 160 ? " " : String.fromCodePoint(code);
      }
      return match;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        return code === 160 ? " " : String.fromCodePoint(code);
      }
      return match;
    }
    const lower = entity.toLowerCase();
    return lower in NAMED_ENTITIES ? NAMED_ENTITIES[lower] : match;
  });
}

function normalizeWhitespace(input: string): string {
  return input.replace(ZERO_WIDTH_PATTERN, "").replace(/\s+/g, " ").trim();
}

function htmlToPreviewText(html: string): string {
  const cleaned = html
    .slice(0, MAX_HTML_SCAN)
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<!--[\s\S]*$/, " ")
    .replace(NON_CONTENT_BLOCK_PATTERN, " ")
    .replace(UNCLOSED_NON_CONTENT_PATTERN, " ")
    .replace(BLOCK_TAG_PATTERN, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/<[^>]*$/, "");

  return normalizeWhitespace(decodeHtmlEntities(cleaned));
}

export function previewOf({ text, html }: { text: string; html: string }): string {
  const plain = normalizeWhitespace(text.trimStart().slice(0, MAX_TEXT_SCAN));
  const excerpt = plain || htmlToPreviewText(html);
  return excerpt.slice(0, MAX_PREVIEW_LENGTH);
}
