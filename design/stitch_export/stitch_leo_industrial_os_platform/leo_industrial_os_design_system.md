---
name: "Leo Industrial OS"
description: "Clean, trustworthy industrial B2B SaaS design system for Indian manufacturers and chemical distributors."
---

## Overview

Leo Industrial OS is a high-density, calm operational workspace built for owners, accountants, and dispatchers at small Indian manufacturing and chemical distribution businesses in Gujarat. The interface prioritizes clarity, numerical accuracy, and fast scanning over decorative flair.

The visual language pairs a warm-neutral paper canvas (`#F7F7F5`) and crisp white operational cards (`#FFFFFF`) with a deep industrial navy (`#1B2333`) for persistent navigation and primary typography. A single energetic **KesariX Orange** (`#E85C0D`) accent is reserved strictly for primary calls to action and active navigation indicators.

## Colors

The palette preserves the exact brand and status colors specified for Leo Industrial OS, supported by neutral tonal steps for borders, hover states, and subtle tinted status containers.

- **Brand & Surface:** Warm-neutral canvas (`#F7F7F5`), pure white cards (`#FFFFFF`), and deep industrial navy (`#1B2333`) for the persistent sidebar and primary text.
- **KesariX Accent:** `#E85C0D` used sparingly for primary action buttons ("Send OTP", "Send WhatsApp reminders", "Save", "Share on WhatsApp") and the active sidebar indicator.
- **Semantic Status:** Green (`#1E8E5A`) for paid/on-track/synced states, Amber (`#D98E04`) for due-soon/credit warnings/43B(h) approaching deadlines, Red (`#C8352E`) for overdue/low-stock/critical alerts, and Blue (`#2B6CB0`) for informational states.

```yaml
colors:
  kesarix-orange: "#E85C0D"
  on-kesarix-orange: "#111111"
  kesarix-orange-hover: "#CD4E00"
  kesarix-orange-tint: "#FFEDE7"
  kesarix-orange-text: "#7D2C00"
  navy: "#1B2333"
  on-navy: "#FFFFFF"
  navy-hover: "#283041"
  navy-muted: "#8991A5"
  canvas: "#F7F7F5"
  on-canvas: "#1B2333"
  surface: "#FFFFFF"
  on-surface: "#1B2333"
  surface-subtle: "#F1F1EF"
  on-surface-subtle: "#454746"
  text-muted: "#5D5F5D"
  text-subtle: "#5D5F5D"
  border: "#E2E3E1"
  border-strong: "#C6C7C5"
  success: "#1D8756"
  success-tint: "#E8F7EF"
  success-text: "#005230"
  warning: "#A36B03"
  warning-tint: "#FFF6E5"
  warning-text: "#643F00"
  danger: "#C8352E"
  danger-tint: "#FFEDEA"
  danger-text: "#91070D"
  info: "#2B6CB0"
  info-tint: "#EAF1FF"
  info-text: "#004881"
```

## Typography

**Inter** handles all UI headings, table cells, navigation, and body copy for maximum legibility at dense operational sizes. **Source Code Pro** is used for GSTINs, invoice numbers, LR numbers, SKU codes, and tabular reference IDs. All currency values (`₹` with Indian lakh/crore grouping) and dates (`DD-MM-YYYY`) must use `tabular-nums`.

```yaml
typography:
  display-md:
    fontFamily: "Inter"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: "Inter"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.3px
  headline-md:
    fontFamily: "Inter"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.2px
  title-md:
    fontFamily: "Inter"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: -0.1px
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Inter"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.3px
  mono-sm:
    fontFamily: "Source Code Pro"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

Designed for **1440px desktop viewports** on an **8px grid** (with 4px half-step for compact table cells and badge padding). The standard application shell features a fixed **232px dark navy left sidebar**, a **56px white top bar** with 1px bottom border, and a fluid main workspace with 24px outer padding and 16px–24px grid gaps.

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
```

## Elevation & Depth

Leo Industrial OS relies on **crisp 1px subtle borders** (`#E2E3E1`) and tonal surface contrast (`#FFFFFF` cards on `#F7F7F5` canvas) rather than heavy drop shadows. Shadows are minimal and reserved strictly for floating popovers, drawers, and modal dialogs.

## Shapes

A consistent **10px radius** (`DEFAULT`) defines cards, panels, modals, and major containers. Inputs, buttons, and table action controls step down to **8px**, while status badges and filter chips use **6px** or full pill (`9999px`) for compact tags.

```yaml
rounded:
  sm: 6px
  md: 8px
  DEFAULT: 10px
  lg: 12px
  full: 9999px
```

## Motion & Micro-interaction

Transitions are crisp and immediate—100ms ease-out for button hover, row highlight, and tab switching; 200ms ease-out for slide-over drawers and modal overlays.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

- **Tone:** Direct, operational, trustworthy. Built for busy factory owners and accounts teams in Gujarat. No marketing fluff.
- **Formats:** Indian currency with ₹ symbol and lakh/crore grouping (`₹4,25,000`, `₹18.6L`, `₹62.4L`). Dates strictly `DD-MM-YYYY` (`18-12-2026`).
- **Action Labels:** Specific verb-object labels (`Send WhatsApp reminders (8)`, `Share on WhatsApp`, `Send OTP`, `Invite user`).
- **Do's and Don'ts:**
  - **Do** keep all data tables dense, scannable, and aligned with `tabular-nums`.
  - **Do** keep the exact left sidebar and top bar identical across all 10 authenticated screens.
  - **Don't** use generic Tailwind colors or arbitrary hex values outside the design tokens.
  - **Don't** add decorative gradients, heavy shadows, or `border-l-4` accent stripes on cards.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
