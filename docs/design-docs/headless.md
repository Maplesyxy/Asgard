---
description: The loopback port, its token and what it cannot approve
covers: [src/main/headless.ts, src/main/index.ts]
tests: yes
live: health, auth and exit-on-parent probed 2026-12-01; two real turns 2026-12-02 (free pool model)
reviewed: 2026-12-02
---
# Headless

Code: src/main/headless.ts, src/main/index.ts.

## Rules

- The port is loopback only, every request needs the bearer token, and one with an `Origin` header or a non-loopback `Host` is refused. Test: "the headless port refuses callers without the token, and browsers".
- Nothing headless can approve anything. Test: "a headless turn cannot approve anything: a command on the user's files is refused".
- A turn is validated, and cannot attach files or mark itself automatic. Test: "the headless port validates a turn and cannot attach files or mark it automatic".
- Health costs nothing; a turn needs the token. Test: "the headless port answers health and runs a turn for a caller with the token".

## How it works

`--headless` (or `ASGARD_HEADLESS=1`) starts the engine with no window and serves `GET /health`, `POST /v1/send` and `POST /v1/cancel` on 127.0.0.1. It prints one `ASGARD_READY {url, pid, token}` line; `--watch-stdin` makes it exit when the parent's pipe closes; `ASGARD_PORT`, `ASGARD_TOKEN` (then not echoed) and `ASGARD_USER_DATA` (a separate data folder) are read from the environment. It is still Electron, because the credentials are sealed with safeStorage. Every request needs the bearer token; one with an `Origin` header or a non-loopback `Host` is refused, which between them keep a web page in the user's browser off the port.

Nothing headless can approve anything: `askUser` answers no without a window, so a headless turn cannot run a command on the user's files, pass a spend ceiling or start an improvement run. Sessions are left open on quit rather than compacted.

## History

- Nothing dated has been recorded for this domain yet.
