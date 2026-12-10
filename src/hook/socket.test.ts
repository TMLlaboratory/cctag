import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { once } from "node:events";
import { createConnection, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPermissionHook } from "./cli.js";
import type { HookDecision, HookPermissionInput } from "./permission.js";
import { startHookServer, type HookPermissionHandler } from "./socket.js";

const INPUT = {
  session_id: "s1",
  hook_event_name: "PermissionRequest",
  tool_name: "Bash",
  tool_input: { command: "mkdir x" },
  permission_suggestions: [],
};

async function listening(server: Server): Promise<Server> {
  if (!server.listening) await once(server, "listening");
  return server;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

test("the hook prints the decision of the Spoke that relays its terminal", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cctag-hook-"));
  const asked: string[] = [];
  const relaying: HookPermissionHandler = {
    offerHookPermission(paneId, _input, reply) {
      asked.push(paneId);
      setTimeout(() => reply({ behavior: "allow" }), 20);
      return () => {};
    },
  };
  const passing: HookPermissionHandler = { offerHookPermission: () => null };
  const servers = [
    await listening(startHookServer(join(dir, "hook-a.sock"), () => relaying)),
    await listening(startHookServer(join(dir, "hook-b.sock"), () => passing)),
  ];
  try {
    const out = await runPermissionHook(JSON.stringify(INPUT), { HC_TERMINAL_ID: "t7" }, dir);
    assert.deepEqual(JSON.parse(out), {
      hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
    });
    assert.deepEqual(asked, ["hc:t7"]);
  } finally {
    for (const server of servers) server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the hook prints nothing when no Spoke relays it, outside herdr-core, or with no Spoke running", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cctag-hook-"));
  const server = await listening(startHookServer(join(dir, "hook-a.sock"), () => null));
  try {
    assert.equal(await runPermissionHook(JSON.stringify(INPUT), { HC_TERMINAL_ID: "t7" }, dir), "");
    assert.equal(await runPermissionHook(JSON.stringify(INPUT), {}, dir), "");
    assert.equal(await runPermissionHook(JSON.stringify({ ...INPUT, hook_event_name: "PreToolUse" }), { HC_TERMINAL_ID: "t7" }, dir), "");
    assert.equal(await runPermissionHook(JSON.stringify(INPUT), { HC_TERMINAL_ID: "t7" }, join(dir, "missing")), "");
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the Spoke learns when the hook goes away before an answer", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cctag-hook-"));
  let gone = 0;
  let offered: HookPermissionInput | null = null;
  const holding: HookPermissionHandler = {
    offerHookPermission(_paneId, input, _reply: (d: HookDecision | null) => void) {
      offered = input;
      return () => {
        gone += 1;
      };
    },
  };
  const path = join(dir, "hook-a.sock");
  const server = await listening(startHookServer(path, () => holding));
  try {
    // A hook process that goes away before the answer closes its post.
    const hook = createConnection(path);
    await once(hook, "connect");
    hook.write(`${JSON.stringify({ paneId: "hc:t7", input: INPUT })}\n`);
    for (let i = 0; i < 50 && !offered; i++) await sleep(10);
    assert.ok(offered);
    assert.equal(gone, 0);
    hook.destroy();
    for (let i = 0; i < 50 && gone === 0; i++) await sleep(10);
    assert.equal(gone, 1);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("each concurrent hook prints only its decision and an expired hook exits with empty stdout", async t => {
  const dir = mkdtempSync(join(tmpdir(), "hook-"));
  const requests = new Map<string, (decision: HookDecision | null) => void>();
  let offers = 0;
  let ready!: () => void;
  const allOffered = new Promise<void>(resolve => { ready = resolve; });
  const servers: Server[] = [];
  t.after(() => {
    for (const server of servers) server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  for (const name of ["paired", "unpaired"]) {
    servers.push(await listening(startHookServer(join(dir, `hook-${name}.sock`), () => ({
      offerHookPermission(_pane, input, reply) {
        if (name === "paired") requests.set(input.tool_name, reply);
        if (++offers === 6) ready();
        return name === "paired" ? () => {} : null;
      },
    }))));
  }
  const run = (tool_name: string) => runPermissionHook(JSON.stringify({ ...INPUT, tool_name }), { HC_TERMINAL_ID: "t7" }, dir);
  const outputs = Promise.all([run("Bash"), run("AskUserQuestion"), run("ExitPlanMode")]);
  await allOffered;
  const answer = { behavior: "allow" as const, updatedInput: { questions: [], answers: { "Fruit?": "Apple, Cherry" } } };
  requests.get("ExitPlanMode")!({ behavior: "deny", message: "Revise" });
  requests.get("AskUserQuestion")!(answer);
  requests.get("Bash")!(null);
  const [expired, question, plan] = await outputs;
  assert.equal(expired, "");
  assert.deepEqual(JSON.parse(question).hookSpecificOutput.decision, answer);
  assert.deepEqual(JSON.parse(plan).hookSpecificOutput.decision, { behavior: "deny", message: "Revise" });
});

test("the Spoke makes the socket directory private even when it already exists", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cctag-hook-"));
  chmodSync(dir, 0o755);
  const server = await listening(startHookServer(join(dir, "hook-a.sock"), () => null));
  try {
    assert.equal(statSync(dir).mode & 0o777, 0o700);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
