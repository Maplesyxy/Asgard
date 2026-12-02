# The free pool: history

> Status: **completed**. Dated findings, measurements and what was tried, moved word for word out of [the design doc](../../design-docs/free-pool.md) on 2026-12-02, when the design docs were split into rules, how it works, and history. Nothing here is a rule; the doc says how the thing works now.


## General

- The keyless gateway is on by default since 2026-12-01, at the user's request, so the pool answers before any key is added; it was first shipped off, on the reasoning that sending requests to a provider you have no account with should be a decision, and the Settings card still says exactly that beside the switch.
- The catalog's scores and limits are priors taken from provenance-core's catalog (MIT) as checked on 2026-11-23.
- Exercised live on 2026-12-01 through the keyless gateway only: its public model list still carried all three catalogued ids, a direct request answered, and "Test the pool" in the built app on a scratch profile was served by `kilo/nvidia/nemotron-3-ultra-550b-a55b:free` in about a second.
