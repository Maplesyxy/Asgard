# The privacy boundary: history

> Status: **completed**. Dated findings, measurements and what was tried, moved word for word out of [the design doc](../../design-docs/privacy-boundary.md) on 2026-12-02, when the design docs were split into rules, how it works, and history. Nothing here is a rule; the doc says how the thing works now.


## Privacy, and the ratchet to avoid

- Two things make that hold, and both were added after the first version did not.
- Privacy used to taint on contact: loading any private node made a chat Claude-only for good, and `setPrivate` refused to undo it.
