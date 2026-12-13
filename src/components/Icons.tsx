import type { JSX } from "@solidjs/web";

function Svg(props: { children: JSX.Element; class?: string }) {
  return (
    <svg
      class={props.class}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  );
}

export function IconMail(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <rect width="20" height="16" x="2" y="4" rx="2" />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </Svg>
  );
}

export function IconInfo(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </Svg>
  );
}

export function IconInbox(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </Svg>
  );
}

export function IconSent(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z" />
      <path d="m21.854 2.147-10.94 10.939" />
    </Svg>
  );
}

export function IconCompose(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
    </Svg>
  );
}

export function IconSettings(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </Svg>
  );
}

export function IconMenu(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M4 6h16" />
      <path d="M4 12h16" />
      <path d="M4 18h16" />
    </Svg>
  );
}

export function IconRefresh(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </Svg>
  );
}

export function IconReply(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <polyline points="9 17 4 12 9 7" />
      <path d="M20 18v-2a4 4 0 0 0-4-4H4" />
    </Svg>
  );
}

export function IconPaperclip(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </Svg>
  );
}

export function IconDownload(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </Svg>
  );
}

export function IconUpload(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </Svg>
  );
}

export function IconClose(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Svg>
  );
}

export function IconBack(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="m15 18-6-6 6-6" />
    </Svg>
  );
}

export function IconLogout(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </Svg>
  );
}

export function IconEye(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </Svg>
  );
}

export function IconEyeOff(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
      <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
      <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
      <path d="m2 2 20 20" />
    </Svg>
  );
}

export function IconCopy(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </Svg>
  );
}

export function IconCheck(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M20 6 9 17l-5-5" />
    </Svg>
  );
}

export function IconShield(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
    </Svg>
  );
}

export function IconPlus(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </Svg>
  );
}

export function IconFileCode(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z" />
      <path d="M14 2v4a2 2 0 0 0 2 2h4" />
      <path d="m10 13-2 2 2 2" />
      <path d="m14 17 2-2-2-2" />
    </Svg>
  );
}

export function IconLink(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </Svg>
  );
}

export function IconBell(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M10.268 21a2 2 0 0 0 3.464 0" />
      <path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326" />
    </Svg>
  );
}

export function IconAtSign(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <circle cx="12" cy="12" r="4" />
      <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" />
    </Svg>
  );
}

export function IconChevronDown(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  );
}

export function IconArchive(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <rect width="20" height="5" x="2" y="3" rx="1" />
      <path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" />
      <path d="M10 12h4" />
    </Svg>
  );
}

export function IconTrash(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <line x1="10" x2="10" y1="11" y2="17" />
      <line x1="14" x2="14" y1="11" y2="17" />
    </Svg>
  );
}

export function IconRestore(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M3 7v6h6" />
      <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
    </Svg>
  );
}

export function IconSearch(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </Svg>
  );
}

export function IconWebhook(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <circle cx="12" cy="5" r="2.5" />
      <circle cx="5.5" cy="17" r="2.5" />
      <circle cx="18.5" cy="17" r="2.5" />
      <path d="M10.7 7.2 6.8 14.8" />
      <path d="m13.3 7.2 3.9 7.6" />
      <path d="M8 17h8" />
    </Svg>
  );
}

export function IconTerminal(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="m7 10 3 2.5L7 15" />
      <path d="M13 15h4" />
    </Svg>
  );
}

export function IconPlay(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <polygon points="6 4 20 12 6 20 6 4" />
    </Svg>
  );
}

export function IconChevronUp(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="m18 15-6-6-6 6" />
    </Svg>
  );
}

export function IconCheckCircle(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <circle cx="12" cy="12" r="9" />
      <path d="m9 12 2 2 4-4" />
    </Svg>
  );
}

export function IconClock(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Svg>
  );
}

export function IconXCircle(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <circle cx="12" cy="12" r="9" />
      <path d="m15 9-6 6" />
      <path d="m9 9 6 6" />
    </Svg>
  );
}

export function IconHelpCircle(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 0 1 4.8.9c0 1.6-2.3 2.1-2.3 3.3" />
      <path d="M12 17.2h.01" />
    </Svg>
  );
}

export function IconSlashCircle(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <circle cx="12" cy="12" r="9" />
      <path d="m5.7 5.7 12.6 12.6" />
    </Svg>
  );
}

export function IconChannels(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M2 12h4l3-7 4 14 3-7h6" />
    </Svg>
  );
}

export function IconBrand(props: { class?: string }) {
  return (
    <svg class={props.class} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="var(--accent-primary)" />
      <path
        fill="var(--accent-primary-fg)"
        d="M5.6 8.2H24.6C25.0 8.2 25.2 8.7 24.9 9.0L14.4 19.5C14.1 19.8 13.7 19.9 13.3 19.9H11.4C9.8 19.9 8.5 18.8 8.0 17.3L7.2 15.1C7.1 14.7 7.4 14.3 7.8 14.3H15.2L16.8 12.6H7.2C6.4 12.6 5.7 12.0 5.5 11.2L5.1 9.0C5.0 8.6 5.2 8.2 5.6 8.2Z"
      />
      <path
        fill="var(--accent-primary-fg)"
        d="M26.2 10.1V21.9C26.2 22.4 25.6 22.6 25.3 22.3L19.8 16.8C19.4 16.4 19.4 15.6 19.8 15.2L25.3 9.7C25.6 9.4 26.2 9.6 26.2 10.1Z"
      />
      <path
        fill="var(--accent-primary-fg)"
        d="M18.0 17.8C18.2 17.6 18.6 17.6 18.8 17.8L24.5 23.5C24.8 23.8 24.6 24.2 24.2 24.2H12.4C12.0 24.2 11.8 23.8 12.1 23.5L18.0 17.8Z"
      />
    </svg>
  );
}
