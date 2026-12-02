import assert from "node:assert/strict";
import test from "node:test";
import {
  applyCitations,
  checkResearch,
  CITATION_AGENT,
  GUEST_ROLE,
  RESEARCH_BATCHES,
} from "../src/main/engine";
import { fixture, req } from "./core.test";

const page = (url: string, digest: string) => async () => ({
  result: { url, title: "A", digest },
  tokens: 0,
  cost: 0,
});
const brief = (label: string) => ({
  role: "researcher",
  label,
  task: `Objective: ${label}. Output: claims with URL and quote. Sources: primary. Boundary: this facet only.`,
});
const longClaim =
  'Claim: the limit is 5 requests a second. Source: https://docs.example/a. Quote: "at most five requests per second". A mirror says the same at https://other.example/unopened, which I did not open. Nothing else on the page bears on the question that was asked.';

test("a deep research turn runs in counted batches: the plan is kept, the lead is told to judge each result, and a third batch is refused", async () => {
  const f = fixture([
    {
      text: "Plan: two facets, the limit first.",
      toolCalls: [{ id: "d1", name: "delegate", input: brief("facet a") }],
    },
    {
      text: "Opening the page.",
      toolCalls: [
        {
          id: "f1",
          name: "fetch_url",
          input: { url: "https://docs.example/a", looking_for: "the limit" },
        },
      ],
    },
    { text: longClaim },
    {
      text: "The burst rule is still open.",
      toolCalls: [{ id: "d2", name: "delegate", input: brief("facet b") }],
    },
    { text: "Nothing found." },
    {
      text: "One more try.",
      toolCalls: [{ id: "d3", name: "delegate", input: brief("facet c") }],
    },
    { text: "The limit is 5 requests a second (https://docs.example/a)." },
    {
      text: "The limit is 5 requests a second (https://docs.example/a). [1]\n\nSources\n[1] A - https://docs.example/a",
    },
  ]);
  f.settings.save({ ...f.settings.get(), webAccess: true }, {});
  (f.engine as any).fetchUrl = page(
    "https://docs.example/a",
    "at most five requests per second",
  );
  const session = f.store.newSession("", false);
  const saved = await f.engine.send(
    req(session.id, { text: "What is the rate limit?", deepResearch: true }),
  );
  const set = f.settings.get();
  const blocks = (i: number) => f.requests[i].messages.at(-1)!.content as any[];
  const results = (i: number) =>
    blocks(i).filter((b) => b.type === "tool_result");
  const note = (i: number) =>
    blocks(i)
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join(" ");
  // The lead is the deep tier; the researcher reads on the quick model.
  assert.equal(f.requests[0].tier, "deep");
  assert.equal(f.requests[1].model, set.anthropicQuickModel);
  assert.notEqual(set.anthropicQuickModel, set.anthropicWorkerModel);
  // After the first batch: the mechanical check rides with the result, and
  // the lead is told it is the supervisor and may send one more batch.
  assert.match(results(3)[0].content, /"checked"/);
  assert.match(results(3)[0].content, /"pagesOpened":1/);
  assert.match(results(3)[0].content, /other\.example\/unopened/);
  assert.match(
    note(3),
    /Research batch 1 of 2 is back, and you are its supervisor/,
  );
  // After the second: a researcher that read nothing is marked thin, and the
  // lead is told there is no third batch.
  assert.match(results(5)[0].content, /"thin":true/);
  assert.match(note(5), /last research batch/);
  // The third is refused before anything is spent on it.
  assert.equal(results(6)[0].is_error, true);
  assert.match(
    results(6)[0].content,
    new RegExp(`limited to ${RESEARCH_BATCHES} batches`),
  );
  assert.ok(
    !f.requests.some((r) => JSON.stringify(r.messages[0]).includes("facet c")),
    "no researcher was started for the refused batch",
  );
  // The plan the turn started from is on disk, written by code.
  const plan = f.store.read(
    `/sessions/${session.date}/${session.id}/research-plan`,
  );
  assert.match(plan.content, /Plan: two facets, the limit first\./);
  assert.match(plan.content, /\[researcher\] facet a/);
  assert.doesNotMatch(plan.content, /facet b/);
  // The citation pass ran on the quick tier and its marks were accepted.
  const pass = f.requests.at(-1)!;
  assert.equal(pass.system, CITATION_AGENT);
  assert.equal(pass.tier, "quick");
  assert.match(
    saved.messages.at(-1)!.content,
    /second \(https:\/\/docs\.example\/a\)\. \[1\]\n\nSources\n\[1\] A/,
  );
  f.store.close();
});

test("a citation pass that rewords the answer, lists a page nobody read, or marks nothing is set aside", () => {
  const answer = "The limit is 5 a second. Bursts are allowed.";
  const pages = ["https://docs.example/a"];
  const good =
    "The limit is 5 a second. [1] Bursts are allowed.\n\nSources\n[1] A - https://docs.example/a";
  assert.deepEqual(applyCitations(answer, good, pages), {
    text: good,
    ok: true,
    why: "",
  });
  // Markdown heading and bold forms of the section are the same section.
  assert.equal(
    applyCitations(
      answer,
      good.replace("\n\nSources\n", "\n\n## Sources\n"),
      pages,
    ).ok,
    true,
  );
  for (const [bad, why] of [
    [
      "The limit is 6 a second. [1] Bursts are allowed.\n\nSources\n[1] A - https://docs.example/a",
      /reworded/,
    ],
    [
      "The limit is 5 a second. [1] Bursts are allowed.\n\nSources\n[1] B - https://elsewhere.example/b",
      /was not read/,
    ],
    [
      "The limit is 5 a second. Bursts are allowed.\n\nSources\n[1] A - https://docs.example/a",
      /nothing was marked/,
    ],
    ["The limit is 5 a second. [1] Bursts are allowed.", /no Sources section/],
  ] as const) {
    const r = applyCitations(answer, bad, pages);
    assert.equal(r.ok, false);
    assert.equal(r.text, answer, "the lead's answer stands");
    assert.match(r.why, why);
  }
});

test("the check on a researcher's result counts what it opened and names what it cites without opening", () => {
  const c = checkResearch(longClaim, ["https://docs.example/a"]);
  assert.equal(c.pagesOpened, 1);
  assert.equal(c.addressesCited, 2);
  assert.deepEqual(c.citedButNotOpened, ["https://other.example/unopened"]);
  assert.equal(c.thin, false);
  assert.equal(checkResearch(longClaim, []).thin, true, "nothing opened");
  assert.equal(
    checkResearch("Nothing found.", ["https://docs.example/a"]).thin,
    true,
    "nothing said",
  );
});

test("deep research with another provider picked is still led by Claude, with that provider seated as a researcher", async () => {
  const f = fixture([{ text: "Done." }, { text: "Briefly: done." }]);
  const session = f.store.newSession("", false);
  const saved = await f.engine.send(
    req(session.id, {
      text: "Compare the two.",
      deepResearch: true,
      route: "chatgpt",
    }),
  );
  assert.equal(f.requests[0].provider, "claude");
  assert.equal(f.requests[0].tier, "deep");
  const delegate = (f.requests[0].tools ?? []).find(
    (t) => t.name === "delegate",
  )!;
  assert.ok(delegate, "the lead can send researchers");
  assert.match(JSON.stringify(delegate), new RegExp(`"${GUEST_ROLE}"`));
  assert.match(delegate.description, /ChatGPT researcher/);
  assert.match(
    saved.messages.at(-1)!.meta!.reason,
    /Claude leads and checks the work; ChatGPT works as a researcher/,
  );
  // Without deep research the picked provider answers itself, as before, and
  // the seat is gone.
  await f.engine.send(
    req(session.id, { text: "And briefly?", route: "chatgpt" }),
  );
  assert.equal(f.requests.at(-1)!.provider, "chatgpt");
  assert.ok(
    !(
      f.engine.availableRoles(f.store.session(session.id)) as { id: string }[]
    ).some((r) => r.id === GUEST_ROLE),
  );
  // With no Anthropic key the turn says so, and says what to do.
  const g = fixture([{ text: "unused" }]);
  (g.engine as any).hasKey = (p: string) => p !== "claude";
  await assert.rejects(
    () =>
      g.engine.send(
        req(g.store.newSession("", false).id, {
          deepResearch: true,
          route: "chatgpt",
        }),
      ),
    /Deep research is led by Claude, and no Anthropic key is stored.*switch Deep research off to ask ChatGPT directly/,
  );
  assert.equal(g.requests.length, 0);
  f.store.close();
  g.store.close();
});

import {
  dryTransport,
  JUDGE_RUBRIC,
  parseJudge,
  runSuite,
  summarise,
} from "../evals/run";
import { TASKS_RESEARCH } from "../evals/tasks-research";

test("the rubric judge's reply is a score only when it is well formed, and a judged run reports its mean beside the pass rate", async () => {
  const good = parseJudge(
    'Here: {"accuracy":1,"citations":0.5,"completeness":1,"sources":0.5,"efficiency":1,"notes":"one weak source"}',
  )!;
  assert.equal(good.overall, 0.8);
  assert.equal(good.notes, "one weak source");
  // Malformed is no score, never a zero that would drag a mean down.
  for (const bad of [
    "no json here",
    '{"accuracy":1}',
    '{"accuracy":2,"citations":1,"completeness":1,"sources":1,"efficiency":1}',
    '{"accuracy":"high","citations":1,"completeness":1,"sources":1,"efficiency":1}',
  ])
    assert.equal(parseJudge(bad), null, bad);
  // The dry transport answers the judge's own prompt, so the plumbing runs free.
  const asked = await dryTransport().complete({
    provider: "claude",
    system: JUDGE_RUBRIC,
    messages: [],
    maxTokens: 10,
    purpose: "eval-judge",
  });
  assert.ok(parseJudge(asked.text));
  const rows = await runSuite(
    { name: "deep", deepResearch: true },
    false,
    TASKS_RESEARCH.slice(0, 2),
    true,
  );
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.judge?.overall === 0.5));
  const summary = summarise("deep", rows);
  assert.equal(summary.judge?.tasks, 2);
  assert.equal(summary.judge?.overall, 0.5);
  // Without the flag nothing is judged and the summary says so.
  const plain = await runSuite(
    { name: "quick" },
    false,
    TASKS_RESEARCH.slice(0, 1),
  );
  assert.equal(summarise("quick", plain).judge, null);
});
