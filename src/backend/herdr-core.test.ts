import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, Socket, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseClaudeHcComposer } from "../agents/claude/composer.js";
import { CommandHandler } from "../commands.js";
import type { Notifier } from "../notifier.js";
import type { Pairing, PairingStore } from "../pairing.js";
import { TurnEngine } from "../turn.js";
import { claudeDriver } from "../agents/claude/driver.js";
import { codexDriver, HC_CODEX_SHARED_SERVER_NOTICE, parseVerifiedHcCodexPrompt } from "../agents/codex/driver.js";
import { submitRefusedText } from "./submit-notice.js";
import { stripSidePane } from "./side-pane.js";
import { HcBackend, HC_TYPED_TEXT_UNSUPPORTED, HC_UNSUPPORTED_AGENTS_NOTICE, type HcBackendOptions } from "./herdr-core.js";
import { createTerminals, type SubmitContext, type Terminals } from "./index.js";
import type { VerifiedPrompt } from "./prompt.js";
import { BackendUnavailable, CoreNotRunning, ExpectationLost, SubmitRefused, WriteOutcomeUnknown, type AgentRef } from "./types.js";

const FIXTURES = new URL("../agents/claude/__fixtures__/", import.meta.url);
const QUESTION_SCREEN = JSON.parse(readFileSync(new URL("hc-question.screen.json", FIXTURES), "utf8")) as { text: string };
const PLAN_SCREEN = JSON.parse(readFileSync(new URL("hc-plan-approval.screen.json", FIXTURES), "utf8")) as { text: string };
const CODEX_FIXTURES = new URL("../agents/codex/__fixtures__/", import.meta.url);
const CODEX_IDLE = JSON.parse(readFileSync(new URL("hc-idle.screen.json", CODEX_FIXTURES), "utf8")) as { text: string };
const CODEX_APPROVAL = JSON.parse(readFileSync(new URL("hc-approval.screen.json", CODEX_FIXTURES), "utf8")) as { text: string };
const MODEL_SWITCH = JSON.parse(
  readFileSync(new URL("hc-model-switch-confirmation.screen.json", FIXTURES), "utf8"),
) as { text: string; capture: { status: string } };
const MODEL_RESULT = JSON.parse(readFileSync(new URL("hc-model-result.screen.json", FIXTURES), "utf8")) as { text: string };
const PAINTS = JSON.parse(readFileSync(new URL("hc-composer.ansi.json", FIXTURES), "utf8")) as Record<string, string>;
const NATIVE_PAINT = JSON.parse(readFileSync(new URL("hc-alternate-native-composer.ansi.json", FIXTURES), "utf8")) as {
  frame: string; cols: number; rows: number;
};
const FULLSCREEN = JSON.parse(readFileSync(new URL("hc-fullscreen-composer.ansi.json", FIXTURES), "utf8")) as {
  cols: number; rows: number; paints: Record<string, string>;
};
const SHAPES = JSON.parse(readFileSync(new URL("hc-composer-shapes.ansi.json", FIXTURES), "utf8")) as {
  cols: number; rows: number; paints: Record<string, string>;
};
const BACKGROUND = JSON.parse(readFileSync(new URL("hc-background-shells.ansi.json", FIXTURES), "utf8")) as {
  cols: number; rows: number; frame: string; get: { records: Record<string, unknown> };
};
const BACKGROUND_AGENT = JSON.parse(readFileSync(new URL("hc-background-agent.ansi.json", FIXTURES), "utf8")) as {
  cols: number; rows: number; frame: string; get: { records: Record<string, unknown> };
};
const EMPTY = PAINTS["review-empty"]!;
const DRAFT = PAINTS["caret-middle"]!;
const STASHED = PAINTS["review-stashed"]!;
const SUBMIT_TERMINAL = { address: "t1", agent: "claude-code", status: "idle", pid: 101 };

interface FakeTerminal {
  address: string;
  agent?: string;
  state?: string;
  status?: string | null;
  pid?: number;
  foregroundName?: string;
  argv?: string[];
  kind?: string;
  turn?: number;
  statusMs?: number;
  name?: string | null;
  title?: string;
  records?: Record<string, unknown>;
}

interface Fake {
  bin: string;
  socket: string;
  sessionsDir: string;
  calls(): { args: string[]; env: Record<string, string | undefined> }[];
  setTerminal(changes: Partial<FakeTerminal>): void;
  startCore(): Promise<void>;
  cleanup(): Promise<void>;
}

/**
 * A stand-in for `hc` that answers from a JSON table, errors the way hc does
 * (a JSON error on stderr and a non-zero exit), and records every call with
 * the HC_* variables it saw.
 */
function fakeHc(
  terminals: FakeTerminal[],
  options: {
    screens?: string[];
    incomplete?: boolean;
    /** A fullscreen program: a read with history lines is incomplete, the screen alone is complete. */
    noHistory?: boolean;
    paints?: string[];
    size?: { cols: number; rows: number };
    changedAt?: number;
    legacySession?: boolean;
    send?: Record<string, unknown> | { error: { kind: string; message: string } };
  } = {},
): Fake {
  const dir = mkdtempSync(join(tmpdir(), "cctag-hc-"));
  const bin = join(dir, "hc");
  const callsFile = join(dir, "calls.jsonl");
  const terminalChanges = join(dir, "terminal-changes.json");
  const readCount = join(dir, "read-count");
  const sessionsDir = join(dir, "sessions");
  mkdirSync(sessionsDir);
  for (const t of terminals) {
    if (t.pid !== undefined) {
      writeFileSync(join(sessionsDir, `${t.pid}.json`), JSON.stringify({ sessionId: `session-${t.pid}`, cwd: `/repo/${t.address}`, ...(options.legacySession ? {} : { pid: t.pid, startedAt: 101_000 }) }));
    }
  }
  const script = `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const ops = args.includes("--") ? args.slice(args.indexOf("--") + 1) : [];
const env = { HC_TERMINAL_ID: process.env.HC_TERMINAL_ID, HC_SCOPE: process.env.HC_SCOPE, HC_TERMINAL_SOCKET: process.env.HC_TERMINAL_SOCKET, HC_SOCKET: process.env.HC_SOCKET, HC_SESSION: process.env.HC_SESSION };
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify({ args, env }) + "\\n");
const terminals = ${JSON.stringify(terminals)};
const screens = ${JSON.stringify(options.screens ?? ["screen text"])};
const send = ${JSON.stringify(options.send ?? { started: true, status: "working", turn: 2 })};
const fail = (kind, message, code) => { process.stderr.write(JSON.stringify({ error: { kind, message } })); process.exit(code); };
const find = (address) => terminals.find((t) => t.address === address) ?? fail("not_found", "no terminal " + address, 3);
const out = (value) => process.stdout.write(JSON.stringify(value));
if (args[0] === "ls") {
  out({ terminals: terminals.map((t) => ({ address: t.address, agent: t.agent, state: t.state ?? "live", ...(t.status === undefined ? {} : { status: t.status }) })) });
} else if (args[0] === "get") {
  const t = { ...find(ops[0]), ...(fs.existsSync(${JSON.stringify(terminalChanges)})
    ? JSON.parse(fs.readFileSync(${JSON.stringify(terminalChanges)}, "utf8")) : {}) };
  out({
    address: t.address, name: t.name ?? null, cwd: "/created/here", state: t.state ?? "live", title: t.title ?? "",
    foreground: t.pid === undefined ? null : { pid: t.pid, cwd: "/moved/here", name: t.foregroundName ?? "claude", argv: t.argv },
    status: t.status == null ? null : { app: t.agent, state: t.status, kind: t.kind },
    records: t.records ?? null, turn: t.turn ?? 2, status_ms: t.statusMs ?? 100,
  });
} else if (args[0] === "read") {
  find(ops[0]);
  const n = Number(fs.existsSync(${JSON.stringify(readCount)}) ? fs.readFileSync(${JSON.stringify(readCount)}, "utf8") : "0");
  fs.writeFileSync(${JSON.stringify(readCount)}, String(n + 1));
  const history = args.includes("--lines");
  out({ text: screens[Math.min(n, screens.length - 1)], complete: ${!options.incomplete} && !(${!!options.noHistory} && history), how: "screen" });
} else if (args[0] === "send") {
  if (send.error) fail(send.error.kind, send.error.message, 9);
  out(send);
} else if (args[0] === "keys") {
  find(ops[0]);
  out({ ok: true });
} else {
  fail("usage", "unexpected " + args.join(" "), 2);
}
`;
  writeFileSync(bin, script);
  chmodSync(bin, 0o755);
  const socket = join(dir, "core.sock");
  let server: Server | null = null;
  let observation = 0;
  return {
    bin,
    socket,
    sessionsDir,
    calls: () =>
      existsSync(callsFile)
        ? readFileSync(callsFile, "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line))
        : [],
    setTerminal: (changes) => writeFileSync(terminalChanges, JSON.stringify(changes)),
    startCore: () =>
      new Promise((resolve) => {
        server = createServer((socket) => {
          socket.once("data", (hello) => {
            assert.equal(JSON.parse(hello.toString()).method, "hello");
            socket.write(JSON.stringify({ id: 0, result: { framed: true } }) + "\n");
            socket.once("data", (bytes) => {
              const request = JSON.parse(bytes.subarray(9).toString());
              assert.equal(request.method, "terminal.attach");
              assert.equal(request.params.observe, true);
              assert.equal(request.params.history, 0);
              const terminal = terminals.find((t) => t.address === request.params.terminal);
              assert.ok(terminal);
              const index = observation++;
              const paint = options.paints ? options.paints[Math.min(index, options.paints.length - 1)]! : EMPTY;
              const frame = (channel: number, value: string) => {
                const payload = Buffer.from(value);
                const header = Buffer.alloc(9);
                header.writeUInt32LE(channel);
                header.writeUInt32LE(payload.length, 5);
                return Buffer.concat([header, payload]);
              };
              if (observation === options.changedAt) {
                const path = join(sessionsDir, `${terminal.pid}.json`);
                const old = JSON.parse(readFileSync(path, "utf8"));
                writeFileSync(path, JSON.stringify({ ...old, startedAt: old.startedAt + 1 }));
              }
              socket.write(Buffer.concat([frame(0, JSON.stringify({ id: 1, result: {
                channel: 1,
                terminal: {
                  address: terminal.address, state: "live", ...(options.size ?? { cols: 200 }), screen: "exact",
                  foreground: { pid: terminal.pid, name: "claude" },
                  status: { app: terminal.agent, state: terminal.status },
                },
              } })), frame(1, paint)]));
            });
          });
        });
        server.listen(socket, () => resolve());
      }),
    cleanup: async () => {
      await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function withCore(
  terminals: FakeTerminal[], options: Parameters<typeof fakeHc>[1], run: (backend: HcBackend, fake: Fake) => Promise<void>,
  execFile?: HcBackendOptions["execFile"],
) {
  const fake = fakeHc(terminals, options);
  try {
    await fake.startCore();
    await run(new HcBackend(fake.bin, { socket: fake.socket, sessionsDir: fake.sessionsDir, execFile }), fake);
  } finally {
    await fake.cleanup();
  }
}

const CTX: SubmitContext = {
  driver: claudeDriver,
  cancelled: () => false,
  transcriptGrew: () => null,
  retryLimit: 1,
  pollIntervalMs: 1,
};

const CLAUDE = { address: "t1", agent: "claude-code", status: "blocked", pid: 101 };

function writes(fake: Fake): string[][] {
  return fake.calls().filter(({ args }) => args[0] === "keys" || args[0] === "send").map(({ args }) => args);
}

function ref(address: string): AgentRef {
  return { target: `hc:${address}`, pid: 101, processStartedAt: 101_000, sessionId: "session-101" };
}

async function submitRef(backend: HcBackend): Promise<AgentRef> {
  const agent = await backend.get("hc:t1");
  assert.ok(agent);
  return agent.ref;
}

function verified(screen: string): VerifiedPrompt {
  const parsed = claudeDriver.parseBlockedPane(screen);
  if (parsed.kind !== "question" && parsed.kind !== "permission") throw new Error(`expected a prompt, got ${parsed.kind}`);
  return parsed.verified;
}

test("lists local Claude Code terminals with the session id and cwd Claude Code recorded", async () => {
  await withCore(
    [
      { address: "t1", agent: "claude-code", status: "blocked", pid: 101, name: "design", title: " Fix login " },
      { address: "t2", agent: "claude-code", status: null, pid: 102 },
      { address: "t3", agent: "zsh" },
      { address: "box/t4", agent: "claude-code", status: "idle", pid: 104 },
      { address: "t5", agent: "claude-code", status: "done", pid: 105, state: "finished" },
    ],
    {},
    async (backend) => {
      const result = await backend.list();
      assert.deepEqual(result.failures, []);
      assert.equal(result.complete, true);
      assert.deepEqual(result.notices, []);
      assert.deepEqual(
        result.agents.map((a) => [a.ref.target, a.backend, a.agent, a.sessionId, a.cwd, a.evidence, a.terminalTitle, a.displayId]),
        [
          ["hc:t1", "herdr-core", "claude", "session-101", "/repo/t1", { kind: "classified", status: "blocked" }, "Fix login", "design"],
          ["hc:t2", "herdr-core", "claude", "session-102", "/repo/t2", { kind: "classified", status: "unknown" }, null, "t2"],
        ],
      );
    },
  );
});

test("notes unsupported agents that report a status", async () => {
  await withCore([{ address: "t1", agent: "omp", status: "idle" }], {}, async (backend) => {
    const result = await backend.list();
    assert.deepEqual(result.agents, []);
    assert.deepEqual(result.notices, [HC_UNSUPPORTED_AGENTS_NOTICE]);
  });
});

test("a Claude Code that records no start time is not offered, since every write to it would be refused", async () => {
  await withCore([CLAUDE], {}, async (backend, fake) => {
    writeFileSync(join(fake.sessionsDir, "101.json"), JSON.stringify({ pid: 101, sessionId: "session-101", cwd: "/repo/t1" }));
    assert.deepEqual((await backend.list()).agents, []);
    assert.equal(await backend.get("hc:t1"), null);
  });
});

const CODEX = { address: "t1", agent: "codex", status: "idle", pid: 202, foregroundName: "codex", argv: ["codex", "--no-daemon"] };
const CODEX_CTX = { ...CTX, driver: codexDriver };
const execResult = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });

test("lists fresh Codex and submits its first message with no rollout", async () => {
  await withCore([CODEX], { screens: [CODEX_IDLE.text] }, async (backend, fake) => {
    const result = await backend.list();
    assert.deepEqual(result.notices, []);
    assert.equal(result.agents.length, 1);
    const [agent] = result.agents;
    assert.equal(agent.agent, "codex");
    assert.equal(agent.sessionId, null);
    assert.deepEqual(agent.evidence, { kind: "classified", status: "idle" });
    await backend.submit(agent.ref, "first message", CODEX_CTX);
    assert.deepEqual(writes(fake), [["send", "--json", "--", "t1", "first message"]]);
  }, async (file) => execResult(file === "ps" ? "Tue Nov 24 01:00:00 2026" : "p202\n"));
});

test("refuses unbound shared-server Codex without sending", async () => {
  await withCore([{ ...CODEX, argv: ["codex"] }], { screens: [CODEX_IDLE.text] }, async (backend, fake) => {
    const result = await backend.list();
    assert.deepEqual(result.agents, []);
    assert.deepEqual(result.notices, [HC_CODEX_SHARED_SERVER_NOTICE]);
    const agent = await backend.get("hc:t1");
    assert.ok(agent);
    await assert.rejects(backend.submit(agent.ref, "unsafe to route", CODEX_CTX), { message: HC_CODEX_SHARED_SERVER_NOTICE });
    assert.deepEqual(writes(fake), []);
  }, async (file) => execResult(file === "ps" ? "Tue Nov 24 01:00:00 2026" : "p202\n"));
});

test("refuses Codex writes when the PID, start time, or foreground executable changes", async () => {
  let startTime = "Tue Nov 24 01:00:00 2026";
  await withCore([CODEX], { screens: [CODEX_IDLE.text] }, async (backend, fake) => {
    const agent = await backend.get("hc:t1");
    assert.ok(agent);
    for (const change of [{ pid: 203 }, { pid: 202, foregroundName: "zsh" }, { pid: 202, foregroundName: "codex" }]) {
      fake.setTerminal(change);
      if (change.foregroundName === "codex") startTime = "Tue Nov 24 01:00:01 2026";
      await assert.rejects(backend.submit(agent.ref, "do not write", CODEX_CTX), (err) => {
        return err instanceof SubmitRefused && err.reason === "agent-unverified";
      });
    }
    assert.deepEqual(writes(fake), []);
  }, async (file) => execResult(file === "ps" ? startTime : "p202\n"));
});

test("Codex keys require the published blocked turn and a complete plain screen", async (t) => {
  for (const scenario of ["same prompt", "later hc turn", "new blocked observation", "competing start after publication", "incomplete screen"] as const) {
    await t.test(scenario, async () => checkCodexApproval(scenario));
  }
});

async function checkCodexApproval(scenario: string) {
  let rollout = "";
  let competitor = "";
  const id = "00000000-0000-0000-0000-000000000001";
  const otherId = "00000000-0000-0000-0000-000000000002";
  await withCore([{ ...CODEX, status: "blocked", kind: "permission" }], {
    screens: [CODEX_APPROVAL.text],
    incomplete: scenario === "incomplete screen",
  }, async (backend, fake) => {
    rollout = join(fake.sessionsDir, `rollout-fixture-${id}.jsonl`);
    competitor = join(fake.sessionsDir, `rollout-fixture-${otherId}.jsonl`);
    for (const [path, sessionId] of [[rollout, id], [competitor, otherId]]) {
      writeFileSync(path, JSON.stringify({ type: "session_meta", payload: { id: sessionId, cwd: "/moved/here", thread_source: "user" } }) + "\n");
    }
    const agent = await backend.get("hc:t1");
    const selected = agent?.codexRollouts?.find(({ sessionId }) => sessionId === id);
    const other = agent?.codexRollouts?.find(({ sessionId }) => sessionId === otherId);
    assert.ok(agent?.hcCodexPromptStamp && selected && other);
    const context = {
      ref: agent.ref, rollout: selected.transcriptIdentity, stamp: agent.hcCodexPromptStamp, offset: statSync(rollout).size,
      competitors: [{ identity: other.transcriptIdentity, offset: statSync(competitor).size }],
    };
    const capture = () => backend.read(agent.ref.target, 0, "screen", context);
    if (scenario === "incomplete screen") {
      await assert.rejects(capture(), ExpectationLost);
    } else {
      const prompt = parseVerifiedHcCodexPrompt(await capture(), context);
      assert.ok(prompt.kind === "permission");
      const answer = () => backend.openAnswer(agent.ref, prompt.verified).digit(2);
      if (scenario === "later hc turn") fake.setTerminal({ turn: 3 });
      if (scenario === "new blocked observation") fake.setTerminal({ statusMs: 101 });
      if (scenario === "competing start after publication") {
        appendFileSync(competitor, '{"type":"event_msg","payload":{"type":"task_started","turn_id":"competing"}}\n');
      }
      if (scenario === "same prompt") {
        await answer();
        assert.deepEqual(writes(fake), [["keys", "--json", "--", "t1", "2"]]);
        return;
      }
      await assert.rejects(answer(), ExpectationLost);
    }
    assert.deepEqual(writes(fake), []);
  }, async (file, args) => {
    if (file === "ps") return execResult("Tue Nov 24 01:00:00 2026");
    if (file === "stat") {
      const { dev, ino } = statSync(args.at(-1)!, { bigint: true });
      return execResult(`${dev} ${ino}`);
    }
    if (args[0] === "-Fpa") return execResult("p202\nf8\nau\n");
    return execResult("p202\n" + [rollout, competitor].map((path, i) => {
      const { dev, ino } = statSync(path, { bigint: true });
      return `f${8 + i}\nau\ntREG\nD0x${dev.toString(16)}\ni${ino}\nn${path}\n`;
    }).join(""));
  });
}

test("a terminal whose Claude Code has no session record is not offered", async () => {
  await withCore([{ address: "t1", agent: "claude-code", status: "idle" }], {}, async (backend) => {
    assert.deepEqual((await backend.list()).agents, []);
    assert.equal(await backend.get("hc:t1"), null);
    assert.equal(await backend.exists("hc:t1"), true);
  });
});

test("a session record caught mid-write is a failed query, not a gone pane, and authorizes no write", async () => {
  await withCore([CLAUDE], {}, async (backend, fake) => {
    const agent = await backend.get("hc:t1");
    assert.ok(agent);
    const record = join(fake.sessionsDir, "101.json");
    const whole = readFileSync(record, "utf8");
    for (const partial of ["", whole.slice(0, whole.length >> 1)]) {
      writeFileSync(record, partial);
      // get() throwing (not returning null) sends the turn loop down its retry path.
      await assert.rejects(backend.get("hc:t1"), BackendUnavailable);
      const listed = await backend.list();
      assert.deepEqual(listed.agents, []);
      assert.equal(listed.complete, false);
      await assert.rejects(backend.submit(agent.ref, "hello", CTX), (error: unknown) =>
        error instanceof SubmitRefused && error.reason === "agent-unverified");
    }
    assert.deepEqual(writes(fake), []);
    writeFileSync(record, whole);
    assert.deepEqual((await backend.get("hc:t1"))?.ref, agent.ref);
  });
});

test("only hc's not_found means gone; a finished terminal is gone too", async () => {
  await withCore([{ address: "t5", agent: "claude-code", status: "done", pid: 105, state: "finished" }], {}, async (backend) => {
    assert.equal(await backend.get("hc:t9"), null);
    assert.equal(await backend.exists("hc:t9"), false);
    assert.equal(await backend.exists("hc:t5"), false);
  });
});

test("a pairing made before Claude Code recorded its start time is refused every write", async () => {
  await withCore([SUBMIT_TERMINAL], { legacySession: true }, async (backend, fake) => {
    await assert.rejects(backend.submit({ ...ref("t1"), processStartedAt: null }, "go", CTX), (error) => {
      assert.ok(error instanceof SubmitRefused);
      assert.equal(error.reason, "agent-unverified");
      assert.match(submitRefusedText(error.reason, "herdr-core"), /前景で Claude Code を確認できなかった/u);
      return true;
    });
    assert.deepEqual(writes(fake), []);
  });
});

test("a stopped core is reported as unavailable and hc is never run, so cctag cannot start it", async () => {
  const fake = fakeHc([{ address: "t1", agent: "claude-code", status: "idle", pid: 101 }]);
  try {
    const backend = new HcBackend(fake.bin, { socket: fake.socket, sessionsDir: fake.sessionsDir });
    await assert.rejects(backend.list(), CoreNotRunning);
    const result = await createTerminals({ herdr: null, orca: null, "herdr-core": backend }).list();
    assert.equal(result.complete, false);
    assert.equal(result.failures[0]?.backend, "herdr-core");
    assert.match(result.failures[0]?.reason ?? "", /not running/);
    await assert.rejects(backend.get("hc:t1"), BackendUnavailable);
    await assert.rejects(backend.exists("hc:t1"), BackendUnavailable);
    assert.deepEqual(fake.calls(), []);
  } finally {
    await fake.cleanup();
  }
});

test("hc uses the probed socket without inheriting the Spoke's terminal context", async () => {
  const inherited = { HC_SOCKET: "/unrelated/core.sock", HC_TERMINAL_ID: "t99", HC_SCOPE: "scope", HC_SESSION: "other-session", HC_TERMINAL_SOCKET: "/unrelated/t99.sock" };
  const saved = Object.keys(inherited).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, inherited);
  try {
    await withCore([{ address: "t1", agent: "claude-code", status: "idle", pid: 101 }], {}, async (backend, fake) => {
      await backend.submit(await submitRef(backend), "hello", CTX);
      const send = fake.calls().find((call) => call.args[0] === "send");
      assert.deepEqual(send?.args, ["send", "--json", "--", "t1", "hello"]);
      assert.ok(fake.calls().every(({ env }) => Object.keys(env).length === 1 && env.HC_SOCKET === fake.socket));
      assert.deepEqual(send?.env, { HC_SOCKET: fake.socket });
    });
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("a message that starts with a hyphen is sent as text, not read as a flag", async () => {
  await withCore([SUBMIT_TERMINAL], {}, async (backend, fake) => {
    const agent = await submitRef(backend);
    await backend.submit(agent, "--force", CTX);
    await backend.submit(agent, "-1 for that", CTX);
    assert.deepEqual(
      fake.calls().filter((call) => call.args[0] === "send").map((call) => call.args),
      [
        ["send", "--json", "--", "t1", "--force"],
        ["send", "--json", "--", "t1", "-1 for that"],
      ],
    );
  });
});

test("submit cancelled during the send socket probe never starts the CLI", async (t) => {
  for (const stashed of [false, true]) await t.test(stashed ? "after a stash" : "empty composer", async (t) => {
    const paints = stashed ? [DRAFT, STASHED] : [EMPTY];
    const keys = stashed ? [["ctrl+s"]] : [];
    await withCore([SUBMIT_TERMINAL], { paints }, async (backend, fake) => {
      // Each read opens the observer and probes the socket for hc get; each key and the send probe once.
      const sendProbe = paints.length * 2 + keys.length + 1;
      let probes = 0;
      let cancelled = false;
      const connect = Socket.prototype.connect;
      const mock = t.mock.method(Socket.prototype, "connect", function (this: Socket, ...args: unknown[]) {
        if (++probes === sendProbe) this.prependOnceListener("connect", () => { cancelled = true; });
        return Reflect.apply(connect, this, args);
      });
      try {
        await assert.rejects(backend.submit(ref("t1"), "cancel this", {
          ...CTX,
          cancelled: () => cancelled,
        }), (error: unknown) => error instanceof SubmitRefused && error.reason === "cancelled" &&
          error.composer.stash === (stashed ? "stashed" : "untouched"));
      } finally {
        mock.mock.restore();
      }
      assert.ok(cancelled);
      assert.deepEqual(writes(fake).map((args) => args.slice(4)), keys);
    });
  });
});

test("cancelling during the Ctrl+S socket probe leaves the composer untouched", async (t) => {
  await withCore([SUBMIT_TERMINAL], { paints: [DRAFT] }, async (backend, fake) => {
    let probes = 0;
    let cancelled = false;
    const connect = Socket.prototype.connect;
    const mock = t.mock.method(Socket.prototype, "connect", function (this: Socket, ...args: unknown[]) {
      // One screen read and its get precede the key's socket probe.
      if (++probes === 3) this.prependOnceListener("connect", () => { cancelled = true; });
      return Reflect.apply(connect, this, args);
    });
    try {
      await assert.rejects(backend.submit(ref("t1"), "cancel this", { ...CTX, cancelled: () => cancelled }),
        (error: unknown) => error instanceof SubmitRefused && error.reason === "cancelled" && error.composer.stash === "untouched");
    } finally {
      mock.mock.restore();
    }
    assert.deepEqual(writes(fake), []);
  });
});

test("submit reports whether the agent started a turn", async () => {
  await withCore([SUBMIT_TERMINAL], { send: { started: true, status: "working", turn: 2 } }, async (backend) => {
    assert.deepEqual(await backend.submit(await submitRef(backend), "go", CTX), { status: "started", draftStashed: false });
  });
  await withCore([SUBMIT_TERMINAL], { send: { started: false, status: "idle", turn: 1 } }, async (backend) => {
    assert.deepEqual(await backend.submit(await submitRef(backend), "/model", CTX), { status: "accepted", draftStashed: false });
  });
});

test("submit turns hc's refusal of a blocked terminal into a gate refusal, and other failures into an unknown outcome", async () => {
  await withCore([SUBMIT_TERMINAL], { send: { error: { kind: "blocked", message: "t1 is blocked (permission)" } } }, async (backend) => {
    await assert.rejects(backend.submit(await submitRef(backend), "go", CTX), (err: unknown) => err instanceof SubmitRefused && err.reason === "gate");
  });
  await withCore([SUBMIT_TERMINAL], { send: { error: { kind: "unavailable", message: "the core is stopping" } } }, async (backend) => {
    await assert.rejects(backend.submit(await submitRef(backend), "go", CTX), WriteOutcomeUnknown);
  });
});

test("core sends to a Claude Code kept working only by a background task once its transcript says the turn ended", async () => {
  const options = { paints: [BACKGROUND.frame], size: { cols: BACKGROUND.cols, rows: BACKGROUND.rows } };
  const working = { ...SUBMIT_TERMINAL, status: "working", records: BACKGROUND.get.records };
  for (const terminal of [working, { ...working, status: "done" }]) {
    await withCore([terminal], options, async (backend, fake) => {
      assert.deepEqual(await backend.submit(await submitRef(backend), "go", { ...CTX, turnEnded: async () => true }),
        { status: "started", draftStashed: false });
      assert.deepEqual(writes(fake), [["send", "--json", "--", "t1", "go"]]);
    });
  }
  for (const [terminal, turnEnded] of [
    [working, async () => false],
    [working, undefined],
    [{ ...working, records: {} }, async () => true],
  ] as const) {
    await withCore([terminal], options, async (backend, fake) => {
      await assert.rejects(backend.submit(await submitRef(backend), "go", { ...CTX, turnEnded }),
        (error) => error instanceof SubmitRefused && error.reason === "not-idle");
      assert.deepEqual(writes(fake), []);
    });
  }
});

test("core sends to a Claude Code waiting on a background agent listed under a blank footer row", async () => {
  const options = { paints: [BACKGROUND_AGENT.frame], size: { cols: BACKGROUND_AGENT.cols, rows: BACKGROUND_AGENT.rows } };
  const working = { ...SUBMIT_TERMINAL, status: "working", records: BACKGROUND_AGENT.get.records };
  await withCore([working], options, async (backend, fake) => {
    assert.deepEqual(await backend.submit(await submitRef(backend), "go", { ...CTX, turnEnded: async () => true }),
      { status: "started", draftStashed: false });
    assert.deepEqual(writes(fake), [["send", "--json", "--", "t1", "go"]]);
  });
});

test("core sends over an empty composer, a placeholder or a suggestion without any key", async () => {
  for (const [paints, size] of [
    [[EMPTY], undefined],
    [[PAINTS.suggestion!], undefined],
    [[FULLSCREEN.paints.empty!], FULLSCREEN],
    [[FULLSCREEN.paints.placeholder!], FULLSCREEN],
    [[FULLSCREEN.paints.suggestion!], FULLSCREEN],
    [[NATIVE_PAINT.frame], NATIVE_PAINT],
  ] as const) {
    await withCore([SUBMIT_TERMINAL], { paints: [...paints], size: size && { cols: size.cols, rows: size.rows } }, async (backend, fake) => {
      assert.deepEqual(await backend.submit(await submitRef(backend), "go", { ...CTX, hasImages: true }),
        { status: "started", draftStashed: false });
      assert.deepEqual(writes(fake), [["send", "--json", "--", "t1", "go"]]);
    });
  }
});

test("core stashes a typed draft with one Ctrl+S and sends once the stash shows", async () => {
  for (const [paints, size] of [
    [[DRAFT, DRAFT, STASHED], undefined],
    [[FULLSCREEN.paints.typed!, FULLSCREEN.paints.stashed!], FULLSCREEN],
    [[FULLSCREEN.paints["typed-start"]!, FULLSCREEN.paints["stashed-placeholder"]!], FULLSCREEN],
  ] as const) {
    await withCore([SUBMIT_TERMINAL], { paints: [...paints], size: size && { cols: size.cols, rows: size.rows } }, async (backend, fake) => {
      assert.deepEqual(await backend.submit(await submitRef(backend), "go", CTX), { status: "started", draftStashed: true });
      assert.deepEqual(writes(fake), [["keys", "--json", "--", "t1", "ctrl+s"], ["send", "--json", "--", "t1", "go"]]);
    });
  }
});

test("core types nothing but a single Ctrl+S into any captured composer", async () => {
  const captured = [
    ...Object.values(PAINTS).map((paint) => ({ paint, size: undefined })),
    ...Object.values(FULLSCREEN.paints).map((paint) => ({ paint, size: { cols: FULLSCREEN.cols, rows: FULLSCREEN.rows } })),
    ...Object.values(SHAPES.paints).map((paint) => ({ paint, size: { cols: SHAPES.cols, rows: SHAPES.rows } })),
  ];
  for (const { paint, size } of captured) {
    await withCore([SUBMIT_TERMINAL], { paints: [paint, paint], size }, async (backend, fake) => {
      await backend.submit(await submitRef(backend), "go", CTX).catch(() => undefined);
      const keys = writes(fake).filter((args) => args[0] === "keys");
      assert.ok(keys.length <= 1);
      for (const args of keys) assert.deepEqual(args.slice(4), ["ctrl+s"]);
    });
  }
});

test("core refuses a typed draft with no key when the message is a slash command or carries images", async () => {
  for (const [text, hasImages] of [["/model haiku", false], ["go", true]] as const) {
    await withCore([SUBMIT_TERMINAL], { paints: [DRAFT] }, async (backend, fake) => {
      await assert.rejects(backend.submit(await submitRef(backend), text, { ...CTX, hasImages }),
        (error) => error instanceof SubmitRefused && error.reason === "draft" && error.composer.stash === "untouched");
      assert.deepEqual(writes(fake), []);
    });
  }
});

test("core refuses captured multi-line and wrapped drafts with no key", async () => {
  for (const name of ["classic-multiline", "fullscreen-multiline-first", "fullscreen-wrapped"]) {
    const paint = SHAPES.paints[name]!;
    await withCore([SUBMIT_TERMINAL], { paints: [paint], size: { cols: SHAPES.cols, rows: SHAPES.rows } }, async (backend, fake) => {
      await assert.rejects(backend.submit(await submitRef(backend), "go", CTX),
        (error) => error instanceof SubmitRefused && error.reason === (name === "fullscreen-wrapped" ? "draft" : "existing-stash"));
      assert.deepEqual(writes(fake), [], name);
    });
  }
});

test("core refuses a partial paint, an unreadable composer, an existing stash or an ambiguous letter without input", async () => {
  for (const [paint, reason, message] of [
    [PAINTS.empty!.slice(0, -8), "incomplete-screen", /no complete paint/],
    [PAINTS["slash-dropdown"]!, "incomplete-screen", /no composer in a \d+-byte paint/],
    [PAINTS.stashed!, "existing-stash", /existing-stash/],
    [EMPTY.replace("\x1b[7m \x1b[0m", "\x1b[7mO\x1b[0m"), "probe-unverified", /probe-unverified/],
  ] as const) {
    await withCore([SUBMIT_TERMINAL], { paints: [paint] }, async (backend, fake) => {
      await assert.rejects(backend.submit(await submitRef(backend), "go", CTX),
        (error) => error instanceof SubmitRefused && error.reason === reason && message.test(error.message));
      assert.deepEqual(writes(fake), []);
    });
  }
});

test("a stash that does not show, or shows beside a draft, refuses after one Ctrl+S", async () => {
  for (const after of [[DRAFT], [PAINTS.competing!, STASHED]]) {
    await withCore([SUBMIT_TERMINAL], { paints: [DRAFT, ...after] }, async (backend, fake) => {
      await assert.rejects(backend.submit(await submitRef(backend), "go", CTX),
        (error) => error instanceof SubmitRefused && error.reason === "stash-unverified" && error.composer.stash === "uncertain");
      assert.deepEqual(writes(fake), [["keys", "--json", "--", "t1", "ctrl+s"]]);
    });
  }
});

test("a Claude Code replaced after the Ctrl+S receives no send", async () => {
  await withCore([SUBMIT_TERMINAL], { paints: [DRAFT, STASHED], changedAt: 2 }, async (backend, fake) => {
    await assert.rejects(backend.submit(await submitRef(backend), "go", CTX),
      (error) => error instanceof SubmitRefused && error.reason === "agent-changed");
    assert.deepEqual(writes(fake), [["keys", "--json", "--", "t1", "ctrl+s"]]);
  });
});

test("core preserves accepted and unknown delivery outcomes after a stash", async () => {
  await withCore([SUBMIT_TERMINAL], { paints: [DRAFT, STASHED], send: { started: false } }, async (backend) => {
    assert.deepEqual(await backend.submit(await submitRef(backend), "go", CTX), { status: "accepted", draftStashed: true });
  });
  await withCore([SUBMIT_TERMINAL], {
    paints: [DRAFT, STASHED], send: { error: { kind: "unavailable", message: "transport lost" } },
  }, async (backend) => {
    await assert.rejects(backend.submit(await submitRef(backend), "go", CTX),
      (error) => error instanceof WriteOutcomeUnknown && error.composer.submitUncertain === true && error.composer.stash === "stashed");
  });
});

test("read asks for history lines only for the history region and strips the side pane", async () => {
  await withCore([CLAUDE], { screens: [QUESTION_SCREEN.text] }, async (backend, fake) => {
    const screen = await backend.read("hc:t1", 200, "screen");
    await backend.read("hc:t1", 200, "history");
    assert.deepEqual(
      fake.calls().filter((call) => call.args[0] === "read").map((call) => call.args),
      [
        ["read", "--json", "--", "t1"],
        ["read", "--lines", "200", "--json", "--", "t1"],
      ],
    );
    assert.equal(screen.complete, true);
    assert.ok(!screen.text.includes("AI解説"), "the qa-guide pane is stripped");
  });
});

test("a history read of a fullscreen program falls back to the complete screen", async () => {
  await withCore([CLAUDE], { screens: [QUESTION_SCREEN.text], noHistory: true }, async (backend, fake) => {
    const snapshot = await backend.read("hc:t1", 200, "history");
    assert.deepEqual(
      fake.calls().filter((call) => call.args[0] === "read").map((call) => call.args),
      [
        ["read", "--lines", "200", "--json", "--", "t1"],
        ["read", "--json", "--", "t1"],
      ],
    );
    assert.equal(snapshot.complete, true);
    assert.equal(claudeDriver.parseBlockedPane(snapshot.text).kind, "question");
  });
});

test("a screen that is itself incomplete stays incomplete after the fallback", async () => {
  await withCore([CLAUDE], { screens: [QUESTION_SCREEN.text], incomplete: true }, async (backend) => {
    assert.equal((await backend.read("hc:t1", 200, "history")).complete, false);
  });
});

test("the captured hc screens parse as a question and a plan approval", () => {
  const question = claudeDriver.parseBlockedPane(stripSidePane(QUESTION_SCREEN.text));
  assert.equal(question.kind, "question");
  assert.equal(claudeDriver.parseBlockedPane(PLAN_SCREEN.text).kind, "permission");
});

test("an answer checks the prompt is still on screen, then presses keys by hc's key names", async () => {
  await withCore([CLAUDE], { screens: [QUESTION_SCREEN.text] }, async (backend, fake) => {
    const prompt = verified(stripSidePane(QUESTION_SCREEN.text));
    const channel = backend.openAnswer(ref("t1"), prompt);
    await channel.move("Down", 2);
    await channel.digit(1, false);
    await channel.confirm("Amber");
    assert.deepEqual(writes(fake), [
      ["keys", "--json", "--", "t1", "down", "down"],
      ["keys", "--json", "--", "t1", "1"],
      ["keys", "--json", "--", "t1", "enter"],
    ]);
    assert.deepEqual(fake.calls().map(({ args }) => args[0]), ["get", "read", "get", "keys", "get", "keys", "get", "keys"]);
    assert.deepEqual(fake.calls()[1]?.args, ["read", "--json", "--", "t1"]);
  });
});

test("typed text is pasted together with its Enter, and nothing else may follow it", async () => {
  await withCore([CLAUDE], { screens: [QUESTION_SCREEN.text] }, async (backend, fake) => {
    const prompt = verified(stripSidePane(QUESTION_SCREEN.text));
    const channel = backend.openAnswer(ref("t1"), prompt);
    await channel.move("Down", 2);
    await channel.text("Cが好き");
    await channel.confirm("Cが好き");
    assert.deepEqual(
      writes(fake),
      [
        ["keys", "--json", "--", "t1", "down", "down"],
        ["send", "--force", "--json", "--", "t1", "Cが好き"],
      ],
    );
  });
  await withCore([CLAUDE], { screens: [QUESTION_SCREEN.text] }, async (backend, fake) => {
    const channel = backend.openAnswer(ref("t1"), verified(stripSidePane(QUESTION_SCREEN.text)));
    await channel.text("1,3");
    await assert.rejects(channel.move("Down", 1), (err: unknown) => err instanceof ExpectationLost && err.userMessage === HC_TYPED_TEXT_UNSUPPORTED);
    assert.deepEqual(fake.calls(), [], "nothing was written");
  });
});

test("an answer is refused when the prompt on screen is no longer the verified one", async () => {
  await withCore([CLAUDE], { screens: [PLAN_SCREEN.text] }, async (backend, fake) => {
    const channel = backend.openAnswer(ref("t1"), verified(stripSidePane(QUESTION_SCREEN.text)));
    await assert.rejects(channel.digit(1), ExpectationLost);
    assert.deepEqual(writes(fake), []);
  });
});

test("a matching prompt on an incomplete visible screen authorizes no input", async () => {
  await withCore([CLAUDE], { screens: [PLAN_SCREEN.text], incomplete: true }, async (backend, fake) => {
    await assert.rejects(backend.openAnswer(ref("t1"), verified(PLAN_SCREEN.text)).digit(1), /screen is incomplete/);
    assert.deepEqual(fake.calls().map(({ args }) => args[0]), ["get", "read"]);
  });
});

test("a replaced Claude foreground or session refuses submit, answers, and Shift+Tab", async (t) => {
  for (const [name, terminal, session, notice] of [
    ["different PID", { pid: 202 }, {}, /セッションが切り替わりました/],
    ["different session", {}, { sessionId: "replacement" }, /セッションが切り替わりました/],
    ["different start time", {}, { startedAt: 102_000 }, /セッションが切り替わりました/],
    ["non-Claude executable with stale Claude status", { foregroundName: "zsh" }, {}, /前景で Claude Code/],
    ["different status app", { agent: "other" }, {}, /前景で Claude Code/],
    ["mismatched PID in session file", {}, { pid: 999 }, /前景で Claude Code/],
    ["unverified start time", {}, { startedAt: null }, /前景で Claude Code/],
  ] as const) {
    await t.test(name, async () => {
      await withCore([CLAUDE], {}, async (backend, fake) => {
        const agent = await backend.get("hc:t1");
        assert.ok(agent);
        assert.deepEqual(agent.ref, ref("t1"));
        fake.setTerminal(terminal);
        writeFileSync(join(fake.sessionsDir, "101.json"), JSON.stringify({
          pid: 101, sessionId: "session-101", cwd: "/repo/t1", startedAt: 101_000, ...session,
        }));
        const stale = (error: unknown) => error instanceof ExpectationLost && notice.test(error.userMessage ?? "");
        await assert.rejects(backend.submit(agent.ref, "/model", CTX), (error: unknown) =>
          error instanceof SubmitRefused && error.reason === (notice.source.includes("切り替わりました") ? "agent-changed" : "agent-unverified") && notice.test(error.message));
        await assert.rejects(backend.openAnswer(agent.ref, verified(PLAN_SCREEN.text)).digit(1), stale);
        await assert.rejects(backend.openComposer(agent.ref, claudeDriver).backTab(), stale);
        assert.deepEqual(writes(fake), []);
      });
    });
  }
});

test("an answer rechecks the blocked state after reading the prompt", async () => {
  await withCore([CLAUDE], { screens: [PLAN_SCREEN.text] }, async (backend, fake) => {
    const prompt = verified(PLAN_SCREEN.text);
    const driver = {
      ...claudeDriver,
      parseBlockedPane(text: string) {
        fake.setTerminal({ status: "idle" });
        return claudeDriver.parseBlockedPane(text);
      },
    };
    await assert.rejects(backend.openAnswer(ref("t1"), { ...prompt, driver }).digit(1), /入力待ち状態が変わりました/);
    assert.deepEqual(fake.calls().map(({ args }) => args[0]), ["get", "read", "get"]);
    await assert.rejects(backend.openAnswer(ref("t1"), prompt).digit(1), /入力待ち状態が変わりました/);
    assert.deepEqual(fake.calls().map(({ args }) => args[0]), ["get", "read", "get", "get"]);
  });
});

test("a compound answer rechecks the session and blocked state before a forced send", async () => {
  for (const change of ["session", "status"]) {
    await withCore([CLAUDE], { screens: [PLAN_SCREEN.text] }, async (backend, fake) => {
      const answer = backend.openAnswer(ref("t1"), verified(PLAN_SCREEN.text));
      await answer.digit(3, false);
      await answer.text("feedback");
      if (change === "status") {
        fake.setTerminal({ status: "idle" });
      } else {
        writeFileSync(join(fake.sessionsDir, "101.json"), JSON.stringify({
          pid: 101, sessionId: "session-101", cwd: "/repo/t1", startedAt: 102_000,
        }));
      }
      await assert.rejects(answer.confirm("Tell Claude what to change"),
        change === "status" ? /入力待ち状態が変わりました/ : /セッションが切り替わりました/);
      assert.deepEqual(fake.calls().map(({ args }) => args[0]), ["get", "read", "get", "keys", "get"]);
    });
  }
});

test("a stale blind permission click sends no keys even while blocked", async () => {
  await withCore([CLAUDE], {}, async (backend, fake) => {
    const prompt = claudeDriver.parseBlockedPane("");
    assert.equal(prompt.kind, "blind-permission");
    await assert.rejects(backend.openBlind(ref("t1"), prompt.blind).answer("y"), (error: unknown) =>
      error instanceof ExpectationLost && /ターミナルで回答/.test(error.userMessage ?? ""));
    assert.deepEqual(fake.calls(), []);
  });
});

test("Shift+Tab uses hc's key name after verifying the foreground", async () => {
  await withCore([CLAUDE], {}, async (backend, fake) => {
    await backend.openComposer(ref("t1"), claudeDriver).backTab();
    assert.deepEqual(writes(fake), [["keys", "--json", "--", "t1", "shift+tab"]]);
  });
});

test("the Claude model command confirms the captured switch menu once even if it persists", async () => {
  await withCore([{ ...CLAUDE, status: MODEL_SWITCH.capture.status }], {
    screens: ["", MODEL_SWITCH.text, MODEL_SWITCH.text, MODEL_SWITCH.text, "❯ /model sonnet\n  ⎿  Set model to Sonnet 5.5"],
  }, async (backend, fake) => {
    const terminals = createTerminals({ herdr: null, orca: null, "herdr-core": backend });
    const agent = await terminals.get("hc:t1");
    assert.ok(agent);
    const result = await claudeDriver.runModelCommand!(terminals, agent, "sonnet");
    assert.equal(result.reply, "```\nSet model to Sonnet 5.5\n```");
    assert.deepEqual(writes(fake), [
      ["send", "--json", "--", "t1", "/model sonnet"],
      ["keys", "--json", "--", "t1", "1"],
    ]);
    const calls = fake.calls().map(({ args }) => args);
    const reads = calls.filter(([command]) => command === "read");
    assert.equal(reads.length, 5);
    assert.ok(reads.every((args) => !args.includes("--lines")));
    const keyIndex = calls.findIndex((args) => args[0] === "keys" && args.at(-1) === "1");
    assert.deepEqual(calls.slice(keyIndex - 3, keyIndex), [
      ["get", "--json", "--", "t1"],
      ["read", "--json", "--", "t1"],
      ["get", "--json", "--", "t1"],
    ]);
  });
});

test("the Claude model command reads the captured result row, typed with a plain space after the prompt", async () => {
  assert.match(MODEL_RESULT.text, /^❯ \/model haiku$/mu);
  await withCore([{ ...CLAUDE, status: "done" }], { screens: ["", MODEL_RESULT.text] }, async (backend) => {
    const agent = await backend.get("hc:t1");
    assert.ok(agent);
    const result = await claudeDriver.runModelCommand!(backend, agent, "haiku");
    assert.equal(result.reply, "```\nSet model to Haiku 5.5 and saved as your default for new sessions\n```");
  });
});

test("the Claude model command leaves unverified screens to the terminal", async (t) => {
  for (const [name, screens, incomplete] of [
    ["incomplete candidate", [MODEL_SWITCH.text], true],
    ["non-model permission", [PLAN_SCREEN.text], false],
    ["changed screen before confirming", [MODEL_SWITCH.text, PLAN_SCREEN.text], false],
  ] as const) {
    await t.test(name, async () => {
      await withCore([{ ...CLAUDE, status: "done" }], { screens: ["", ...screens], incomplete }, async (backend, fake) => {
        const agent = await backend.get("hc:t1");
        assert.ok(agent);
        const result = await claudeDriver.runModelCommand!(backend, agent, "sonnet");
        assert.match(result.reply, /ターミナルで回答/);
        assert.deepEqual(writes(fake), [["send", "--json", "--", "t1", "/model sonnet"]]);
      });
    });
  }
});

test("done does not authorize ordinary permissions or a model confirmation without the model command", async () => {
  await withCore([{ ...CLAUDE, status: "done" }], { screens: [PLAN_SCREEN.text] }, async (backend, fake) => {
    await assert.rejects(backend.openAnswer(ref("t1"), verified(MODEL_SWITCH.text)).digit(1), /入力待ち状態が変わりました/);
    await assert.rejects(backend.openAnswer(ref("t1"), verified(PLAN_SCREEN.text), "claude-model-switch").digit(1, true), /入力待ち状態が変わりました/);
    await assert.rejects(backend.openAnswer(ref("t1"), verified(MODEL_SWITCH.text), "claude-model-switch").digit(2), /only the affirmative/);
    assert.deepEqual(writes(fake), []);
  });
});

test("a model confirmation refuses if its observed done state changes during the screen read", async () => {
  await withCore([{ ...CLAUDE, status: "done" }], { screens: [MODEL_SWITCH.text] }, async (backend, fake) => {
    const prompt = verified(MODEL_SWITCH.text);
    const driver = {
      ...claudeDriver,
      parseBlockedPane(text: string) {
        fake.setTerminal({ status: "blocked" });
        return claudeDriver.parseBlockedPane(text);
      },
    };
    await assert.rejects(backend.openAnswer(ref("t1"), { ...prompt, driver }, "claude-model-switch").digit(1), /入力待ち状態が変わりました/);
    assert.deepEqual(fake.calls().map(({ args }) => args[0]), ["get", "read", "get"]);
  });
});

test("a multi-select free-text answer on herdr-core is refused before any key is sent", async () => {
  const writes: string[] = [];
  const record = (name: string) => async () => {
    writes.push(name);
  };
  const channel = {
    digit: record("digit"),
    text: record("text"),
    move: record("move"),
    confirm: record("confirm"),
    complete: () => writes.push("complete"),
  };
  const info = { header: "Q", question: "Which?", multiSelect: true, options: [{ label: "A" }, { label: "B" }] };
  await assert.rejects(
    claudeDriver.answerQuestionFreeText!({} as never, channel, ref("t1"), info as never, "A and B", new AbortController().signal),
    (err: unknown) => err instanceof ExpectationLost && /複数選択/.test(err.userMessage ?? ""),
  );
  assert.deepEqual(writes, []);
});

test("plan feedback moves to the option, then pastes the feedback with its Enter", async () => {
  await withCore([CLAUDE], { screens: [PLAN_SCREEN.text] }, async (backend, fake) => {
    const prompt = verified(PLAN_SCREEN.text);
    const channel = backend.openAnswer(ref("t1"), prompt);
    await claudeDriver.answerPlanFeedback!(channel, 3, "改行1つだけにして");
    assert.deepEqual(
      writes(fake),
      [
        ["keys", "--json", "--", "t1", "3"],
        ["send", "--force", "--json", "--", "t1", "改行1つだけにして"],
      ],
    );
  });
});

test("installed hc joins discovery only when its socket is active or core is required", async () => {
  const fake = fakeHc([{ address: "t1", agent: "claude-code", status: "idle", pid: 101 }]);
  try {
    const core = new HcBackend(fake.bin, { socket: fake.socket, sessionsDir: fake.sessionsDir });
    const legacyAgent = (target: string, backend: "herdr" | "orca") => ({
      ref: { target, pid: null, processStartedAt: null },
      backend,
      agent: "claude" as const,
      cwd: "/sample",
      sessionId: "sample",
      evidence: { kind: "classified" as const, status: "idle" as const },
      terminalTitle: null,
      terminalId: target,
      displayId: target,
    });
    const herdrAgent = legacyAgent("w1:p1", "herdr");
    const orcaAgent = legacyAgent("orca:w1:p1", "orca");
    const mock = (agent: typeof herdrAgent): Terminals => ({
      async list() { return { agents: [agent], failures: [], complete: true, notices: [] }; },
      async get() { return agent; },
      async exists() { return true; },
      async read() { throw new Error("unexpected read"); },
      async submit() { throw new Error("unexpected submit"); },
      openAnswer() { throw new Error("unexpected answer"); },
      openModelAnswer() { throw new Error("unexpected model answer"); },
      openBlind() { throw new Error("unexpected blind answer"); },
      openComposer() { throw new Error("unexpected composer"); },
    });
    const terminals = createTerminals({ herdr: mock(herdrAgent), orca: mock(orcaAgent), "herdr-core": core });
    assert.deepEqual(await terminals.list(), {
      agents: [herdrAgent, orcaAgent], failures: [], complete: true, notices: [],
    });
    assert.equal(await terminals.get(herdrAgent.ref.target), herdrAgent);
    assert.equal(await terminals.get(orcaAgent.ref.target), orcaAgent);
    assert.equal((await terminals.list("herdr-core")).complete, false);

    const pairings: Pairing[] = [];
    const store = {
      list: () => pairings,
      byPane: () => undefined,
      add: (pairing: Pairing) => pairings.push(pairing),
    } as unknown as PairingStore;
    const replies: string[] = [];
    const picker: unknown[] = [];
    const uploads: string[] = [];
    const notifier: Notifier = {
      async postReply(_channel, _thread, message) { replies.push(message); },
      async postMessage(_channel, _thread, _message, blocks) {
        picker.push(...(blocks ?? []));
        return { async update() {} };
      },
      async uploadFile(_channel, _thread, file) { uploads.push(file.filename); },
    };
    const engine = new TurnEngine(terminals, notifier, {
      turnTimeoutMs: 1000, pollIntervalMs: 10, limits: { maxFileBytes: 1024, maxFileCount: 1 },
    }, store);
    const commands = new CommandHandler(terminals, store, engine, notifier, "owner", ["herdr", "orca", "herdr-core"]);
    const mention = { channel: "channel", threadTs: "1.1", userId: "owner", ts: "1.2" };
    await commands.handleMention({ ...mention, text: "list" });
    assert.match(replies.at(-1) ?? "", /\/sample/);
    assert.doesNotMatch(replies.at(-1) ?? "", /不完全|herdr-core/);
    await commands.handleMention({ ...mention, text: "connect" });
    assert.ok(JSON.stringify(picker).includes(orcaAgent.ref.target));
    await commands.handlePairSelect({ ...mention, terminalId: orcaAgent.ref.target });
    const pairing = pairings[0];
    assert.equal(pairing?.paneId, orcaAgent.ref.target);

    const cwd = join(fake.sessionsDir, "sample");
    const outbox = join(cwd, ".cctag", "outbox");
    mkdirSync(outbox, { recursive: true });
    writeFileSync(join(outbox, "sample.txt"), "sample");
    await engine.uploadOutboxAdditions(pairing, cwd, {}, []);
    assert.deepEqual(uploads, ["sample.txt"]);
    pairings.push({ ...pairing, key: "other", paneId: "hc:t1" });
    await engine.uploadOutboxAdditions(pairing, cwd, {}, []);
    assert.deepEqual(uploads, ["sample.txt"]);
    assert.match(replies.at(-1) ?? "", /herdr-coreのインスタンス一覧/);
    assert.deepEqual(fake.calls(), []);

    await fake.startCore();
    assert.equal((await terminals.list()).agents.at(-1)?.ref.target, "hc:t1");
    const brokenCore = new HcBackend(join(fake.sessionsDir, "missing-hc"), { socket: fake.socket });
    const incomplete = await createTerminals({ herdr: mock(herdrAgent), orca: null, "herdr-core": brokenCore }).list();
    assert.equal(incomplete.complete, false);
    assert.equal(incomplete.failures[0]?.backend, "herdr-core");
  } finally {
    await fake.cleanup();
  }
});
