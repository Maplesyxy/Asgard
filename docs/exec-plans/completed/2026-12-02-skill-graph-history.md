# The skill graph: history

> Status: **completed**. Dated findings, measurements and what was tried, moved word for word out of [the design doc](../../design-docs/skill-graph.md) on 2026-12-02, when the design docs were split into rules, how it works, and history. Nothing here is a rule; the doc says how the thing works now.


## General

- The first real run through the executor found this on 2026-12-02.
- Measured on that run: the first query, fetching the model, took 10.7 s; the next, offline, 1.5 s.
- Not chosen: calling the graph's Python through a bare `spawn` (a second process runner in Asgard, outside the sandbox); reading `repos.json` and embedding in-process (a second implementation of the graph to keep in step with the first); auto-adding when a repository is mentioned (the user said to ask every time, 2026-11-29).
