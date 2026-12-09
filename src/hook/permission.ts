import type { PermissionMenu } from "../agents/driver.js";

/** A permission update Claude Code proposes, passed back unchanged when chosen. */
export type PermissionSuggestion = { type: string } & Record<string, unknown>;

/** The fields cctag reads from Claude Code's PermissionRequest hook input. */
export interface HookPermissionInput {
  session_id: string;
  tool_name: string;
  tool_input: Record<string, unknown>;
  permission_suggestions: PermissionSuggestion[];
  agent_id?: string;
}

export type HookDecision =
  | { behavior: "allow"; updatedPermissions?: PermissionSuggestion[] }
  | { behavior: "deny"; message: string; interrupt: true };

const MAX_TOOL_INPUT_CHARS = 6_000;
// Yes and No take two of the five buttons a Slack prompt can carry.
const MAX_SUGGESTIONS = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseHookPermissionInput(value: unknown): HookPermissionInput | null {
  if (!isRecord(value)) return null;
  const { session_id, tool_name, tool_input, permission_suggestions, agent_id } = value;
  if (typeof session_id !== "string" || typeof tool_name !== "string" || !isRecord(tool_input)) return null;
  const suggestions = Array.isArray(permission_suggestions)
    ? permission_suggestions.filter((s): s is PermissionSuggestion => isRecord(s) && typeof s.type === "string")
    : [];
  return {
    session_id,
    tool_name,
    tool_input,
    permission_suggestions: suggestions,
    ...(typeof agent_id === "string" ? { agent_id } : {}),
  };
}

export function parseHookDecision(value: unknown): HookDecision | null {
  if (!isRecord(value)) return null;
  if (value.behavior === "allow") {
    const updates = value.updatedPermissions;
    if (updates === undefined) return { behavior: "allow" };
    if (!Array.isArray(updates) || !updates.every((u) => isRecord(u) && typeof u.type === "string")) return null;
    return { behavior: "allow", updatedPermissions: updates as PermissionSuggestion[] };
  }
  if (value.behavior === "deny" && typeof value.message === "string") {
    return { behavior: "deny", message: value.message, interrupt: true };
  }
  return null;
}

function suggestionLabel(suggestion: PermissionSuggestion): string | null {
  const list = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
  if (suggestion.type === "addRules" && Array.isArray(suggestion.rules)) {
    const rules = suggestion.rules
      .filter(isRecord)
      .flatMap((rule) =>
        typeof rule.toolName !== "string"
          ? []
          : [typeof rule.ruleContent === "string" ? `${rule.toolName}(${rule.ruleContent})` : rule.toolName],
      );
    return rules.length > 0 ? `Yes, and don't ask again for ${rules.join(", ")}` : null;
  }
  if (suggestion.type === "addDirectories") {
    const directories = list(suggestion.directories);
    return directories.length > 0 ? `Yes, and allow access to ${directories.join(", ")}` : null;
  }
  if (suggestion.type === "setMode" && typeof suggestion.mode === "string") {
    return `Yes, and switch to ${suggestion.mode} mode`;
  }
  return null;
}

function describeToolInput(toolName: string, toolInput: Record<string, unknown>): string {
  const { command, description } = toolInput;
  if (typeof command === "string") {
    return [toolName, command, typeof description === "string" ? description : ""].filter(Boolean).join("\n\n");
  }
  const json = JSON.stringify(toolInput, null, 2);
  return `${toolName}\n\n${json.length > MAX_TOOL_INPUT_CHARS ? `${json.slice(0, MAX_TOOL_INPUT_CHARS)}\n…` : json}`;
}

/**
 * The Slack buttons for a hooked permission request, numbered like the
 * terminal's menu: Yes, then each suggestion Claude Code offered, then No.
 */
export function hookPermissionMenu(input: HookPermissionInput): { menu: PermissionMenu; decisions: Map<string, HookDecision> } {
  const decisions = new Map<string, HookDecision>();
  const choices = [{ num: "1", label: "Yes" }];
  decisions.set("1", { behavior: "allow" });
  for (const suggestion of input.permission_suggestions) {
    if (choices.length > MAX_SUGGESTIONS) break;
    const label = suggestionLabel(suggestion);
    if (!label) continue;
    const num = String(choices.length + 1);
    choices.push({ num, label });
    decisions.set(num, { behavior: "allow", updatedPermissions: [suggestion] });
  }
  const no = String(choices.length + 1);
  choices.push({ num: no, label: "No" });
  decisions.set(no, { behavior: "deny", message: "The user denied this from Slack.", interrupt: true });
  return { menu: { choices, snippet: describeToolInput(input.tool_name, input.tool_input) }, decisions };
}

/**
 * One PermissionRequest hook process waiting on the Spoke. It is settled once:
 * by a Slack answer, by being released without a decision (the terminal's own
 * dialog then stays the only way to answer), or by the hook process going
 * away, which is what Claude Code does when the prompt is answered at the
 * terminal first.
 */
export class PendingHookPermission {
  readonly menu: PermissionMenu;
  private readonly decisions: Map<string, HookDecision>;
  private settled = false;

  constructor(
    readonly input: HookPermissionInput,
    private readonly reply: (decision: HookDecision | null) => void,
  ) {
    ({ menu: this.menu, decisions: this.decisions } = hookPermissionMenu(input));
  }

  get open(): boolean {
    return !this.settled;
  }

  decide(num: string): boolean {
    const decision = this.decisions.get(num);
    if (this.settled || !decision) return false;
    this.settled = true;
    this.reply(decision);
    return true;
  }

  release(): void {
    if (this.settled) return;
    this.settled = true;
    this.reply(null);
  }

  /** Returns whether it was still open, i.e. nobody had answered it yet. */
  close(): boolean {
    const wasOpen = !this.settled;
    this.settled = true;
    return wasOpen;
  }
}
