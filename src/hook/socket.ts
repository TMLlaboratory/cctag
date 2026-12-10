import { chmodSync, lstatSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { createConnection, createServer, type Server } from "node:net";
import { dirname, join } from "node:path";
import { parseHookDecision, parseHookPermissionInput, type HookDecision, type HookPermissionInput } from "./permission.js";

/**
 * One line of JSON each way over a Unix socket: the hook sends
 * `{paneId, input}`, the Spoke answers `{decision}` (null for "not mine") and
 * closes. A hook that goes away before the answer has its post closed.
 */
const MAX_REQUEST_BYTES = 1 << 20;

export interface HookPermissionHandler {
  /** Null when this Spoke does not relay the request; otherwise the function to call when the hook goes away. */
  offerHookPermission(
    paneId: string,
    input: HookPermissionInput,
    reply: (decision: HookDecision | null) => void,
  ): (() => void) | null;
}

export function hookSocketName(hubSlug: string): string {
  return `hook-${hubSlug}.sock`;
}

export function startHookServer(path: string, handler: () => HookPermissionHandler | null): Server {
  const server = createServer((socket) => {
    let buffer = "";
    let replied = false;
    let onGone: (() => void) | null = null;
    const reply = (decision: HookDecision | null) => {
      if (replied) return;
      replied = true;
      socket.end(`${JSON.stringify({ decision })}\n`);
    };
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      if (replied || onGone) return;
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (Buffer.byteLength(buffer) > MAX_REQUEST_BYTES) { socket.destroy(); return; }
      if (end < 0) return;
      let request: unknown;
      try {
        request = JSON.parse(buffer.slice(0, end));
      } catch {
        request = null;
      }
      const paneId = request !== null && typeof request === "object" && "paneId" in request ? request.paneId : null;
      const input = request !== null && typeof request === "object" && "input" in request
        ? parseHookPermissionInput(request.input)
        : null;
      const target = handler();
      if (typeof paneId !== "string" || !input || !target) return reply(null);
      onGone = target.offerHookPermission(paneId, input, reply);
      if (!onGone) reply(null);
    });
    socket.on("close", () => {
      if (replied) return;
      replied = true;
      onGone?.();
    });
    socket.on("error", () => {});
  });
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  // The hook trusts whatever answers on these sockets, and mkdir leaves an existing directory's mode as it was.
  chmodSync(dirname(path), 0o700);
  if (lstatSync(path, { throwIfNoEntry: false })?.isSocket()) unlinkSync(path);
  server.listen(path, () => chmodSync(path, 0o600));
  return server;
}

function askSpoke(path: string, line: string, signal: AbortSignal): Promise<HookDecision | null> {
  return new Promise((resolve) => {
    const socket = createConnection(path);
    let buffer = "";
    const finish = (decision: HookDecision | null) => {
      socket.destroy();
      resolve(decision);
    };
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(line));
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (end < 0) return;
      try {
        const answer: unknown = JSON.parse(buffer.slice(0, end));
        finish(answer !== null && typeof answer === "object" && "decision" in answer ? parseHookDecision(answer.decision) : null);
      } catch {
        finish(null);
      }
    });
    socket.on("error", () => finish(null));
    socket.on("close", () => finish(null));
    signal.addEventListener("abort", () => finish(null));
  });
}

/** Asks every Spoke listening in `socketDir`; the first decision wins, and none means the terminal answers. */
export async function askSpokes(socketDir: string, paneId: string, input: HookPermissionInput): Promise<HookDecision | null> {
  let names: string[];
  try {
    names = readdirSync(socketDir).filter((name) => /^hook-.+\.sock$/u.test(name));
  } catch {
    return null;
  }
  if (names.length === 0) return null;
  const line = `${JSON.stringify({ paneId, input })}\n`;
  const abort = new AbortController();
  return new Promise((resolve) => {
    let pending = names.length;
    for (const name of names) {
      void askSpoke(join(socketDir, name), line, abort.signal).then((decision) => {
        if (decision) {
          abort.abort();
          resolve(decision);
        } else if (--pending === 0) {
          resolve(null);
        }
      });
    }
  });
}
