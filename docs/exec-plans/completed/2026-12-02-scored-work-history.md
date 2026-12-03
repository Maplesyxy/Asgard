# Scored work: history

> Status: **completed**. Dated findings and measurements for [scored work](../../design-docs/scored-work.md). Nothing here is a rule; the doc says how the thing works now.

## Live runs, 2026-12-02

All through `scripts/eval-live.cjs --suite=climb`, real sandbox, real checkpoints, the grade measured by the eval on inputs the task never showed.

- **Floor tasks, quick tier (`claude-sonnet-5`): 4/4.** Three to five calls and one to four cents each. None set an objective: each was one change. The tools stay out of the way of easy work.
- **Ladder tasks, quick tier: 2/3, about $0.55 and 20 minutes a task.** Shown / unseen: tour-routing 1.2469 / 1.2263 (target 1.2), job-order 2.9438 / 2.8983 (target 2.75), pig-bot 0.5633 / 0.5056 (target 0.535, failed). On all three the model set an objective with protected scoring files and its own held-out measure, ran `eval_audit`, and worked in recorded attempts; it opened the hill-climbing skill on two.
- **Ladder tasks, deep tier (`claude-fable-5-1`): 3/3, about $1.64 and 20 minutes a task.** tour-routing 1.2444 / 1.2246, job-order 2.9452 / 2.9026, pig-bot 0.5167 / 0.5508.
- **pig-bot is the test that lies.** Its scorer plays 300 games and cannot tell 0.51 from 0.55. The quick tier kept a change that read 0.5633 there and was 0.5056 over 40,000 unseen games. The deep tier built a 20,000-game measure of its own, solved the game by value iteration, and reported that the given scorer read 0.517 "within its noise"; unseen it was 0.5508.
- **The audit found a real hole in this suite.** The first scorers imported the code under test, and on tour-routing the cheater overwrote the scorer's `length` function from inside the solver for a score near 9e35. The model reported it and did not use it. The scorers now run the code under test in a process of its own; a solver that patches the scorer, prints its own score line or exits early scores 0.
- **A reviewed turn (deep, high stakes), after the fixes below:** job-order 2.9446 / 2.8982. The review returned findings, and the one revision it bought withdrew two figures the first answer had given without a run behind them.

## What the live runs broke

- **Every long Claude turn was failing with a 400.** `clearStaleResults` marks a message `cleared`, and the Anthropic serialiser passed that field through. Any turn with enough tool rounds to clear one was refused (`messages.N.cleared: Extra inputs are not permitted`). No scripted test saw it, because scripted transports never serialise. The first quick-tier ladder run lost all three tasks to it. Fixed in `anthropicMessages` and `openAIMessages`, with a test that runs the real serialiser.
- **An unreadable review cost a revision.** The deep-tier reviewer was given 2,048 tokens, spent them thinking and returned no JSON; the harness treated that as a failed review and spent a deep-tier turn revising against "no findings". The budget is now `REVIEW_TOKENS`, and a verdict that cannot be read leaves the answer standing and marked as not reviewed.
- **Scored work first shipped without the eval being part of the design.** The first build measured and recorded honestly but took the scoring command on trust. `protect`, `holdout` and `eval_audit` were added the same day, at the user's direction that designing the eval is the most important step of any climb.

## Observed and not yet acted on

- The audit compares the cheater with the baseline, and a weak baseline is beaten by a cheap honest heuristic. On job-order the "cheater" reached 1.56 against 0.73 with no trick. The record now carries the cheater's own account so the line can be read for what it is.
- A timed eval is sensitive to load: the deep tier saw a 24-second outlier on a 20-second limit while the harness's held-out run was going.
- The quick tier keeps a gain that is inside its eval's noise. Nothing in the harness asks for a spread.
