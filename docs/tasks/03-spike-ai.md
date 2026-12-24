---
id: 03
title: Spike: choose the free AI provider
type: spike
status: ready
depends_on: []
target: 25 Dec, midday
spec: M6, H5, open question 2
---

# 03 Spike: choose the free AI provider

**Status: ready, waiting for results from the integration machine.** The harness is on branch `spike/03-ai` (`spikes/ai/`; steps in `spikes/ai/README.md`). By the owner's order (24 Dec 2026) the development laptop makes no AI calls, so the run and the results in `docs/spikes/ai-provider.md` are done on the integration machine.

Waiting for the owner to add `GEMINI_API_KEY` and `GROQ_API_KEY` to `.env` on the development machine. Limit: 2 hours. Never print or commit the keys.

- Check the real limits shown in each account.
- Try 10 text-to-diagram prompts, 5 sets of 20 sticky notes to cluster, and 5 board summaries on Gemini Flash-Lite and on Groq.
- Record how many replies had valid structure, were useful, and how long they took.

## Done when
- `docs/spikes/ai-provider.md` has the results, the main and backup choice, and example outputs.
- It says clearly if free is not good enough.
