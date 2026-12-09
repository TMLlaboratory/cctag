import { test } from "node:test";
import assert from "node:assert/strict";
import { hookPermissionMenu, parseHookPermissionInput, PendingHookPermission, type HookDecision } from "./permission.js";

// The input Claude Code 2.1.337 gave a PermissionRequest hook for `mkdir e1-dir`.
const MKDIR = {
  session_id: "3f8ec9dc-cdb7-4a40-acd1-11fadca4e3fd",
  hook_event_name: "PermissionRequest",
  tool_name: "Bash",
  tool_input: { command: "mkdir e1-dir", description: "Create directory e1-dir" },
  permission_suggestions: [
    { type: "addDirectories", directories: ["/work/hooktest"], destination: "session" },
    { type: "setMode", mode: "acceptEdits", destination: "session" },
  ],
};

test("a hooked request becomes Yes, one button per suggestion, then No", () => {
  const input = parseHookPermissionInput(MKDIR);
  assert.ok(input);
  const { menu, decisions } = hookPermissionMenu(input);
  assert.deepEqual(menu.choices, [
    { num: "1", label: "Yes" },
    { num: "2", label: "Yes, and allow access to /work/hooktest" },
    { num: "3", label: "Yes, and switch to acceptEdits mode" },
    { num: "4", label: "No" },
  ]);
  assert.equal(menu.snippet, "Bash\n\nmkdir e1-dir\n\nCreate directory e1-dir");
  assert.deepEqual(decisions.get("1"), { behavior: "allow" });
  assert.deepEqual(decisions.get("2"), { behavior: "allow", updatedPermissions: [MKDIR.permission_suggestions[0]] });
  assert.equal(decisions.get("4")?.behavior, "deny");
});

test("a rule suggestion names its rules, and one it cannot describe is not offered", () => {
  const input = parseHookPermissionInput({
    ...MKDIR,
    permission_suggestions: [
      { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "mkdir:*" }], behavior: "allow", destination: "localSettings" },
      { type: "somethingNew" },
    ],
  });
  assert.ok(input);
  assert.deepEqual(hookPermissionMenu(input).menu.choices.map((c) => c.label), [
    "Yes",
    "Yes, and don't ask again for Bash(mkdir:*)",
    "No",
  ]);
});

test("a tool without a command is shown as its input", () => {
  const input = parseHookPermissionInput({ ...MKDIR, tool_name: "Write", tool_input: { file_path: "/a.txt", content: "hi" } });
  assert.ok(input);
  assert.equal(hookPermissionMenu(input).menu.snippet, 'Write\n\n{\n  "file_path": "/a.txt",\n  "content": "hi"\n}');
});

test("input without the fields cctag reads is refused", () => {
  assert.equal(parseHookPermissionInput({ ...MKDIR, tool_input: "mkdir" }), null);
  assert.equal(parseHookPermissionInput({ ...MKDIR, session_id: undefined }), null);
  assert.equal(parseHookPermissionInput(null), null);
});

test("a pending request is settled once, and a decision after the hook went away is refused", () => {
  const input = parseHookPermissionInput(MKDIR);
  assert.ok(input);
  const replies: Array<HookDecision | null> = [];
  const decided = new PendingHookPermission(input, (d) => replies.push(d));
  assert.equal(decided.decide("9"), false);
  assert.equal(decided.decide("1"), true);
  decided.release();
  assert.deepEqual(replies, [{ behavior: "allow" }]);

  const gone = new PendingHookPermission(input, (d) => replies.push(d));
  assert.equal(gone.close(), true);
  assert.equal(gone.decide("1"), false);
  assert.equal(gone.close(), false);
  assert.equal(replies.length, 1);
});
