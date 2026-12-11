import assert from "node:assert/strict";
import test from "node:test";
import { parseSessionList, sessionURL } from "./faros.mjs";

test("parses Copilot session rows with and without a project", () => {
  const rows = parseSessionList([
    '5af71bc8736c158da07618bff1334d4e\tcopilot \tparent   \t\t      15 in /     2212 out\t"Explore Codebase Structure"',
    'session-2\tcopilot\tchild\t/Users/test/Project\t1,024 in / 90 out\t"Ship \\"small\\" fix"',
  ].join("\n"));

  assert.deepEqual(rows, [
    {
      id: "5af71bc8736c158da07618bff1334d4e",
      provider: "copilot",
      kind: "parent",
      project: null,
      inputTokens: 15,
      outputTokens: 2212,
      title: "Explore Codebase Structure",
    },
    {
      id: "session-2",
      provider: "copilot",
      kind: "child",
      project: "/Users/test/Project",
      inputTokens: 1024,
      outputTokens: 90,
      title: 'Ship "small" fix',
    },
  ]);
});

test("ignores malformed and non-Copilot rows", () => {
  assert.deepEqual(parseSessionList("bad\nabc\tclaude\tparent\t0 in / 0 out\tTitle"), []);
});

test("builds a constrained Faros Desktop session URL", () => {
  assert.equal(sessionURL("abc-123"), "faros://session?id=abc-123");
  assert.throws(() => sessionURL("abc&launch=other"), /invalid session id/);
});
