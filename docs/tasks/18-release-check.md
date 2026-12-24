---
id: 18
title: One command that checks a running site
type: feature
status: ready
depends_on: [15, 17]
target: 25 Dec, midday
spec: D4, section 4
---

# 18 One command that checks a running site

`npm run check:live -- <address>` tests any running copy of Mirro from the outside, on the laptop or the real server. It needs only the address, with the test hooks switched on. It must accept the laptop's local certificate through an option that is off by default.

Check at least: the web page and both health addresses, the eval call, every role on the object hooks (allowed and refused), 12 live clients plus 300 API calls with nothing lost, a viewer's live edit being refused, and 200 dropped connections.

Print one short line per check and a final `PASS` or `FAIL`, with a matching exit code. Finish in under 60 seconds. Later tasks add their own checks here.

## Done when
- It passes on a correct local setup, and fails when a check is broken on purpose.
