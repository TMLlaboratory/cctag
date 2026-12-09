import { parseHookPermissionInput } from "./permission.js";
import { askSpokes } from "./socket.js";

/**
 * `cctag-spoke hook`: Claude Code's PermissionRequest hook. Returns what to
 * print on stdout — empty when no Spoke relays the request, which leaves the
 * terminal's dialog as the only way to answer it.
 */
export async function runPermissionHook(stdin: string, env: NodeJS.ProcessEnv, socketDir: string): Promise<string> {
  let raw: unknown;
  try {
    raw = JSON.parse(stdin);
  } catch {
    return "";
  }
  if (raw === null || typeof raw !== "object" || !("hook_event_name" in raw) || raw.hook_event_name !== "PermissionRequest") {
    return "";
  }
  const input = parseHookPermissionInput(raw);
  const terminal = env.HC_TERMINAL_ID;
  if (!input || !terminal) return "";
  const decision = await askSpokes(socketDir, `hc:${terminal}`, input);
  return decision ? JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } }) : "";
}
