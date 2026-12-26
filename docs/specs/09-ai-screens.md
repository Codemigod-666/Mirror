# Spec: AI facilitator on screen and real AI providers (task 09)

The server part (jobs, limits, checks, one-edit results, undo) is `docs/specs/21-*.md`.

## Screen
- **AI button** for owners and editors. The panel has three tools: group sticky notes, draw a diagram from text, summarise the board.
- Grouping uses the selected sticky notes, or all of them when none is selected (2 to 200).
- A person has one run at a time in the panel. The list shows progress, the reason of a failure, and results of everyone on the board.
- **Show** moves the canvas to the result. **Undo** takes the whole result back in one step; any editor can do it. Objects that people changed since then stay, and the panel says how many.
- Results and undos come from the `ai_runs` map in the board document, so they are live. Progress is asked from the API every second while a job runs.

## Providers
- `AI_PROVIDER` lists providers in order. Live site: `groq,gemini` (Groq `openai/gpt-oss-120b`, backup Gemini `gemini-3.5-flash-lite`). Tests: `mock`.
- `backup.ts` asks the next provider when one fails, is over its limit, takes more than 20 s, or gives a reply that `reply.ts` refuses. After that the worker's normal retries apply.
- Board text is sent as JSON data in the user message; the instructions are only in the system message. The reply can only create or move objects in the checked shape, so a note with orders in it cannot do anything else.
- Keys are only in `.env.prod` on the server and are read only by the AI worker.
- Board text used by a run is sent to these providers.

## Tests
- `apps/web/tests/ai.spec.ts`: all three tools, live for a second person, undo by another editor, the person who asked leaves, a failed run.
- `apps/ai-worker/src/backup.test.ts`: the switch to the backup. `worker.test.ts`: retries, bad replies, crashes.
- Real providers, 27 Dec: 3 of 3 replies usable from each (one of each kind), about 1 s per reply.
