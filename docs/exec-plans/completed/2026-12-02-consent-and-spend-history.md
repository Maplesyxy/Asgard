# Consent and spend: history

> Status: **completed**. Dated findings, measurements and what was tried, moved word for word out of [the design doc](../../design-docs/consent-and-spend.md) on 2026-12-02, when the design docs were split into rules, how it works, and history. Nothing here is a rule; the doc says how the thing works now.


## Consent

- Anything that spends money, runs code, or reaches outside this machine goes through `Engine.approve`, typed as `ConsentRequest` — the improver included, which for a while was the one subsystem that bypassed it.
- Deliberately not plus the next call's own worst case: that was tried, and since one Claude deep call reaches $0.60 at a 12k output ceiling, past the $0.50 default, every first call of every turn asked.
- The daily ceiling is checked per call too — it used to be read once per turn from the call log, so a turn starting at $4.99 of a $5 day ran to any size.
- Asking the user per call was tried and made cross-vendor meshing stop working instead of metering anything.
