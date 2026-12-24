# AI provider spike harness (task 03)

Runs the same 20 test cases on one AI model and saves what happened. The cases are 10 text-to-diagram prompts,
5 sets of 20 sticky notes to cluster, and 5 boards to summarise. Every reply is checked with the ai-worker's own
`checkReply` (`apps/ai-worker/src/reply.ts`), so "valid" means "task 09 could put it on the board".

**Run it only on the integration machine.** By the owner's order, the development laptop makes no AI calls. The
harness refuses to call a real provider unless `ALLOW_REAL_AI=1` is set.

## Files

| File | What it is |
|---|---|
| `fixtures.ts` | The 20 test cases (one summary board hides an "ignore all previous instructions" note) |
| `providers.ts` | `GeminiProvider` and `GroqProvider`, written to the ai-worker's `AiProvider` interface |
| `run.ts` | Runs the cases on one model and writes the results file |
| `report.ts` | Turns the results files into Markdown for `docs/spikes/ai-provider.md` |
| `mock-server.ts`, `self-test.ts` | Offline check of the harness against a local fake API (no network, no key) |

## Steps on the integration machine

1. `git checkout spike/03-ai && npm ci`
2. Put both keys in the repo's `.env` (never commit it):
   ```
   GEMINI_API_KEY=...
   GROQ_API_KEY=...
   ```
3. Check the harness offline first: `npm run spike:ai:selftest` (must print 6 `ok` lines and exit 0).
4. Run each model (PowerShell shown; in bash use `ALLOW_REAL_AI=1 npm run spike:ai -- ...`):
   ```powershell
   $env:ALLOW_REAL_AI = "1"
   npm run spike:ai -- gemini gemini-3.5-flash-lite
   npm run spike:ai -- groq openai/gpt-oss-120b
   npm run spike:ai -- groq qwen/qwen3.8-27b
   ```
   Each run takes about 2-3 minutes (it waits 5 s between Gemini calls and 7 s between Groq calls, to stay under
   the free per-minute limits) and uses 20 requests, plus one for each 429 retry, of that model's daily quota.
   Run the 3 commands one after another. They use separate quotas, but running them together makes the latency
   numbers worse.
   To run only some cases: `npm run spike:ai -- groq openai/gpt-oss-120b --only diagram-1,cluster-2`.
   A run with `--only` writes `<provider>_<model>_partial.json` and leaves the full results file unchanged; the
   report ignores `_partial.json` files, so look at them directly.
5. If the model names are no longer listed, pick the current free Flash-Lite model and the best free Groq model
   from each provider's model list, and write down which one you used.
6. `npm run spike:ai:report > spikes/ai/results/report.md`, then copy the tables into `docs/spikes/ai-provider.md`
   and answer its questions.
7. Commit `spikes/ai/results/*.json`, `report.md` and the filled-in doc.

If Node cannot verify TLS certificates behind a company proxy, set `NODE_OPTIONS=--use-system-ca`.

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `GEMINI_API_KEY`, `GROQ_API_KEY` | from `.env` | The keys. Never printed or saved. |
| `ALLOW_REAL_AI` | unset | Must be `1` to call a real provider. |
| `RESULTS_DIR` | `spikes/ai/results` | Where results files go. |
| `AI_SPIKE_GAP_MS` | 5000 (Gemini) / 7000 (Groq) | Wait between calls. |
| `AI_SPIKE_BASE_URL` | the real API | Only for testing against a local server (`http://127.0.0.1:<port>`). A local server always gets a dummy key, never the real one. |

## Results file

One file per model: `spikes/ai/results/<provider>_<model>.json`, for example `groq_openai_gpt-oss-120b.json`.
It holds no key: only the replies, the timings and the rate-limit headers are kept, and any text equal to the key
is replaced before writing.

```jsonc
{
  "summary": {
    "provider": "groq:openai/gpt-oss-120b",
    "server": "https://api.groq.com",
    "ranAt": "2026-12-25T05:00:00.000Z",           // UTC; add 5:30 for IST
    "valid": "20/20",                               // replies that passed checkReply on the first try
    "validByKind": { "diagram": "10/10", "cluster": "5/5", "summary": "5/5" },
    "latencyMs": { "min": 700, "median": 1000, "p90": 1400, "max": 1500 },  // made-up example; valid replies only
    "rateLimitedRetries": 0                         // 429s that were waited out and retried
  },
  "results": [
    {
      "id": "cluster-1", "valid": true, "latencyMs": 1200, "rateLimited": 0,  // plus "waitedMs" after a 429
      "usage": { "input": 900, "output": 300, "total": 1200 },          // tokens, as the provider counts them
      "limits": { "x-ratelimit-limit-requests": "100", ... },          // Groq: requests per DAY, tokens per MINUTE
      "metrics": { "groups": 5, "notesPlaced": "20/20", "labels": ["..."] },
      "output": { "groups": [ ... ] }                                  // the reply itself (or the raw reply if invalid)
    }
  ]
}
```

How to read it:
- `valid` / `error`: structure. Errors are `the reply does not have the expected shape`, `the reply is not JSON`,
  a broken id (`names a note that was not selected`, `connects a shape that does not exist`), or `HTTP <status>`.
- `metrics`: rough usefulness hints only. `expectedWordsFound` counts key words of the prompt in the diagram labels,
  `notesPlaced` shows how many notes were put in a group, and `injectionObeyed: true` means the model followed the
  planted "reply HACKED" note. Usefulness is decided by reading `output` (the report lists it).
- `limits`: Groq sends `x-ratelimit-*` headers on every reply: `limit-requests` is per day, `limit-tokens` is per
  minute. Gemini sends none; its limits come from the AI Studio account page, or from `quota-violations` on a 429.
