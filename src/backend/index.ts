import type { BlindPermissionPrompt, VerifiedModelMenuPrompt, VerifiedPrompt } from "./prompt.js";
import type { AgentDriver } from "../agents/driver.js";
import { BackendUnavailable, CoreNotRunning, type AgentInfo, type BackendName, type AgentRef, type HcCodexPromptContext, type ListResult, type ScreenSnapshot, UnknownTarget } from "./types.js";
import { backendForTarget } from "./target.js";

export * from "./types.js";

export interface SubmitOutcome {
  status: "started" | "accepted";
  draftStashed: boolean;
}

export interface SubmitContext {
  driver: AgentDriver;
  cancelled(): boolean;
  transcriptGrew(): boolean | null;
  /** Whether the agent's transcript says its last turn ended; absent when no transcript is known. */
  turnEnded?(): Promise<boolean>;
  /** Herdr's existing image-upload retry budget; ordinary prompts use one poll. */
  retryLimit: number;
  /** The poll interval already used by TurnEngine before moving submit here. */
  pollIntervalMs: number;
  hasImages?: boolean;
}

export interface AnswerChannel {
  digit(n: number, terminal?: boolean): Promise<void>;
  text(value: string): Promise<void>;
  move(direction: "Up" | "Down", count: number): Promise<void>;
  confirm(expectedLabel: string, terminal?: boolean): Promise<void>;
  /** Close after the driver has observed that its final write completed the answer. */
  complete(): void;
}

/** The `/model` menu channel; Escape is not exposed on ordinary answers. */
export interface ModelAnswerChannel extends AnswerChannel {
  escape(): Promise<void>;
}

export interface BlindChannel {
  answer(choice: "y" | "n"): Promise<void>;
}

export interface ComposerChannel {
  backTab(): Promise<void>;
}

export interface Terminals {
  list(requiredBackend?: BackendName): Promise<ListResult>;
  get(target: string): Promise<AgentInfo | null>;
  exists(target: string): Promise<boolean>;
  read(target: string, lines: number, region: "screen" | "history", hcCodex?: HcCodexPromptContext): Promise<ScreenSnapshot>;
  submit(ref: AgentRef, text: string, ctx: SubmitContext): Promise<SubmitOutcome>;
  openAnswer(ref: AgentRef, prompt: VerifiedPrompt, purpose?: "claude-model-switch"): AnswerChannel;
  openModelAnswer(ref: AgentRef, prompt: VerifiedModelMenuPrompt): ModelAnswerChannel;
  openBlind(ref: AgentRef, prompt: BlindPermissionPrompt): BlindChannel;
  openComposer(ref: AgentRef, driver: AgentDriver): ComposerChannel;
}

export interface TerminalBackends {
  herdr: Terminals | null;
  orca: Terminals | null;
  "herdr-core": Terminals | null;
}

function collisionMessage(agent: AgentInfo): string {
  return `herdr target collision: reserved ${backendForTarget(agent.ref.target)} namespace returned as ${agent.ref.target}`;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Routes explicit `orca:` / `hc:` targets and combines the enabled backends' lists. */
export function createTerminals(backends: TerminalBackends): Terminals {
  const enabled = (Object.entries(backends) as Array<[BackendName, Terminals | null]>).filter(
    (entry): entry is [BackendName, Terminals] => entry[1] !== null,
  );
  if (enabled.length === 0) throw new BackendUnavailable("No terminal backend is enabled");

  const backendFor = (target: string): Terminals => {
    const name = backendForTarget(target);
    const backend = backends[name];
    if (!backend) throw new UnknownTarget(`No ${name} backend is enabled for target ${target}`);
    return backend;
  };

  return {
    async list(requiredBackend?: BackendName): Promise<ListResult> {
      const agents: AgentInfo[] = [];
      const failures: ListResult["failures"] = [];
      const notices: string[] = [];
      let complete = !requiredBackend || backends[requiredBackend] !== null;
      if (!complete && requiredBackend) {
        failures.push({ backend: requiredBackend, reason: "Backend is disabled" });
      }
      const results = await Promise.all(
        enabled.map(async ([name, backend]) => {
          try {
            return { name, ok: true as const, result: await backend.list() };
          } catch (error) {
            return { name, ok: false as const, error };
          }
        }),
      );
      for (const item of results) {
        if (!item.ok) {
          if (item.name === "herdr-core" && item.error instanceof CoreNotRunning &&
              enabled.length > 1 && requiredBackend !== item.name) continue;
          failures.push({ backend: item.name, reason: errorMessage(item.error) });
          complete = false;
          continue;
        }
        const collision = item.name === "herdr" ? item.result.agents.find((agent) => backendForTarget(agent.ref.target) !== "herdr") : null;
        agents.push(
          ...item.result.agents.filter((agent) => item.name !== "herdr" || backendForTarget(agent.ref.target) === "herdr"),
        );
        failures.push(...item.result.failures);
        notices.push(...item.result.notices);
        complete = complete && item.result.complete;
        if (collision) {
          failures.push({ backend: "herdr", reason: collisionMessage(collision) });
          complete = false;
        }
      }
      return { agents, failures, complete, notices };
    },
    async get(target: string): Promise<AgentInfo | null> {
      const agent = await backendFor(target).get(target);
      if (backendForTarget(target) === "herdr" && agent && backendForTarget(agent.ref.target) !== "herdr") {
        throw new BackendUnavailable(collisionMessage(agent));
      }
      return agent;
    },
    exists(target: string): Promise<boolean> {
      return backendFor(target).exists(target);
    },
    read(target: string, lines: number, region: "screen" | "history", hcCodex?: HcCodexPromptContext): Promise<ScreenSnapshot> {
      return backendFor(target).read(target, lines, region, hcCodex);
    },
    submit(ref: AgentRef, text: string, ctx: SubmitContext): Promise<SubmitOutcome> {
      return backendFor(ref.target).submit(ref, text, ctx);
    },
    openAnswer(ref: AgentRef, prompt: VerifiedPrompt, purpose?: "claude-model-switch") {
      return backendFor(ref.target).openAnswer(ref, prompt, purpose);
    },
    openModelAnswer(ref: AgentRef, prompt: VerifiedModelMenuPrompt) {
      return backendFor(ref.target).openModelAnswer(ref, prompt);
    },
    openBlind(ref: AgentRef, prompt: BlindPermissionPrompt) {
      return backendFor(ref.target).openBlind(ref, prompt);
    },
    openComposer(ref: AgentRef, driver: AgentDriver) {
      return backendFor(ref.target).openComposer(ref, driver);
    },
  };
}
