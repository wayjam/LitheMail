# Mailworker Design System (`DESIGN.md`)

> Light / Dark dual-theme design specification for Mailworker, built around calibrated mineral neutrals, hairline borders, ultra-restrained elevation, and keyboard-first clarity.

---

## 1. Design Direction & Principles

Mailworker is a private, invitation-only webmail client with mandatory 2FA and multi-alias management. The interface prioritizes quiet, high-signal reading and rapid triage:

1. **Mineral Monochrome**: Avoid harsh pure black/white glare and muddy warm beige. Use architecturally calibrated mineral neutrals (Light: limestone `#f3f2ef`, chalk white `#fcfcfa`, basalt `#181816`; Dark: volcanic basalt `#111110`, smoked slate `#171715`, frost bone `#f2f1ec`). Over 95% of the interface stays achromatic; color is reserved strictly for semantic signals (fjord blue unread/focus, green/amber/red status) and never for decoration.
2. **Ultra-Restrained Shadows**: Establish hierarchy primarily through **tonal surface steps and `1px` translucent hairlines**. Standard controls, mobile lists, verification code bars, and pinned footers use **zero blur shadow**. Desktop framed reading sheets and active list cards allow only a barely perceptible `0 1px 2px` hairline shadow and a `1px` top inner sheen in Dark Mode.
3. **Framed Editorial Workspace**: On desktop, an outer mineral shell frames an inset rounded reading sheet, while the selected message floats as an inset rounded card. Message bodies render with generous editorial line height and calm margins.
4. **High Signal-to-Noise**: Eliminate colorful circular initial avatars, boxed toolbar icons, decorative sidebar illustrations, colored icon tiles, and stacked 4-tier mobile headers so senders, subjects, timestamps, verification codes, and message content remain the clear focal point.
5. **Dual Theme Parity & Keyboard First**: `system` / `light` / `dark` themes are first-class citizens via `localStorage("mailworker.theme")`, `:root[data-theme]`, and CSS `light-dark()`. High-frequency actions provide clear focus rings, keyboard shortcut hints, and crisp `120ms–150ms` feedback.

---

## 2. Color System & Design Tokens

Implemented using CSS `color-scheme: light dark` and `light-dark(light, dark)` for flash-free theme switching.

### 2.1 Mineral Surface & Neutral Scale

| Token | Light (Limestone / Chalk) | Dark (Basalt / Smoked Slate) | Role |
| :--- | :--- | :--- | :--- |
| `--bg-shell` | `#f3f2ef` | `#111110` | Desktop outer frame, sidebar, desktop list column, auth backdrop |
| `--bg-canvas` | `#fcfcfa` | `#171715` | Desktop framed reading sheet, mobile canvas, settings content surface |
| `--bg-surface` | `#ffffff` | `#1f1f1c` | Active list card, search input, dialogs, popovers, secondary buttons |
| `--bg-recessed` | `#f6f5f2` | `#121211` | Verification code bar, TOTP secret box, recovery codes, code wells |
| `--bg-hover` | `#eae8e3` | `#1b1b19` | Navigation items, unselected rows, borderless ghost icon hover |
| `--bg-selected` | `#e6e4de` | `#232320` | Active folder or alias in sidebar |
| `--bg-active` | `#dfddd6` | `#2b2b27` | Pressed (`:active`) control fill |
| `--fg-primary` | `#181816` | `#f2f1ec` | Headings, body copy, unread sender/subject, primary icons |
| `--fg-secondary` | `#5c5b57` | `#a8a69e` | Read sender names, descriptions, labels, inactive nav items |
| `--fg-muted` | `#8a8882` | `#7c7a74` | Timestamps, previews, email addresses, placeholders, default icons |
| `--fg-disabled` | `#b5b3ac` | `#52504c` | Disabled text and icons |
| `--border-hairline` | `rgba(24, 24, 22, 0.07)` | `rgba(255, 253, 248, 0.07)` | Pane dividers, list hairlines, framed sheet outline |
| `--border-default` | `rgba(24, 24, 22, 0.13)` | `rgba(255, 253, 248, 0.13)` | Inputs, secondary buttons, token bars, settings sections |
| `--border-strong` | `rgba(24, 24, 22, 0.24)` | `rgba(255, 253, 248, 0.24)` | Hovered input/button borders, emphasized dividers |
| `--specular-top` | `transparent` | `rgba(255, 253, 248, 0.05)` | Subtle `1px` top inner highlight on elevated dark surfaces |

### 2.2 Interactive & Signal Palette

| Token | Light | Dark | Role |
| :--- | :--- | :--- | :--- |
| `--accent-primary` | `#181816` | `#ecebe6` | Sole primary CTA fill (Compose, Send, Reply, Sign in, Save) |
| `--accent-primary-fg` | `#fcfcfa` | `#141413` | Primary CTA foreground text and icons |
| `--accent-primary-hover` | `#2c2c28` | `#ffffff` | Primary CTA hover fill |
| `--signal-fjord` | `#1e5aa8` | `#5b9bd5` | Desaturated fjord/glacier blue: `6px` unread dot, focus ring, links |
| `--signal-fjord-subtle` | `#eef4fb` | `#142333` | Active Unread filter tint, restrained informational banners |
| `--signal-green` | `#1f6f43` | `#4fa873` | Delivered (`Sent`), enabled channel dot, copy confirmation |
| `--signal-green-subtle` | `#eef7f1` | `#12261b` | Subtle success badge tint |
| `--signal-amber` | `#9a5b13` | `#d99b43` | Retrying delivery status, security warnings |
| `--signal-amber-subtle` | `#fdf5ea` | `#291f10` | Subtle warning badge tint |
| `--signal-red` | `#c43832` | `#e26b64` | Destructive actions, validation errors, failed deliveries |
| `--signal-red-subtle` | `#fdf1f0` | `#2c1616` | Error alert surface |
| `--overlay-backdrop` | `rgba(24, 24, 22, 0.28)` | `rgba(0, 0, 0, 0.64)` | Modal and mobile drawer backdrop |

### 2.3 CSS Custom Properties Baseline

```css
:root {
  color-scheme: light dark;

  /* Mineral Surfaces */
  --bg-shell: light-dark(#f3f2ef, #111110);
  --bg-canvas: light-dark(#fcfcfa, #171715);
  --bg-surface: light-dark(#ffffff, #1f1f1c);
  --bg-recessed: light-dark(#f6f5f2, #121211);
  --bg-hover: light-dark(#eae8e3, #1b1b19);
  --bg-selected: light-dark(#e6e4de, #232320);
  --bg-active: light-dark(#dfddd6, #2b2b27);

  /* Foregrounds */
  --fg-primary: light-dark(#181816, #f2f1ec);
  --fg-secondary: light-dark(#5c5b57, #a8a69e);
  --fg-muted: light-dark(#8a8882, #7c7a74);
  --fg-disabled: light-dark(#b5b3ac, #52504c);

  /* Hairlines & Specular */
  --border-hairline: light-dark(rgba(24, 24, 22, 0.07), rgba(255, 253, 248, 0.07));
  --border-default: light-dark(rgba(24, 24, 22, 0.13), rgba(255, 253, 248, 0.13));
  --border-strong: light-dark(rgba(24, 24, 22, 0.24), rgba(255, 253, 248, 0.24));
  --specular-top: light-dark(transparent, rgba(255, 253, 248, 0.05));

  /* Primary & Signals */
  --accent-primary: light-dark(#181816, #ecebe6);
  --accent-primary-fg: light-dark(#fcfcfa, #141413);
  --accent-primary-hover: light-dark(#2c2c28, #ffffff);

  --signal-fjord: light-dark(#1e5aa8, #5b9bd5);
  --signal-fjord-subtle: light-dark(#eef4fb, #142333);
  --signal-green: light-dark(#1f6f43, #4fa873);
  --signal-green-subtle: light-dark(#eef7f1, #12261b);
  --signal-amber: light-dark(#9a5b13, #d99b43);
  --signal-amber-subtle: light-dark(#fdf5ea, #291f10);
  --signal-red: light-dark(#c43832, #e26b64);
  --signal-red-subtle: light-dark(#fdf1f0, #2c1616);

  /* Ultra-Restrained Elevation */
  --shadow-hairline: 0 1px 2px light-dark(rgba(24, 24, 22, 0.04), rgba(0, 0, 0, 0.24)),
    inset 0 1px 0 var(--specular-top);
  --shadow-popover: 0 0 0 1px var(--border-default),
    0 8px 20px -4px light-dark(rgba(24, 24, 22, 0.08), rgba(0, 0, 0, 0.48));
  --focus-ring: 0 0 0 2px var(--bg-canvas), 0 0 0 4px var(--signal-fjord);

  /* Geometry */
  --radius-sm: 4px;
  --radius-md: 6px;
  --radius-lg: 8px;
  --radius-sheet: 10px;
}

:root[data-theme="light"] { color-scheme: only light; }
:root[data-theme="dark"] { color-scheme: only dark; }
```

### 2.4 Sandboxed HTML Email Palette (`src/sandbox.ts`)

- **Plain-text & unstyled HTML mail**: Follows `--bg-canvas` and `--fg-primary` (Light `#fcfcfa` / `#181816`, Dark `#171715` / `#f2f1ec`) with `--signal-fjord` links and a `2px` neutral blockquote border.
- **Author-styled HTML mail**: Forces `color-scheme: only light` in Dark Mode inside a bounded light container with a `1px solid var(--border-hairline)` frame to preserve contrast and prevent broken dark-mode inversions.

---

## 3. Typography & Hierarchy

### 3.1 Font Stack & Rendering

- **Sans**: `"Geist Variable", "Geist", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Segoe UI", Roboto, sans-serif` (self-hosted via `@fontsource-variable/geist`)
- **Mono**: `"Geist Mono Variable", "Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace` (self-hosted via `@fontsource-variable/geist-mono`)
- **Inline Mono Optical Scaling**: Scale embedded monospace text (`.mono`, `code`, `pre`) to `0.875em` (with `pre code { font-size: 1em }`) so wide monospace glyphs match the visual weight and x-height of proportional body text.
- **Mixed CJK & Rendering Polish**: Enable `font-kerning: normal`, `text-autospace: normal` (automatic quarter-em CJK/Latin spacing), `-webkit-font-smoothing: antialiased`, and `-moz-osx-font-smoothing: grayscale`.

### 3.2 Strict Three-Weight System

Restrict weights strictly to `400`, `500`, and `600` (never use `300` light body text or non-standard weights like `450` / `550` / `620` / `700`):

- **`400` (Regular)**: Body copy, plain-text messages, previews, input values, helper copy.
- **`500` (Medium)**: Buttons, navigation items, form labels, read senders, filters.
- **`600` (Semibold)**: Page titles, message subjects in reader, unread senders and unread subjects, active alias selection.

### 3.3 Type Scale, Tracking & Line Wrapping

| Role | Size | Line Height | Weight | Tracking | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Reader Subject / Auth H1 | `20px` (`1.25rem`) | `1.28` | `600` | `-0.025em` | Tight editorial heading (`19px` on mobile), `text-wrap: balance` |
| Pane / Settings Title | `15px–16px` | `1.3` | `600` | `-0.015em` | List header and settings view title, `text-wrap: balance` |
| Section Heading | `14px` (`0.875rem`) | `1.4` | `600` | `-0.01em` | Settings section heading, `text-wrap: balance` |
| Body / Plain Email | `15px` (`0.9375rem`) | `1.65` | `400` | `-0.011em` | Reading measure `max-width: 65ch`, `text-wrap: pretty` |
| UI Control / List Row | `13px–14px` | `1.4–1.5` | `400` / `500` / `600` | `-0.006em` | Keep `overflow: hidden` rows at `line-height >= 1.35` to avoid clipping descenders |
| Meta / Mono / Badge | `12px` (`0.75rem`) | `1.35` | `400` / `500` | `0` | Timestamps, addresses, aliases, sizes, table headers |
| Uppercase Micro-Label | `11px` (`0.6875rem`) | `1.35` | `500` | `0.085em` | Section headers and verification code labels |
| Verification Code / TOTP | `18px–20px` | `1.2` | `600` | `0.12em` | Always `Geist Mono` + `tabular-nums` |

> **Tabular Numerics Rule**: Apply `font-variant-numeric: tabular-nums` to all unread counts, timestamps, attachment sizes, delivery logs, verification codes, TOTP secrets, and recovery codes.

---

## 4. Geometry, Spacing & Elevation

- **Spacing Grid**: `4px` base unit (`4 / 8 / 12 / 16 / 20 / 24 / 32`).
- **Restrained Radii**:
  - Buttons, inputs, search bars, nav items, verification code bar, mobile compose button: `6px` (`--radius-md`).
  - Desktop selected message card, settings sections, popovers: `8px` (`--radius-lg`).
  - Desktop framed reading sheet, Compose dialog, Auth card: `10px` (`--radius-sheet`).
  - Badges and `<kbd>` hints: `4px` (`--radius-sm`).
  - `999px` is restricted strictly to `6px` status/unread dots and the tiny `Unread` switch track.
- **Shadow Discipline**:
  - Mobile list, verification code bar, attachments, settings cards, pinned mobile footer: `box-shadow: none`.
  - Desktop framed reading sheet & selected list card: `--shadow-hairline` only (`0 1px 2px`, zero diffused halo).
  - Modals, Select popovers, and Toasts: `--shadow-popover`.
- **Control Baselines**:
  - Shared top bar alignment baseline: `48px` (`3rem`).
  - Desktop controls: `32px` standard height, `28px × 28px` borderless ghost icons; mobile touch targets `≥ 36px × 36px`.

---

## 5. Layout Architecture

### 5.1 Desktop Framed Three-Pane Workspace (`≥ 1200px`)

```text
+--------------------+-----------------------------+---------------------------------------------+
| Sidebar (216px)    | Message List (336px)        |  +---------------------------------------+  |
| --bg-shell         | --bg-shell                  |  | Framed Reading Sheet (--bg-canvas)    |  |
|                    |                             |  | 10px radius · 1px hairline · micro-sh |  |
| [M] Mailworker     | Inbox        Unread ◯  ↻    |  |---------------------------------------|  |
|     mail.domain    |                             |  | Reply               Archive Trash ... |  |
|                    | [ Search subject...     / ] |  |---------------------------------------|  |
| [ Compose      C ] |                             |  |                                       |  |
|                    | +-------------------------+ |  |  Your sign-in verification code       |  |
|  Inbox         12  | | GitHub            14:32 | |  |  GitHub <noreply@...>   Today, 14:32  |  |
|  Sent              | | Your sign-in verific... | |  |  To: dev@domain.dev      Plain | HTML |  |
|  Archive           | +-------------------------+ |  |                                       |  |
|  Trash             |                             |  |  +---------------------------------+  |  |
|                    | ● Linear            13:18   |  |  | VERIFICATION CODE  482 910 [Copy] |  |  |
| ALIASES     Manage |   Subject line truncated    |  |  +---------------------------------+  |  |
| All addresses      |   Single-line preview…      |  |                                       |  |
| me@domain [Default]|                             |  |  Plain text or sandboxed HTML body    |  |
| dev@domain.dev     | ● Stripe            11:05   |  |  (centered, max-width: 720px)         |  |
|                    |   Subject line truncated    |  |                                       |  |
| Settings · Sign out|   Single-line preview…      |  |  [ login-audit.pdf · 24 KB        ↓ ] |  |
+--------------------+-----------------------------+  +---------------------------------------+  |
```

- **Breakpoints**:
  - `≥ 1440px`: `224px | 356px | minmax(0, 1fr)`
  - `1200px – 1439px`: `216px | 336px | minmax(0, 1fr)`
  - `900px – 1199px`: `200px | 296px | minmax(0, 1fr)`
  - `680px – 899px`: Drawer sidebar + `296px | minmax(0, 1fr)` two-pane layout.
  - `< 680px`: Single-pane mobile layout switching between list and reader.

### 5.2 Sidebar (`MailboxNav`)

- Seamless `--bg-shell` background with a `1px solid var(--border-hairline)` right divider.
- **Brand header**: Monochrome `1.5px` envelope icon + `Mailworker` (`14px / 600`) + monospace domain (`11px / --fg-muted`). No decorative colored dots.
- **Compose button**: Full-width `34px` high, `6px` radius solid `--accent-primary` button with a subtle `<kbd>C</kbd>` hint.
- **Folders**: `32px` rows, `6px` radius, `15px` monochrome line icons, `--bg-selected` active state, right-aligned tabular unread counts without colored pills.
- **Aliases**: Uppercase `11px` monospace section header with `Manage` action; `28px` monospace rows; minimal `1px` bordered `4px` badges for `Default` / `Disabled`.
- **Footer**: Quiet inline `Settings · Sign out` actions separated by a single top hairline.

### 5.3 Message List (`MessageList`)

- **No circular avatars**: Maximizes horizontal room and preserves monochrome clarity.
- **Header & Search**: Single-row `48px` header (folder title, optional alias subtitle, `Unread` switch toggle, borderless refresh icon) above a recessed `32px` `--bg-surface` search input with `/` shortcut hint.
- **Desktop Rows**: Selected row renders as an inset `8px`-radius `--bg-surface` card (`1px solid var(--border-hairline)` + `--shadow-hairline`); unselected rows stay transparent with inset hairline dividers, a `6px` fjord-blue unread dot, and 3 clean lines (sender + right-aligned tabular time, single-line subject, single-line muted preview).

### 5.4 Message Reader (`MessageReader`)

- **Framed Sheet**: Inset `8px 8px 8px 0` inside `--bg-shell` with `--bg-canvas`, `10px` radius, `1px solid var(--border-hairline)`, and `--shadow-hairline`.
- **Borderless Ghost Toolbar (`48px`)**: Left holds `Reply` (`28px` compact button on desktop, back arrow on mobile); right holds completely unboxed `28px × 28px` ghost icon buttons (Mark unread, Restore, Archive, Trash, Copy link, Download `.eml`) with shortcut tooltips. No bottom reply bar on desktop.
- **Slow-Load Indicator**: Preserves current message body while switching and displays a `2px` `--signal-fjord` top progress line.
- **Header, Token Bar & Attachments**: Centered `max-width: 720px` reading column; recessed `--bg-recessed` verification code bar (`1px solid var(--border-default)`, zero shadow, uppercase mono label, tabular code, flat `Copy` button); compact `40px` monochrome single-line attachment rows.

### 5.5 Compact Mobile Layout (`< 680px`)

Edge-to-edge flat `--bg-canvas` with **zero shadows** and `1px` hairline dividers, compressing the header to **2 tiers**:

1. **Inbox View**:
   - **Tier 1 (`48px`)**: Drawer menu button + folder title + subtle tabular unread badge on left; borderless search toggle + `34px × 34px` `6px`-radius solid Compose icon button on right.
   - **Tier 2 (`38px`)**: Borderless compact alias `<select>` on left; `Unread` switch toggle and refresh icon on right. Folder switching lives in the slide-over Drawer.
   - **Flat Rows**: Zero card borders or shadows, separated by `1px` hairlines with `6px` fjord-blue unread dots.
2. **Reader View (Full-Screen)**:
   - Top `48px` bar with back arrow and borderless ghost action icons; flat recessed verification code and attachment bars; pinned bottom `Reply` bar (`1px` top hairline, safe-area padding, full-width `40px` `6px`-radius solid button, zero shadow).

### 5.6 Compose, Settings & Auth

- **Compose (`ComposeDialog`)**: Centered `640px` modal (`10px` radius, `--bg-surface`, `--shadow-popover`, full-screen `< 640px`) with `48px` header, hairline-divided From/To/Subject rows, `4px` monospace recipient chips, and a single-row footer (`Attach` + limit note on left, `6px` solid `Send` with `⌘/Ctrl + Enter` on right).
- **Settings (`SettingsDialog`)**: `200px` `--bg-shell` flat navigation + `--bg-canvas` content column (`max-width: 760px`). Zero decorative illustrations, zero colored icon boxes, zero full-green channel row fills—status is communicated cleanly via `6px` semantic dots and flat `8px` hairline-bordered sections.
- **Auth (`AuthView`)**: Centered `380px` `--bg-canvas` card (`10px` radius, `--shadow-hairline`) on `--bg-shell` with a monochrome mark, `6px` segmented `Sign in / Join with invite` control, and full-width `36px` `6px`-radius primary button.

---

## 6. UI Details, Accessibility & Micro-interactions

- **Focus & Keyboard**: Every interactive element exposes a visible `:focus-visible` ring (`--signal-fjord`). All icon-only buttons include `aria-label` and shortcut-aware `title` attributes.
- **Motion Restraint**: Transition only `background-color`, `border-color`, `color`, and `opacity` at `120ms–150ms cubic-bezier(0.2, 0, 0, 1)`. Never use `transition: all`, `500ms` transitions, or hover `scale()`/`translateY()` bounce effects. Always honor `prefers-reduced-motion: reduce`.
- **Forms & Copy**: Never block paste in forms (invitation tokens, TOTP codes, passwords). Use explicit verb labels (`Send`, `Copy`, `Save channel`), real ellipses (`…`), and spaces between numbers and units (`10 MB`, `24 KB`).

---

## 7. Anti AI-Slop Checklist

| Anti-Pattern (NEVER) | Mailworker Standard (ALWAYS) |
| :--- | :--- |
| Warm beige + olive + sky blue + mint pastel mashups, or harsh pure `#000`/`#fff` | Calibrated mineral monochrome (`#f3f2ef/#fcfcfa/#181816` light, `#111110/#171715/#f2f1ec` dark) + fjord blue signal |
| Diffused drop shadows, colored glows, hover lift shadows | Zero shadows on mobile & recessed bars; razor-subtle `0 1px 2px` hairline shadow on desktop framed sheet & selected card |
| 5-color pastel circular initial avatars in lists and reader | No avatars; rely on `6px` fjord-blue unread dots, clear weight contrast, and calm spacing |
| `border-radius: 999px` pills everywhere & boxed circular toolbar icons | Unified `6px / 8px / 10px` radius scale; completely borderless ghost toolbar icons |
| `font-weight: 300` thin body copy & non-standard weights (`450`/`550`/`620`) | Strict three-weight hierarchy: `400` body, `500` controls, `600` headings & unread items |
| Decorative sidebar SVG illustrations, brand dots, colored icon boxes, nested cards | Pure `1.5px` monochrome line icons and flat `1px` hairline-bordered sections |
| Full-bleed green/blue status cards (verification codes, enabled channels) | Recessed `--bg-recessed` wells with `1px` hairlines and `6px` semantic status dots |
| Hover `scale()`/`translateY()` bounce and sluggish `500ms` transitions | Zero scale/translate bounce; crisp `120ms–150ms` color/border transitions only |
| 4-tier stacked mobile headers & redundant desktop bottom reply bar | 2-tier compact mobile header (`48px` + `38px`); desktop `Reply` integrated into top toolbar |
