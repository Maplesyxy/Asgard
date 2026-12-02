# tests: rules for this folder

Read with the root [AGENTS.md](../AGENTS.md).

- A new test file is listed in `tests/index.ts`; nothing is appended to `tests/core.test.ts` by a second writer. (no test: a file that is not listed does not run)
- Real in-memory SQLite and scripted transports. Never a live or paid call. (no test: held by review)
- A guarantee is held by a test that attempts the escape, not one that reads the code. Test: "the sandbox cannot write outside its workspace".
- Sandbox tests run real commands and assert on exit codes. Test: "the sandbox runs a command and returns its real exit code".
- Never test against the real data folder; a run that needs a profile uses a scratch one. (no test: held by review)
- A title says what must hold, in a sentence, so a failure reads as the broken rule. (no test)
- The docs are tested too: links, the generated index, plan status lines, and that names and paths in backticks exist. Test: "this repository's own docs name no path or code that is gone".
- The nested AGENTS.md files quote test titles; a title that no longer exists fails. Test: "every test a nested AGENTS.md names exists".
- `npm run test:ui` drives the built app and is separate from `npm test`. (no test)
