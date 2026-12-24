# Mirro: requirements spec

**Status:** draft, waiting for owner review.
**Deadline:** Sunday 27 Dec 2026, 11:59 PM IST.

This says **what** Mirro must do and how we know it is done. It does not say how to build it.
Items marked **[choice]** are our decision, because the brief does not say. Change any you disagree with.

## 1. What we are building
An online whiteboard where many people edit together without losing work. Offline edits merge when they reconnect. An AI facilitator groups sticky notes, turns text into diagrams and summarises the board.

## 2. Who can do what
| Action | Owner | Editor | Commenter | Viewer |
|---|---|---|---|---|
| See the board, cursors and comments | yes | yes | yes | yes |
| Add and reply to comments | yes | yes | yes | no |
| Edit the canvas | yes | yes | no | no |
| Run the AI and undo its results **[choice]** | yes | yes | no | no |
| See version history **[choice]** | yes | yes | no | no |
| Restore a version **[choice]** | yes | yes | no | no |
| Create share links | yes | no | no | no |
| Manage members | yes | no | no | no |

The server must enforce this. Hiding a button is not enough.

## 3. Mandatory requirements

### M1 Accounts, workspaces and permissions
- **M1.1** A person can sign up, log in and log out.
- **M1.2** A person can create workspaces and see the ones they belong to.
- **M1.3** A person can create boards in a workspace and see its list of boards.
- **M1.4** A workspace owner can invite people, change their role and remove them. Invites are for people who already have an account **[choice]**.
- **M1.5** A board owner can create a share link for editor, commenter or viewer. A link never gives ownership and never lowers someone's existing role.
- **M1.6** Role changes apply without logging in again, including on boards that are already open.

**Done when:** every cell in the table above is tested, both allowed and refused.

### M2 Canvas
- **M2.1** Endless pan and zoom.
- **M2.2** Sticky notes, rectangles, ellipses, text, connectors and frames.
- **M2.3** Select one or many objects, move, resize, edit text and delete.
- **M2.4** Connectors stay attached when a connected shape moves.
- **M2.5** Undo and redo affect only your own changes.

**Done when:** each object type can be created, edited, moved, resized and deleted, and undo never removes another person's work.

### M3 Working together
- **M3.1** Changes appear for everyone without a refresh.
- **M3.2** Everyone sees each other's live cursor and name.
- **M3.3** At least 10 people can edit at once with no lost edits.
- **M3.4** After a dropped connection, the board reconnects by itself.
- **M3.5** Edits made offline merge on reconnect without removing other people's edits.

**Done when:** 6 browsers and a separate 10+ editor test all end with the same board and nothing missing.

### M4 Saving and history
- **M4.1** Work saves by itself and survives a server restart.
- **M4.2** Stored history is compacted, so old boards do not get slower to open.
- **M4.3** Users can see earlier versions and restore one.
- **M4.4** A restore appears for everyone and does not delete the history before it.
- **M4.5** A board with 2,000 objects opens in under 2 seconds.

**Done when:** the restart, restore and 2,000-object tests pass on the live site.

### M5 Comments
- **M5.1** Comment on an object, and reply to a comment.
- **M5.2** Mention a board member with @.
- **M5.3** The mentioned person gets a notification in the app that opens the comment. No email **[choice]**.
- **M5.4** New comments appear without a refresh.

**Done when:** one user mentions another, and the second sees it and opens it.

### M6 AI facilitator
- **M6.1 Cluster:** groups the selected sticky notes under theme labels on the board.
- **M6.2 Text to diagram:** a sentence such as "draw the architecture of a URL shortener" becomes editable shapes and connectors.
- **M6.3 Summary:** places a board summary with action items on the board.
- **M6.4** The AI runs in the background and shows progress. People can keep working.
- **M6.5** Each result appears for everyone and can be undone in one step by any editor. Undoing it does not remove anyone else's later work.
- **M6.6** The result still arrives if the person who asked closes the page.
- **M6.7** If the AI fails, the user sees a clear message and the board is unchanged.

**Done when:** all three work with a real AI on the live site, and a second editor can undo each one.

## 4. Test hooks (names and formats must match exactly)
Switched on by a setting on the live site. Every objects call sends `Authorization: Bearer <token>`.

| Call | Must do |
|---|---|
| `POST /api/eval/session` | Create a board with four users. Return `{"board_id", "owner_token", "editor_token", "commenter_token", "viewer_token"}` |
| `GET /api/boards/{board_id}/objects` | Return `{"objects": [{"id", "type", "x", "y", "w", "h", "text", ...}]}` |
| `POST /api/boards/{board_id}/objects` | Create from `{"type", "x", "y", "w", "h", "text"}`. Return `{"id"}` |
| `PATCH /api/boards/{board_id}/objects/{id}` | Update the given fields |

- **T1** Types are `sticky`, `rect`, `ellipse`, `text`, `connector` and `frame`.
- **T2** Changes made here appear live in open browsers, and canvas changes appear here.
- **T3** Commenters and viewers can read but not create or update.
- **T4** Many users calling at the same time lose nothing.

## 5. Bonus and extras
- **B1 (bonus, +30)** The AI critiques a system design on the board by leaving comments on its objects.
- **B2 (bonus)** Two sync servers share live edits through Redis. If one stops, people reconnect to the other and nothing is lost.
- **G1 (last, only if time is left)** Export to PNG, SVG and PDF. Retro and user journey templates.
- **G2** Smooth panning with 2,000 objects.

**Not planned:** voice to sticky notes, freehand drawing, images, email notifications.

## 6. Hosting
- **H1** One Hetzner server, rented when we first deploy and kept on until at least 31 Jan 2027. Expected cost is about EUR 8 plus tax, to be confirmed at checkout.
- **H2** The same setup runs on the laptop for development and on the server.
- **H3** The site uses HTTPS, and live editing works through it.
- **H4** The app comes back by itself after a crash or server restart.
- **H5** The AI uses a free API plan, with a second free provider as an automatic backup. It must keep working until 31 Jan 2027. Any paid option needs owner approval and a spending limit.
- **H5a** Automated tests and everyday development use a mock AI, so the free daily limit is kept for real use.
- **H6** The database is backed up before submission.
- **H7** Passwords and keys are never in the repository.

## 7. Documents and submission
- **D1** `README.md`: what it is, how to run it, how to test it.
- **D2** `ARCHITECTURE.md`: the parts, how conflicts are resolved, how snapshots and updates are stored, and how AI edits stay undoable for everyone.
- **D3** Owner's guide: what is happening in the project, why each decision was made and which code to read. Updated with every feature.
- **D4** Automated tests for the "Done when" lines.
- **D5** Public repository, created after 21 Dec, 12 AM.
- **D6** "What you built, in 3 lines", 600 characters at most.

## 8. Open questions
1. How do the graders' tests open a board in the browser: which address, and how do they log in? (ask the organisers)
2. Which free AI provider is good enough for all three AI features? Proposed: Gemini Flash-Lite, with Groq as backup. Confirm with a short test before building M6.
3. The canvas uses tldraw. Do its free licence terms cover the live site until 31 Jan? (task 02 checks the terms, the owner requests the key)
