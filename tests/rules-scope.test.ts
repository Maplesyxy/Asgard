import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { MEMORY_HEADER, PREFERENCE_SCOPE } from "../src/main/engine";

test("standing rules are introduced with their scope, and a new preference has to state when it applies", () => {
  // Every rule is loaded into every turn, so the header is the only place
  // that can say a teaching rule is not for a task question.
  assert.match(MEMORY_HEADER, /^\n\nAPPROVED STANDING MEMORY \(/);
  assert.match(
    MEMORY_HEADER,
    /applies only to the kind of request it is about/,
  );
  assert.match(MEMORY_HEADER, /does not apply when the user asks for a task/);
  assert.match(PREFERENCE_SCOPE, /Start its content with when it applies/);
  assert.match(
    PREFERENCE_SCOPE,
    /not when it was a request about this session/,
  );
  // The instruction is in the prompt that writes proposed rules.
  const source = readFileSync("src/main/engine.ts", "utf8");
  assert.match(
    source,
    /Only include NEW decisions and preferences\." \+\s+PREFERENCE_SCOPE/,
  );
});

import { recallRules } from "../src/main/context";

const teach = {
  title: "Teach via structure plus concept checks",
  content:
    "Explain solutions by tying code shape to the data definition (one cond branch per clause, recursion where the definition recurses), call out specific traps, and end with concept-check questions including a proof exercise rather than only supplying the answer.",
};
const honest = {
  title: "Do not claim untested code was run",
  content: "Say plainly when code was written but not executed.",
};
// Forty unrelated notes, so "code" and "write" are common and "recursion" is not.
const corpus = [
  ...Array.from(
    { length: 40 },
    (_, i) => `note ${i} about code and how to write it`,
  ),
  teach.title + " " + teach.content,
  honest.title + " " + honest.content,
];

test("a rule is recalled only into a conversation about its subject", () => {
  // The question that showed the bug: nothing in it is what the rule is about.
  assert.deepEqual(
    recallRules(
      "what type of prediction markets are the easiest to algo trade? write the code",
      [teach, honest],
      corpus,
    ),
    [],
  );
  // A conversation that is about it shares rare words with it.
  assert.deepEqual(
    recallRules(
      "in racket, write a recursion over this data definition with one cond branch per clause",
      [teach, honest],
      corpus,
    ),
    [teach],
  );
  // Sharing only common words is not enough, however many.
  assert.deepEqual(
    recallRules("write a note about the code", [honest], corpus),
    [],
  );
  // And never more than the limit.
  assert.equal(
    recallRules(
      "recursion over a data definition, cond branch per clause",
      [teach, { ...teach }, { ...teach }, { ...teach }],
      corpus,
    ).length,
    3,
  );
});
