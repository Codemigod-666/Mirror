# Latest results on the live site

## Scorecard: 7 of 7 pass

27 Dec 2026, about 12:41 IST, commit `37aefce`. The page the test wrote is [`scorecard.html`](scorecard.html) (download it to open it; the site address is removed).

| Area | Points | What was checked | Result | Time |
|---|---|---|---|---|
| Permissions | 10 | All four roles, allowed and refused, through the test hooks and in the browser. No login and people from other boards are refused. | Pass | 3 s |
| Canvas | 15 | A person makes all six object types, types, moves, resizes, deletes, undoes, redoes, pans and zooms. A second person sees it. | Pass | 6 s |
| Realtime | 20 | 180 objects from the API, 60 of them while six browsers draw together. Every browser ends with the same 210 objects. | Pass | 28 s |
| Offline and history | 12 | Two people work without a connection and both keep their work. An older version is restored for everyone. | Pass | 9 s |
| Comments | 5 | A mention rings the bell of the other person, opens the comment, and gets a reply. | Pass | 5 s |
| AI | 20 | Themes, a diagram and a summary by the real AI. Each one is undone by a second editor and leaves nothing behind. | Pass | 10 s |
| Speed | 8 | A board with 2,000 objects, opened with an empty cache, then panned. Depends on the computer and the distance to the server. **Visible after 1323 ms, complete after 1667 ms (middle of 3 first visits). Panning at 60 frames per second.** | Pass | 32 s |

The points are what each area is worth, not a score given by judges. The speed row is close to its limit and changes from run to run.

### Opening 2,000 objects, all runs on the live site from one laptop

| When (27 Dec, IST) | Visible | Complete |
|---|---|---|
| 02:28 | 1.3 s | 1.6 s |
| 11:56 | 1.7 s | 2.0 s |
| 11:57, twice | 2.3 s, 2.1 s | 2.7 s, 2.5 s |
| about 12:03 (middle of 6 visits) | not noted | 2.1 s |
| about 12:08 (6 visits) | 1.5 to 2.2 s | 1.8 to 2.4 s |
| 12:41 | 1.3 s | 1.7 s |

Every visit starts with an empty browser cache. Most of the time is the browser starting the canvas, so it depends on the computer and on what else it is doing.

Run it yourself: `npm run scorecard -- <address of the site>` ([how](../../README.md#check-every-scoring-row-yourself)).

## The test hooks, word for word from the brief

27 Dec 2026, about 12:39 IST, commit `37aefce`, on the live site, with six browsers open on the board.

| Checked | Result |
|---|---|
| `POST /api/eval/session` | Exactly the five fields |
| `POST` for all six types, then `GET` | Each has `id`, `type`, `x`, `y`, `w`, `h`, `text`; all six browsers show them without a reload |
| `PATCH` of position, size and text | Seen by all six browsers |
| A box drawn in a browser | Is in the answer of `GET` |
| No token; viewer or commenter writes | 401; 403 |
| 200 `POST` calls at once | 2.9 s, 0 failed, 0 missing |

## Two servers and Redis, stopped on purpose

27 Dec 2026, about 02:30 IST, same commit. Eight people edited one board. This test needs access to the server, so it is not part of the scorecard.

| Step | Result |
|---|---|
| Both servers running | 4 people on each, everyone saw the same 270 objects |
| One server killed | Its 4 people were back in 0.4 to 3.6 s. All 8 and the server ended with the same 989 objects; no confirmed edit was lost. 3 API calls failed at that moment |
| Redis restarted | Nobody was disconnected. All 8 and the server ended with the same 1,439 objects |

## Many people at once

27 Dec 2026, about 02:05 IST, commit `6ae5fea`, from one laptop, on a server with 1 processor and 2 GB of memory.

| | 10 people | 50 people on 10 boards |
|---|---|---|
| Middle time for an edit to reach the others | 25 ms | 76 ms |
| 95% arrived within | 38 ms | 965 ms |
| Confirmed edits lost, failed API calls | 0, 0 | 0, 0 |

An earlier run with 50 people, while the server was also being monitored, was much slower and had 8 failed API calls. About 50 active people is the limit of this server.
