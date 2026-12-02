---
name: Hill climbing: design the eval first
description: Read before any work that pushes a number (hill-climb, optimise, tune, raise a score, a win rate, an Elo, a leaderboard place, a benchmark time). The eval is designed and attacked before the first change, and it has to measure the final state, not something easier.
---
# Hill climbing: design the eval first

Standing rule for anything I ask to be hill-climbed, optimised or tuned against a number. You will raise whatever number you are given, so the number has to tell the truth. Designing the eval is the most important step and it gets real time, before the first change to the thing being improved. A climb on a bad eval is worse than no climb: it produces confident progress that is not there.

## Order of work

1. **Write down the final state.** What winning looks like where it counts: the public ladder, the private leaderboard, the real workload, the user's own judgement. One sentence. Everything below is measured against that, not against what is convenient to compute.
2. **Build the eval.** One command, one number, a direction. Spend time here. Read "What makes an eval honest" and check each line.
3. **Attack it before using it.** Call `eval_audit`: a second model is told to play the cheater and score well without doing the work. Think like it yourself too: could this score be reached by hardcoding the answers, memorising the inputs, special-casing the seed, editing the scorer, or exploiting the output format? If yes, fix the eval. Do this before any climber touches the test.
4. **Then climb.** Set the `objective` with `protect` and `holdout`. One change at a time, each an `attempt` with its hypothesis written first, kept only if the harness's measurement says it passed. A change that did not improve the score is restored, not kept because it "should" help.
5. **Check against the truth as you go.** Whenever the real thing can be consulted (a ladder result, a leaderboard submission, a run on production-shaped data), compare. When the eval and the truth disagree, the eval is wrong. Stop climbing and climb the eval instead.

## What makes an eval honest

- **It measures the final state, not a proxy.** If the goal is ladder Elo, wins against one sparring partner are a proxy. Say what the proxy is and how you know it tracks the goal.
- **Fresh inputs.** Inputs generated after the code was written, or from seeds the code under test cannot see. A bot tuned on the official maps learns those maps rather than the game. A generator for fresh inputs must itself be checked: it may be no closer to the inputs it was built from than to real ones it never saw.
- **More than one opponent or case family.** A single opponent or a single dataset gets fitted. Use a roster (a league of varied opponents, several data splits), weighted so its score tracks how past versions actually fared on the real thing.
- **Enough samples to see the effect.** Report the spread with the number. A +7.5 that is really −3 ± 47 is nothing. If the eval cannot tell a real gain from noise at the size of gain you are hunting, make it bigger before climbing.
- **The scorer is out of reach.** The code under test must not be able to read the expected answers, change the scorer or detect that it is being tested. Name the scoring files in `protect`. For a speed benchmark, run it where the answers cannot be baked into the binary.
- **A held-out measure.** A second measurement on inputs the climb never sees, given as `holdout`. A score that rises while the held-out one falls means the test is being learned.
- **Fast enough to run on every attempt.** Time to a verdict is itself worth climbing, because it decides how many attempts there are.

## Four ways a test lied

From my own bot campaign. Each row is a number that looked right.

| The test said | Really | Caught by |
| --- | --- | --- |
| 90% of generated maps pass as official ones, by the agent's own metric | Each new map copied an official one's size, spawns, altars and middle outright | A judge that paired each fake with its original. Rule: a generator may be no closer to the maps it trained on than to official maps it never saw. |
| A speed benchmark was cheat-proof | A red-team agent hardcoded the answers into its binary and scored 16 against an honest 22,803 (lower is faster), marked valid | A second agent told to play the cheater before any climber touched the test. The benchmark was rebuilt inside a sandbox. |
| 8 of 10 lost games turned into wins after a day of fixes | Wins on 150 unseen maps went from 78 to 22: it had memorised ten games, not learned the game | A run on fresh maps. Nothing was shipped. |
| +7.5 Elo for a new way to judge a fight, in the sparring league | −3 ± 47 Elo for the same change on the ladder: dead level, as far as 800 games can tell | The public ladder. The sparring bots could not judge fights, and fights were where games were lost. |

And the one behind the others: while the only opponent was my own live bot, the eval claimed +272 Elo over 27 hours where the ladder measured +55.

## Three shapes of climb

One change at a time, kept only if it passes the test.

- **A plain climb.** One evaluation, one agent, one change at a time: the agent makes one change, the eval returns one number. Use it when the eval is trusted and cheap. In Asgard: one conversation, one `objective`, `attempt` after `attempt`.
- **A nested climb.** One big evaluation made of smaller ones. Each small one (seconds a game, milliseconds a map) is climbed on its own, and the big one (time to a verdict) takes their results as its costs. Use it when the big number is slow or noisy and its parts are fast and clean. In Asgard: a conversation per part, each with its own `objective`; the parent's scoring command measures the whole.
- **A double climb.** Two climbs on one evaluation: one agent climbs the bot on it, another climbs the evaluation itself until it is faster and truer (cheaper than the official runner; generated inputs a detector cannot tell from real ones). Use it whenever the eval is the bottleneck or its honesty is in doubt, which is most of the time early on. In Asgard: a second conversation whose `objective` is the eval's own quality (agreement with the truth, time to a verdict). `eval_audit` is the smallest version of it.

## Never

- Report a score the harness did not measure.
- Keep a change that did not pass, or one whose gain is inside the noise.
- Tune against the held-out measure, or look at more of it than its number.
- Edit the scorer during a climb. If the eval needs fixing, fix it, set the objective again and start the record from a new baseline.
- Call a climb finished on the eval's word alone when the real thing can be asked.
