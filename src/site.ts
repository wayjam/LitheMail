import { createSignal } from "solid-js";

export const DEFAULT_SITE_NAME = "LitheMail";

function readInitialSiteName(): string {
  if (typeof document !== "undefined") {
    const title = document.title.trim();
    if (title && !title.includes(" · ")) return title;
  }
  return DEFAULT_SITE_NAME;
}

const [siteName, setSiteNameSignal] = createSignal<string>(readInitialSiteName());

export { siteName };

export function setSiteName(next?: string | null): void {
  const trimmed = next?.trim();
  if (trimmed) setSiteNameSignal(trimmed);
}
