# Execution and the web: history

> Status: **completed**. Dated findings, measurements and what was tried, moved word for word out of [the design doc](../../design-docs/execution-and-web.md) on 2026-12-02, when the design docs were split into rules, how it works, and history. Nothing here is a rule; the doc says how the thing works now.


## General

- `loginPath()` discovers PATH by running the login shell, which means running the user's login files, and it used to do that as `$SHELL -lic` outside any profile — `-i` sources `.zshrc` as well, and outside `sandbox-exec` all of it ran with the home directory writable and the network open, before the isolated command it was preparing for had started.
- `engine.cancel()` kills live children as well as aborting the provider request; stopping used to return control while the command carried on against the user's files.
- Trust-once was the first design and the user asked for the prompt instead (2026-12-01): a yes to `ls` was being read as a yes to everything after it.
- The first version matched `fc`/`fd` and stopped, which left `fe80::` link-local, IPv4-mapped IPv6 in both spellings, `100.64/10`, `198.18/15`, `255.255.255.255` and `[::]` all reachable — found by running them, not by reading the pattern.
- Until 2026-12-02 the check was followed by `fetch`, which resolved the name a second time, and the gap between the two answers is what DNS rebinding uses; the built-in fetch has no supported way to fix the address, which is why the direct fetcher no longer uses it.
- The body cap reads with the limit applied as bytes arrive and cancels the stream; it used to run `response.text()` to completion first and then measure `String.length`, so the limit bounded what was kept rather than what was downloaded, and cut multi-byte text in the wrong place.
