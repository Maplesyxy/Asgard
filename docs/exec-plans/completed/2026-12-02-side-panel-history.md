# Side panel: history

> Status: **completed**. Dated findings, measurements and what was tried, moved word for word out of [the design doc](../../design-docs/side-panel.md) on 2026-12-02, when the design docs were split into rules, how it works, and history. Nothing here is a rule; the doc says how the thing works now.


## What it is

- The look and behaviour were chosen by the user on 2026-12-01 from a swipe deck of live demos, one decision per card.

## What is not verified

- Driven in the built app on a scratch profile on 2026-12-01: cards, the rail, the version slider, the divider, notes, resizing with its catches, the More menu, hiding and reopening, and that a script in a previewed page does not run.
- Since 2026-12-02 the driven parts are asserted on every `npm run test:ui` (see [interface tests](../../design-docs/interface-tests.md)); the three not driven are still not.
