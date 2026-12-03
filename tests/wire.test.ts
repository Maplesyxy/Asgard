import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../src/main/engine";
import {
  WireMessage,
  anthropicMessages,
  openAIMessages,
} from "../src/main/providers";

// The engine keeps notes on its own messages (a cache breakpoint, results
// reduced to pointers). A provider is sent a message, not the notes: one
// unknown field is a refused request, and scripted transports never see it.
const longTurn = (): WireMessage[] => {
  const messages: WireMessage[] = [{ role: "user", content: "Do the work." }];
  for (let i = 0; i < 8; i++) {
    messages.push({
      role: "assistant",
      content: [
        { type: "text", text: "Next." },
        { type: "tool_use", id: "t" + i, name: "run", input: { command: "x" } },
      ],
    });
    messages.push({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "t" + i, content: "y".repeat(900) },
      ],
    });
  }
  return messages;
};

test("a message whose results were cleared reaches a provider with no bookkeeping fields on it", () => {
  const messages = longTurn();
  const dropped = Engine.clearStaleResults(messages, 2, 1);
  assert.ok(dropped > 0);
  assert.ok(messages.some((m) => m.cleared));
  messages[messages.length - 1].cache = true;
  for (const sent of [
    anthropicMessages(messages),
    openAIMessages(messages, "deepseek"),
  ])
    for (const m of sent) {
      assert.deepEqual(
        Object.keys(m).filter((k) => !["role", "content"].includes(k)),
        [],
        JSON.stringify(Object.keys(m)),
      );
    }
  // The breakpoint became the provider's own marker, on the last block.
  const last = anthropicMessages(messages).at(-1)!.content.at(-1);
  assert.deepEqual(last.cache_control, { type: "ephemeral" });
});
