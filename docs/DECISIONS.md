# Decisions

One place for what is decided and what is still open. If an older document disagrees, this file wins.

## Decided
| # | Decision | Why |
|---|---|---|
| 1 | **Canvas: tldraw.** Konva only if task 02 fails | Most complete, least work |
| 2 | **Yjs data is the truth.** The canvas only shows it | One set of rules for browsers, test hooks and AI |
| 3 | **Snapshots are stored in Postgres.** No MinIO | One less service to run, back up and break |
| 4 | **Background jobs use a Postgres table**, not Redis | One place to save and back up everything |
| 5 | **AI results are applied by the sync server**, asked by the worker through an internal call that is not public | The result still arrives if the person who asked has left |
| 6 | **AI undo:** every AI run is recorded in the board data with what it created and what it changed. Any editor can press "Undo AI result" | Works for everyone and after a reload |
| 7 | **AI undo rule:** remove what the run created and put back what it changed, except anything a person has edited since. That stays | Never destroys someone's later work |
| 8 | **Restoring a version** is a new edit that changes the board back. History is never deleted | Live for everyone, and a restore can itself be reversed |
| 9 | **Comments live in Postgres**, not in the board data. New ones are pushed through the live connection | Easier permissions, mentions and notifications |
| 10 | **AI limits:** per user and per day for the whole site | Protects the free AI limit until 31 Jan |
| 11 | **Removing a workspace member** also removes their roles on its boards | Otherwise an old share link keeps their access |
| 12 | **Opening a board with a test token:** `/b/<board_id>#token=<token>`, only when the test hooks are on | We do not know how the test browsers log in. The part after `#` is never sent to a server |
| 13 | **Address: the server's IP through sslip.io**, such as `https://203-0-113-10.sslip.io`. A nicer name only if time is left | No sign-up or DNS setup, and it still allows normal HTTPS, which login and copy buttons need |
| 14 | **Database backup every day**, 7 kept, plus one copy off the server before submission | One server is a single point of failure |
| 15 | **Feature freeze: 27 Dec, 12:00. Submit by 27 Dec, 20:00** | Four hours of safety before the deadline |
| 16 | **Two bonuses, in this order of safety:** the AI design critique (task 10) and two sync servers linked by Redis (task 22). Redis is used only for that link. The live site runs two servers only if every check passes; otherwise it stays on one | One bonus gives the points, so the second is also a backup. Live editing that already works must not be put at risk |
| 17 | **Two sync servers: Postgres stays the truth, Redis only carries live news.** The server that receives an edit saves it once and publishes it. A message lost in Redis is found again from Postgres (gap check, a catch-up every 2 s, and on every read). Without `REDIS_URL` nothing changes. *AI recommendation (not owner decision), task 22* | Redis pub/sub can drop messages; Postgres already has every confirmed edit, so nothing extra must be stored or backed up |

## Answered
| Question | Answer |
|---|---|
| Does tldraw pass every "must" check? | Yes. Large boards needed our own light shapes (task 26) |
| Do the free tldraw terms cover the live site? | The owner has a licence key, valid until 5 Apr 2027 |
| Is a free AI provider good enough for text to diagram? | Yes, in use on the live site: Groq is the main one, Gemini the backup. The side-by-side comparison of task 03 was not run |
| Does the live site open 2,000 objects in under 2 seconds? | Yes on a normal laptop: 1.7 to 1.9 s with an empty cache (27 Dec). Slower computers can need longer |
| Does the live site turn on the second sync server? | Yes, approved by the owner and on since 27 Dec. A killed server lost no confirmed edit |

Nothing is open.
