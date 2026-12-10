import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { configureHook, hookCommand } from "./settings.js";

test("install and uninstall follow the settings symlink, preserve its mode and keep neighboring hooks", t => {
  const dir = mkdtempSync(join(tmpdir(), "cctag-settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, "managed.json");
  const path = join(dir, "settings.json");
  const other = { type: "command", command: "audit my-cctag-spoke hook" };
  const group = { matcher: "Bash", hooks: [other, { type: "command", command: "cctag-spoke hook" }] };
  const settings = { model: "opus", hooks: { Stop: [{ hooks: [other] }], PermissionRequest: [group] } };
  writeFileSync(target, JSON.stringify(settings));
  chmodSync(target, 0o640);
  symlinkSync("managed.json", path);
  const run = (action: string) => execFileSync(process.execPath,
    ["--import", "tsx", fileURLToPath(new URL("../spoke/index.ts", import.meta.url)), action],
    { env: { ...process.env, CLAUDE_CONFIG_DIR: dir } });
  configureHook(dir, hookCommand("/previous checkout/cctag-spoke"));
  run("install");
  const installed = readFileSync(target, "utf8");
  const read = JSON.parse(installed);
  assert.equal(read.model, settings.model);
  assert.deepEqual(read.hooks.Stop, settings.hooks.Stop);
  assert.deepEqual(read.hooks.PermissionRequest[0], { matcher: "Bash", hooks: [other] });
  assert.equal(read.hooks.PermissionRequest.length, 2);
  const [hook] = read.hooks.PermissionRequest[1].hooks;
  assert.equal(hook.timeout, 86400);
  assert.ok(hook.command.includes(process.execPath));
  assert.ok(!hook.command.includes("previous checkout"));
  run("install");
  assert.equal(readFileSync(target, "utf8"), installed);
  run("uninstall");
  run("uninstall");
  assert.deepEqual(JSON.parse(readFileSync(target, "utf8")), {
    ...settings, hooks: { ...settings.hooks, PermissionRequest: [{ matcher: "Bash", hooks: [other] }] },
  });
  assert.equal(statSync(target).mode & 0o777, 0o640);
  assert.ok(lstatSync(path).isSymbolicLink());
});

test("a missing config is created and invalid JSON or an incompatible hook table is left untouched", t => {
  const dir = mkdtempSync(join(tmpdir(), "cctag-settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = join(dir, "claude");
  const path = join(config, "settings.json");
  configureHook(config, hookCommand("/test/cctag-spoke"));
  assert.ok(existsSync(path));
  configureHook(config, null);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { hooks: {} });
  for (const raw of ["invalid json", "[]", '{"hooks":null}', '{"hooks":{"PermissionRequest":"keep"}}']) {
    writeFileSync(path, raw);
    for (const command of [null, hookCommand("/test/cctag-spoke")]) assert.throws(() => configureHook(config, command));
    assert.equal(readFileSync(path, "utf8"), raw);
  }
});

test("native and checkout commands run their absolute paths with hook as one argument, and only inside a herdr-core terminal", t => {
  const dir = mkdtempSync(join(tmpdir(), "cctag-settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "native spoke's executable");
  writeFileSync(bin, '#!/bin/sh\nprintf "%s" "$1"\n', { mode: 0o700 });
  const js = join(dir, "a $ checkout's entry.cjs");
  writeFileSync(js, 'process.stdout.write(process.argv[2])');
  for (const command of [hookCommand(bin), hookCommand(process.execPath, js)]) {
    const run = (env: NodeJS.ProcessEnv) => execFileSync("/bin/sh", ["-c", command], { cwd: dir, encoding: "utf8", env });
    assert.equal(run({ ...process.env, HC_TERMINAL_ID: "t1" }), "hook");
    const { HC_TERMINAL_ID: _, ...outside } = process.env;
    assert.equal(run(outside), "");
  }
});
