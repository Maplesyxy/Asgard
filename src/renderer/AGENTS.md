# src/renderer: rules for this folder

Read with the root [AGENTS.md](../../AGENTS.md). One line per rule, each with the test that holds it or a plain "no test". The interface run is `npm run test:ui` ([interface-tests](../../docs/design-docs/interface-tests.md)); it is not part of `npm test`.

- The renderer imports from `src/shared/types.ts` and from nowhere in `src/main`. (no test: held by review)
- It has no Node and no network: everything goes through `window.asgard`. Test: `npm run test:ui`, the bridge check.
- It learns only whether a key exists, never the key. Test: "safeStorage envelope stores ciphertext and never returns saved key".
- Attachment contents never reach it; it holds descriptors and echoes ids back on send. Test: "attachments are inlined once, stored as artifacts, and consumed".
- Reasoning is kept in component state for the open session only. Test: "reasoning reaches the renderer once but is never written to disk".
- Model output is untrusted: raw HTML is skipped, links render inert and images are not loaded. (no test)
- A page or drawing in the side panel is shown in a frame with an empty sandbox, so nothing in it runs. Test: `npm run test:ui`, the split-view check.
- The page never navigates and never opens a window; pop-out and download go through main. (no test: the handlers are exercised only by running the app)
- Copy goes through `copyText` in main, because the page is denied the clipboard. (no test)
- Interface decisions with a look to them are made on a swipe deck of live demos, not in the code ([side-panel](../../docs/design-docs/side-panel.md)). (no test)
- Headings name the thing and the next line says what it does; no taglines. (no test)
