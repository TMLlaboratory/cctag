import type { AskUserQuestionPaneInfo, PermissionMenu } from "../agents/driver.js";

export type PermissionSuggestion = { type: string } & Record<string, unknown>;

export interface HookPermissionInput {
  session_id: string;
  tool_name: string;
  tool_input: Record<string, unknown>;
  permission_suggestions: PermissionSuggestion[];
  permission_mode?: string;
  agent_id?: string;
  agent_type?: string;
}

export type HookDecision =
  | { behavior: "allow"; updatedInput?: Record<string, unknown>; updatedPermissions?: PermissionSuggestion[] }
  | { behavior: "deny"; message: string; interrupt?: true };

export const decline: HookDecision = { behavior: "deny", message: "The user declined this request from Slack.", interrupt: true };
const autoMode = { type: "setMode", mode: "auto", destination: "session" };
// Without a mode, leaving plan mode restores the mode from before it (Claude Code 2.1.337), not manual approval.
const manualMode = { type: "setMode", mode: "default", destination: "session" };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSuggestion(value: unknown): value is PermissionSuggestion {
  return isRecord(value) && typeof value.type === "string";
}

export function parseHookPermissionInput(value: unknown): HookPermissionInput | null {
  if (!isRecord(value)) return null;
  const { session_id, tool_name, tool_input, permission_suggestions, permission_mode, agent_id, agent_type } = value;
  if (typeof session_id !== "string" || typeof tool_name !== "string" || !isRecord(tool_input)) return null;
  return {
    session_id, tool_name, tool_input,
    permission_suggestions: Array.isArray(permission_suggestions) ? permission_suggestions.filter(isSuggestion) : [],
    ...(typeof permission_mode === "string" && { permission_mode }),
    ...(typeof agent_id === "string" && { agent_id }),
    ...(typeof agent_type === "string" && { agent_type }),
  };
}

export function parseHookDecision(value: unknown): HookDecision | null {
  if (!isRecord(value)) return null;
  if (value.behavior === "allow") {
    const { updatedInput, updatedPermissions } = value;
    if (updatedInput !== undefined && !isRecord(updatedInput)) return null;
    if (updatedPermissions !== undefined && !(Array.isArray(updatedPermissions) && updatedPermissions.every(isSuggestion))) return null;
    return { behavior: "allow", ...(updatedInput && { updatedInput }), ...(updatedPermissions && { updatedPermissions }) };
  }
  if (value.behavior === "deny" && typeof value.message === "string" &&
      (value.interrupt === undefined || value.interrupt === true)) {
    return { behavior: "deny", message: value.message, ...(value.interrupt && { interrupt: true }) };
  }
  return null;
}

function suggestionLabel(suggestion: PermissionSuggestion): string | null {
  if (suggestion.type === "addRules" && Array.isArray(suggestion.rules)) {
    const rules = suggestion.rules.filter(isRecord).flatMap(({ toolName, ruleContent }) =>
      typeof toolName !== "string" ? [] : [typeof ruleContent === "string" ? `${toolName}(${ruleContent})` : toolName]);
    return rules.length ? `Yes, and don't ask again for ${rules.join(", ")}` : null;
  }
  if (suggestion.type === "addDirectories" && Array.isArray(suggestion.directories) && suggestion.directories.length) {
    return `Yes, and allow access to ${suggestion.directories.join(", ")}`;
  }
  if (suggestion.type === "setMode" && typeof suggestion.mode === "string") {
    return `Yes, and switch to ${suggestion.mode} mode`;
  }
  return null;
}

export function hookPermissionMenu(input: HookPermissionInput): { menu: PermissionMenu; decisions: Map<string, HookDecision> } {
  const decisions = new Map<string, HookDecision>();
  const choices: PermissionMenu["choices"] = [];
  function add(label: string, decision: HookDecision) {
    const num = String(choices.length + 1);
    choices.push({ num, label });
    decisions.set(num, decision);
  }

  let snippet: string;
  if (input.tool_name === "ExitPlanMode") {
    snippet = String(input.tool_input.plan);
    add("Yes, and use auto mode", { behavior: "allow", updatedInput: input.tool_input, updatedPermissions: [autoMode] });
    add("Yes, manually approve edits", { behavior: "allow", updatedInput: input.tool_input, updatedPermissions: [manualMode] });
  } else {
    const { command, description } = input.tool_input;
    const detail = typeof command === "string"
      ? [command, typeof description === "string" ? description : ""].filter(Boolean).join("\n\n")
      : JSON.stringify(input.tool_input, null, 2);
    snippet = `${input.tool_name}${input.agent_type ? ` · ${input.agent_type}` : ""}\n\n${detail}`;
    add("Yes", { behavior: "allow" });
    const defaultBash = input.tool_name === "Bash" && input.permission_mode === "default";
    const suggestions = input.permission_suggestions.filter(s =>
      !(defaultBash && s.type === "setMode" && s.mode === "auto"));
    for (const suggestion of suggestions) {
      if (choices.length >= (defaultBash ? 3 : 4)) break;
      const label = suggestionLabel(suggestion);
      if (label) add(label, { behavior: "allow", updatedPermissions: [suggestion] });
    }
    if (defaultBash) add("Yes, and switch to auto mode", { behavior: "allow", updatedPermissions: [autoMode] });
    add("No", decline);
  }
  return { menu: { choices, snippet }, decisions };
}

export interface HookQuestion extends AskUserQuestionPaneInfo {
  previews: string[];
}

export function hookQuestions(input: HookPermissionInput): HookQuestion[] | null {
  const { questions } = input.tool_input;
  if (!Array.isArray(questions) || !questions.length) return null;
  const result: HookQuestion[] = [];
  for (const q of questions) {
    if (!isRecord(q) || typeof q.question !== "string" || typeof q.header !== "string" ||
        !Array.isArray(q.options) || !q.options.length || result.some(other => other.question === q.question)) return null;
    const options: HookQuestion["options"] = [];
    const previews: string[] = [];
    for (const o of q.options) {
      if (!isRecord(o) || typeof o.label !== "string") return null;
      options.push({ label: o.label, ...(typeof o.description === "string" && { description: o.description }) });
      if (typeof o.preview === "string" && o.preview) previews.push(`${o.label}\n${o.preview}`);
    }
    result.push({ question: q.question, header: q.header, multiSelect: q.multiSelect === true, options, previews });
  }
  return result;
}
