import { createSignal } from "solid-js";

export type ThemePreference = "system" | "light" | "dark";

const root = document.documentElement;
const initialTheme = root.dataset.theme;
const [themePreference, setPreference] = createSignal<ThemePreference>(
  initialTheme === "light" || initialTheme === "dark" ? initialTheme : "system",
);

export { themePreference };

export function setThemePreference(next: ThemePreference): void {
  if (next === "system") delete root.dataset.theme;
  else root.dataset.theme = next;
  setPreference(next);
  try {
    localStorage.setItem("lithemail.theme", next);
  } catch {
    // The theme still applies for the current page.
  }
}
