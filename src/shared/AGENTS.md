# src/shared: rules for this folder

Read with the root [AGENTS.md](../../AGENTS.md). `types.ts` is the one file both processes import.

- It imports `zod` and nothing else. (no test: held by review)
- Every IPC argument and every setting has a schema here, and main validates against it again. Test: "arguments that do not match the schema are refused, the handler is not called, and the message names the field".
- `SettingsSchema` is strict. A new key gets a default in `DEFAULT_SETTINGS`, so a config from an older build still loads. Test: "a config written by an older build gains the new defaults".
- A key that is removed goes in `RETIRED_KEYS`, so an older config that still carries it loads. Test: "ordinary turns stay on the quick tier with a stable tool list, and a config that still carries the removed one-loop and mesh keys loads".
- A default that is replaced goes in `RETIRED_DEFAULTS`; a value the user chose is never moved. Test: "a stored ceiling this app shipped is migrated, a chosen one is kept".
- `PRIVATE_SAFE` is the single list of providers that may receive private memory. Test: "all non-Claude read tools block private data and filtered searches omit it".
- Anything the renderer needs from main's logic (a threshold such as `strained`) lives here, not in `src/main`. (no test: held by review)
