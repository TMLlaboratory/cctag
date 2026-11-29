import { test } from "node:test";
import assert from "node:assert/strict";
import { submitClaudeComposer } from "./submit-claude-composer.js";
import { CoreNotRunning, SubmitRefused } from "./types.js";

const CTX = { cancelled: () => false } as Parameters<typeof submitClaudeComposer>[1];
const noWrites = {
  key: async () => assert.fail("no key may be pressed"),
  send: async () => assert.fail("nothing may be sent"),
};

test("a stopped core before any key is reported as such, not as an unread screen", async () => {
  await assert.rejects(
    submitClaudeComposer("go", CTX, { ...noWrites, read: async () => { throw new CoreNotRunning("herdr-core is not running"); } }),
    (error) => error instanceof CoreNotRunning,
  );
});

test("the wait for the stash marker starts once the first paint after Ctrl+S is read", async () => {
  const views = [
    { content: "draft", stashed: false, idle: true },
    { content: "draft", stashed: false, idle: true },
    { content: "empty", stashed: true, idle: true },
  ] as const;
  let reads = 0;
  const outcome = await submitClaudeComposer("go", CTX, {
    read: async () => {
      // The first read after the key is slower than the whole budget.
      if (reads === 1) await new Promise((resolve) => setTimeout(resolve, 600));
      return views[Math.min(reads++, views.length - 1)]!;
    },
    key: async () => undefined,
    send: async (composer) => ({ status: "started", draftStashed: composer.stash === "stashed" }),
  });
  assert.deepEqual(outcome, { status: "started", draftStashed: true });
  assert.equal(reads, 3);
});

test("an unreadable draft is refused as a draft with no key", async () => {
  await assert.rejects(
    submitClaudeComposer("go", CTX, { ...noWrites, read: async () => ({ content: "unreadable", stashed: false, idle: true }) }),
    (error) => error instanceof SubmitRefused && error.reason === "draft",
  );
});
