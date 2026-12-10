import { chmodSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { isRecord } from "./permission.js";

const marker = " # cctag PermissionRequest";

function quote(path: string): string {
  return "'" + path.replaceAll("'", "'\\''") + "'";
}

function realPath(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/**
 * The path the hook should start: the first PATH entry that resolves to the running executable, else the executable.
 * `process.execPath` is the resolved file, which on Homebrew is a versioned `Cellar/node/<version>/bin/node` that the
 * next `brew upgrade` deletes, leaving the hook unable to start while `/opt/homebrew/bin/node` keeps working.
 */
export function launcherPath(execPath: string, searchPath = ""): string {
  const target = realPath(execPath);
  if (!target) return execPath;
  for (const dir of searchPath.split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const candidate = join(dir, basename(execPath));
    if (realPath(candidate) === target) return candidate;
  }
  return execPath;
}

export function hookCommand(execPath: string, entry?: string): string {
  const args = [execPath, ...(entry ? [entry] : [])].map(path => quote(resolve(path)));
  // Claude Code runs the hook for every session; outside herdr-core there is no terminal to relay, so skip starting the Spoke.
  return `[ -z "$HC_TERMINAL_ID" ] || exec ${args.join(" ")} hook${marker}`;
}

function isCctagHook(value: unknown): boolean {
  if (!isRecord(value) || value.type !== "command" || typeof value.command !== "string") return false;
  return value.command.endsWith(marker) || /^(?:cctag-spoke|\/[^\s;&|]*\/cctag-spoke|node \/[^\s;&|]*\/dist\/spoke\/index\.js) hook$/u.test(value.command);
}

function targetPath(path: string): string {
  const visited = new Set<string>();
  while (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
    if (visited.has(path)) throw new Error(`settings symlink loop at ${path}`);
    visited.add(path);
    path = resolve(dirname(path), readlinkSync(path));
  }
  return path;
}

export function configureHook(configDir: string, command: string | null): void {
  const path = targetPath(join(configDir, "settings.json"));
  const stat = statSync(path, { throwIfNoEntry: false });
  const raw = stat ? readFileSync(path, "utf8") : "{}";
  let settings: unknown;
  try {
    settings = JSON.parse(raw);
  } catch (error) {
    throw new Error(`${path} is not valid JSON, so it was left unchanged: ${error instanceof Error ? error.message : error}`);
  }
  if (!isRecord(settings)) throw new Error(`Expected an object in ${path}`);
  const hooks = settings.hooks === undefined ? {} : settings.hooks;
  if (!isRecord(hooks)) throw new Error(`Expected hooks to be an object in ${path}`);
  const groups = hooks.PermissionRequest === undefined ? [] : hooks.PermissionRequest;
  if (!Array.isArray(groups)) throw new Error(`Expected hooks.PermissionRequest to be an array in ${path}`);
  const next = groups.flatMap(group => {
    if (!isRecord(group) || !Array.isArray(group.hooks)) return [group];
    const other = group.hooks.filter(hook => !isCctagHook(hook));
    if (other.length === group.hooks.length) return [group];
    return other.length ? [{ ...group, hooks: other }] : [];
  });
  if (command) next.push({ hooks: [{ type: "command", command, timeout: 86400 }] });
  if (stat && JSON.stringify(next) === JSON.stringify(groups)) return;
  if (next.length) hooks.PermissionRequest = next;
  else delete hooks.PermissionRequest;
  if (settings.hooks !== undefined || next.length) settings.hooks = hooks;

  mkdirSync(dirname(path), { recursive: true });
  const temp = join(dirname(path), `.cctag-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, JSON.stringify(settings, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    if (stat) chmodSync(temp, stat.mode & 0o7777);
    renameSync(temp, path);
  } finally {
    if (lstatSync(temp, { throwIfNoEntry: false })) unlinkSync(temp);
  }
}
