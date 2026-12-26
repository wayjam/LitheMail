import { createSignal } from "solid-js";

export type BodyFormatPreference = "html" | "plain";

const STORAGE_KEY = "lithemail.bodyFormat";

function readInitialBodyFormat(): BodyFormatPreference {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "plain" || saved === "html") return saved;
  } catch {
    // Fall back to HTML when storage is unavailable.
  }
  return "html";
}

const [bodyFormatPreference, setBodyFormat] = createSignal<BodyFormatPreference>(
  readInitialBodyFormat(),
);

export { bodyFormatPreference };

export function setBodyFormatPreference(next: BodyFormatPreference): void {
  setBodyFormat(next);
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // The preference still applies for the current page.
  }
}
