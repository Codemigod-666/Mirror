---
name: Mirro
description: App chrome for a realtime collaborative whiteboard
colors:
  ink: "#141a22"
  ink-muted: "#4f5866"
  ink-faint: "#6b7380"
  ground: "#f3f5f7"
  surface: "#ffffff"
  rail: "#e9edf1"
  line: "#d5dbe2"
  line-strong: "#b9c2cc"
  marker-green: "#0f6b5c"
  marker-green-deep: "#0b5649"
  marker-green-wash: "#e1f0eb"
  marker-green-ink: "#0a4f43"
  alarm: "#b42318"
  alarm-wash: "#fdeceb"
  live-wash: "#dff3e6"
  live-ink: "#14532d"
  note-yellow: "#fde68a"
  note-mint: "#bfe6d8"
  note-coral: "#f8c9c1"
  note-blue: "#cbd9f7"
  cursor-violet: "#7c3aed"
  cursor-rust: "#c2410c"
typography:
  title-xl:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.728rem"
    fontWeight: 650
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.44rem"
    fontWeight: 650
    lineHeight: 1.25
  title:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.2rem"
    fontWeight: 650
    lineHeight: 1.3
  body:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.4
  caption:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.2
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
  pill: "999px"
spacing:
  xs: "0.5rem"
  sm: "0.75rem"
  md: "1rem"
  lg: "1.75rem"
  xl: "2.75rem"
components:
  button:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "2.5rem"
    padding: "0 0.9rem"
  button-primary:
    backgroundColor: "{colors.marker-green}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    height: "2.5rem"
  button-primary-hover:
    backgroundColor: "{colors.marker-green-deep}"
  button-ghost:
    textColor: "{colors.ink-muted}"
  button-danger:
    textColor: "{colors.alarm}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "2.5rem"
  role-chip:
    backgroundColor: "{colors.rail}"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.pill}"
    typography: "{typography.caption}"
  role-chip-owner:
    backgroundColor: "{colors.marker-green-wash}"
    textColor: "{colors.marker-green-ink}"
---

# Design System: Mirro

Source of truth in code: `apps/web/src/theme.css` (tokens and components), `apps/web/src/icons.tsx` (icons), `apps/web/src/ui.tsx` (shared state components). Product context: `apps/web/PRODUCT.md`.

## Overview
**Creative North Star: "The whiteboard wall"**

Mirro's chrome is the wall around the board: quiet, cool, well lit, so the colour lives on the board itself. The app screens are Operate surfaces. People come in the middle of a meeting, find the board and get onto it, so the design is a familiar top bar, a side rail and plain lists, tuned for speed and clarity rather than novelty.

Colour comes from two places only: one marker green for actions, focus and "you own this", and the four sticky-note colours for people (avatars, cursors) and the board picture on the login screen. Dot-grid backgrounds appear only where the canvas is being suggested (empty states, the login picture, the board placeholder), never as general decoration.

Rejected: the default indigo SaaS look of the first version, cards nested in cards, warm cream grounds, dark neon themes, gradient text.

**Key characteristics:**
- Light, cool neutrals; one accent; sticky-note colours tied to people.
- System UI font, tight 1.2 type scale, sentence case.
- Lists with hairline dividers instead of card grids.
- Every control has hover, focus-visible, active, disabled and loading states.

## Colors
A restrained palette: cool greys with one marker green, plus sticky-note pastels used only for people and the board picture.

### Primary
- **Marker green** (#0f6b5c): primary buttons, links, focus ring, caret, checkbox/select accent. White text on it is 6.4:1.
- **Marker green deep** (#0b5649): hover and pressed state of primary.
- **Marker green wash** (#e1f0eb) with **marker green ink** (#0a4f43): owner role chip, the new share link box, text selection, mentions.

### Neutral
- **Ink** (#141a22): body text and titles.
- **Ink muted** (#4f5866): secondary text, meta lines, ghost buttons. 7:1 on white.
- **Ink faint** (#6b7380): placeholders and input hover borders only. 4.7:1 on white.
- **Ground** (#f3f5f7): page background. **Surface** (#ffffff): lists, forms, dialogs, header. **Rail** (#e9edf1): side rail and neutral chips.
- **Line** (#d5dbe2) for dividers, **line strong** (#b9c2cc) for control borders.

### Status
- **Alarm** (#b42318) on **alarm wash** (#fdeceb): errors, destructive buttons, offline status.
- **Live ink** (#14532d) on **live wash** (#dff3e6): the "Live" connection status.

### Sticky notes
Yellow #fde68a, mint #bfe6d8, coral #f8c9c1, blue #cbd9f7. Used for avatars (picked from the user id, so a person keeps the same colour) and the login board picture. Never used for buttons or state.

### Cursor labels
**Cursor violet** (#7c3aed) and **cursor rust** (#c2410c) carry white names on live-cursor labels (both above 4.5:1). Today they appear only in the login board picture; the canvas owns real cursor colours.

**The one-marker rule.** Only actions, focus and ownership are green. If something green cannot be clicked, focused or owned, it is wrong.

## Typography
**Font:** the system UI stack (Segoe UI Variable on Windows, San Francisco on Apple, Roboto/Helvetica elsewhere). No web fonts, so text renders instantly.

### Hierarchy
- **Title XL** (650, 1.728rem): login and register heading only.
- **Headline** (650, 1.44rem, -0.01em, balanced): page titles (workspace name, empty-state title).
- **Title** (650, 1.2rem): section titles (Boards, Members), board title in the board header.
- **Body** (400, 1rem, 1.5): text, inputs.
- **Label** (600, 0.875rem): form labels, buttons, list titles.
- **Caption** (600, 0.75rem): role chips, counts, status, side-rail headings (uppercase, +0.06em only there).

Counts use tabular numerals.

## Layout
- Header 3.5rem, sticky. Side rail 17rem on the workspace screen; content column max 60rem with 2rem / 1.5rem padding.
- Spacing steps: 0.5, 0.75, 1, 1.75, 2.75rem. More space above a section (2.75rem) than inside it (0.9rem).
- Breakpoints: 860px (login picture hides), 720px (rail stacks above content, member controls go to a second line, user name hides).
- Touch screens (`pointer: coarse`) raise controls from 2.5rem to 2.75rem.

## Elevation & Depth
Mostly flat with tonal layers (ground, rail, surface). Two shadows only:
- `--shadow-1`: `0 1px 2px rgb(20 26 34 / .06), 0 1px 1px rgb(20 26 34 / .04)`: the active workspace in the rail, chips on the login picture.
- `--shadow-2`: `0 12px 32px -8px rgb(20 26 34 / .28), 0 2px 6px rgb(20 26 34 / .08)`: dialogs.

## Shapes
Radius 8px for controls, 12px for lists, empty states and dialogs, pill for chips and status. Borders are full hairlines; never a coloured bar on one side.

## Components
- **Buttons.** Default: white with a strong hairline. `primary`: marker green. `ghost`: no border, muted text (row actions, Log out). `danger`: red text, red wash on hover (Remove, Delete). `sm`: 2rem (2.5rem on touch) for actions inside rows. `block`: full width. Icons are 18px, from `icons.tsx`, with text labels; no icon-only buttons. Pressed moves 1px down; disabled is 55% opacity.
- **Inputs and selects.** 2.5rem, strong hairline, green border and 3px green halo on keyboard focus, red border after an invalid entry. Labels sit above the field. Hints use `aria-describedby`.
- **Focus.** Every focusable element shows a 2px marker-green outline with 2px offset on keyboard focus (`:focus-visible`). A "Skip to content" link appears on the first Tab.
- **Role chip** (`RoleBadge`): pill, caption type, neutral; owner uses the green wash.
- **Avatar:** 2rem circle with initials on a sticky-note colour.
- **List** (`.list`, `.list-row`): white, 12px radius, hairline between rows, rows at least 3.5rem. Board rows: the whole row is the link (stretched link), with role chip and a ghost Share button above it.
- **Inline create form** (`.panel-form`): dashed outline under a list, so "add one more" sits where the next item will appear.
- **Dialog** (`dialog.sheet`): native modal `<dialog>`, so focus is trapped, Escape closes it and focus returns to the opener. Head, scrolling body, footer with Close. Opens with a 220ms rise.
- **States.** Loading uses skeleton bars with a screen-reader label (`Skeleton`); full-screen waits use a small spinner. Errors use `ErrorNotice` (red wash, `role="alert"`, Retry). Empty states teach the next step and use the dot grid.
- **Board header** (`.board-bar`, `.status-*`): styled from `theme.css` only. The canvas (`.canvas` and everything inside it) is not styled by the app chrome: base element rules use `:not(:where(.canvas *))`.
- **Comments panel** (`.side-panel`, `.comment`, `.replies`, `.mention`, `textarea`): ready-made styles for task 08; a 22rem right panel with header, scrolling thread list and a composer footer.

## Front page
The public page (`src/pages/landing/`) is the exception to two rules above: it uses the lettering of the canvas (Shantell Sans, one weight, loaded only there) for its headlines and notes, and the sticky-note colours for its features. It is a board: notes lie loose, can be dragged with a mouse, and "Group by theme" sorts them into frames. Panels and buttons keep the app look.

## Do's and Don'ts
- Do keep one accent. New features get new meaning from layout and words, not a new colour.
- Do give every new control all its states, including keyboard focus.
- Do use native elements (`<dialog>`, `<select>`, `<button>`, links) before custom widgets.
- Don't style anything inside `.canvas` from the app chrome.
- Don't nest cards, add gradient text, or use emoji or Unicode arrows as icons.
- Don't add web fonts or UI libraries; the stack is React + plain CSS.
- Motion: 150-250ms, ease-out, only for state changes; everything respects `prefers-reduced-motion`.
