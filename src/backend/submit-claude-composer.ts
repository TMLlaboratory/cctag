import { setTimeout as delay } from "node:timers/promises";
import type { ClaudeComposer } from "../agents/claude/composer.js";
import type { SubmitContext, SubmitOutcome } from "./index.js";
import {
  BackendUnavailable,
  EMPTY_SUBMIT_COMPOSER_STATE,
  hasUnsendableC0Controls,
  SubmitRefused,
  UnknownTarget,
  type SubmitComposerState,
} from "./types.js";

export async function submitClaudeComposer(text: string, ctx: SubmitContext, ops: {
  read(): Promise<ClaudeComposer | null>;
  key(...names: string[]): Promise<void>;
  send(composer: SubmitComposerState): Promise<SubmitOutcome>;
}): Promise<SubmitOutcome> {
  let composer = EMPTY_SUBMIT_COMPOSER_STATE;
  const refuse = (reason: SubmitRefused["reason"]) => new SubmitRefused(reason, reason, composer);
  const notCancelled = () => {
    if (ctx.cancelled()) throw refuse("cancelled");
  };
  const read = async () => {
    const view = await ops.read().catch((error: unknown) => {
      if (error instanceof SubmitRefused) throw new SubmitRefused(error.reason, error.message, composer);
      // Before any key, a stopped core or a gone terminal is reported as such, not as an unread screen.
      if (composer.stash === "untouched" && (error instanceof BackendUnavailable || error instanceof UnknownTarget)) throw error;
      throw new SubmitRefused("incomplete-screen", `incomplete-screen: ${error instanceof Error ? error.message : String(error)}`, composer);
    });
    notCancelled();
    if (!view) throw refuse("incomplete-screen");
    if (!view.idle) throw refuse("not-idle");
    return view;
  };
  // A suggestion is replaced by whatever is typed over it, so it needs no key.
  const sendable = (view: ClaudeComposer) => view.content === "empty" || view.content === "suggestion";

  if (hasUnsendableC0Controls(text)) throw refuse("unsafe-text");
  notCancelled();
  const initial = await read();
  // Ctrl+S on an empty composer brings a stash back, so an existing one rules the key out.
  if (initial.stashed) throw refuse("existing-stash");
  if (initial.content === "ambiguous") throw refuse("probe-unverified");
  if (sendable(initial)) return ops.send(composer);
  // Ctrl+S on a multi-line or pasted draft has not been checked, so it is left untouched.
  if (initial.content === "unreadable") throw refuse("draft");

  // A menu or image conversion can interrupt submission before the draft comes back.
  if (text.trimStart().startsWith("/") || ctx.hasImages) throw refuse("draft");
  try {
    await ops.key("ctrl+s");
  } catch (error) {
    if (error instanceof SubmitRefused && error.reason === "cancelled") throw refuse("cancelled");
    composer = { ...composer, stash: "uncertain" };
    throw refuse("stash-unverified");
  }
  composer = { ...composer, stash: "uncertain" };
  // Exactly one Ctrl+S: a second press would toggle the stash back into the composer.
  // The first paint can predate Claude handling the key, so the wait starts once it is read.
  let deadline: number | null = null;
  for (;;) {
    const view = await read();
    deadline ??= Date.now() + 500;
    if (view.stashed && sendable(view)) break;
    // Text beside the stash marker is input typed after Ctrl+S; it must not ride along once it clears.
    if (view.stashed) throw refuse("stash-unverified");
    if (Date.now() >= deadline) throw refuse("stash-unverified");
    await delay(35);
  }
  composer = { ...composer, stash: "stashed" };
  notCancelled();
  return ops.send(composer);
}
