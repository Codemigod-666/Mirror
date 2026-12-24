# Product

<!-- impeccable:product-schema 1 -->

> Written by `/impeccable init` in an unattended run. Facts come from the owner's brief for the UI task and from `docs/SPEC.md`; nothing here was invented. Correct anything that is wrong.

## Platform

web

## Users
Teams running retrospectives, brainstorms and system design sessions, usually together in a meeting room or on a video call, on laptops and sometimes phones. Their jobs: open a board fast, share it, collaborate live, comment, and use the AI facilitator. A board owner shares and manages access; editors change the board; commenters add comments; viewers only look.

## Product Purpose
Mirro is an online whiteboard where many people edit together without losing work. Offline edits merge when people reconnect. An AI facilitator groups sticky notes, turns a sentence into a diagram, and summarises the board. Success: a team gets from "let's start the retro" to everyone on the same board in seconds, and nobody loses a note.

## Positioning
Live editing that survives dropped connections and restarts, plus an AI facilitator whose results everyone sees and any editor can undo in one step.

## Operating Context
- Sessions are short and time-boxed (a retro, a design review). People join from a share link while the meeting has already started.
- Roles: owner, editor, commenter, viewer. The server enforces them; the UI hides actions a role cannot use.
- Workspaces hold boards and members. Boards reached only by a share link appear under "Shared with me".

## Capabilities and Constraints
- React + Vite web app in `apps/web`; no UI framework. Keep dependencies light.
- The canvas (`apps/web/src/canvas/`, the canvas toolbar and the canvas area of the board page) is owned by the canvas tasks; app chrome must not restyle it.
- Comments, mentions and notifications (task 08) and the AI panel (task 09) arrive later and must fit the same visual system.
- Playwright browser tests rely on visible labels, roles and texts; keep them stable.

## Brand Commitments
- Name: Mirro. Voice: plain, short, friendly English; buttons name their action ("Create board", "Copy link").

## Evidence on Hand
No logos, photos, testimonials or metrics exist. Do not invent them.

## Product Principles
1. Getting onto the right board is the main job; every screen gets out of the way of it.
2. Who can do what is always visible (role shown next to every workspace and board).
3. Never lose work, and say plainly what went wrong and how to recover.
4. Everyone in the room can use it: keyboard, screen readers, small screens.

## Accessibility & Inclusion
WCAG 2.2 AA (inferred from the brief: "accessible: contrast, focus, keyboard"). Full keyboard use, visible focus, readable on phones, respects reduced motion.
