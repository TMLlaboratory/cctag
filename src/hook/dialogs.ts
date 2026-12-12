import type { AgentInfo } from "../backend/types.js";
import { ExpectationLost } from "../backend/types.js";
import type { MessageHandle, Notifier } from "../notifier.js";
import type { Pairing } from "../pairing.js";
import { optionNumbersIn, askUserQuestionAnsweredText, askUserQuestionBlocks, permissionActions, permissionBlocks } from "../slack/blocks.js";
import { decline, hookPermissionMenu, hookQuestions, type HookDecision, type HookPermissionInput, type HookQuestion } from "./permission.js";

const HOOK_GRACE_MS = 2_000;
// Claude Code 2.1.337 leaves the hook running when the terminal answers first, so the two endings look alike here.
const CLOSED = "（端末で回答済み、または期限切れ）";

interface Dialog {
  pairing: Pairing;
  input: HookPermissionInput;
  reply: (decision: HookDecision | null) => void;
  questions: HookQuestion[];
  answers: Map<string, string>;
  menu: ReturnType<typeof hookPermissionMenu> | null;
  id: number;
  gone?: boolean;
  post?: Promise<MessageHandle>;
  /** The last state of the subagent's herdr-core record, once one has been seen. */
  record?: string | null;
  /** The main agent's blocked report (herdr-core's status_ms) its post was shown under. */
  period?: { at?: number };
}

interface BlockedPeriod {
  sessionId: string | null;
  at?: number;
  timer?: NodeJS.Timeout;
}

export class HookDialogs {
  private readonly dialogs = new Set<Dialog>();
  private readonly blocked = new Map<string, BlockedPeriod>();

  constructor(
    private readonly notifier: Notifier,
    private readonly nextId: () => number,
    private readonly get: (paneId: string) => Promise<AgentInfo | null>,
  ) {}

  offer(pairing: Pairing, input: HookPermissionInput, reply: Dialog["reply"]): (() => void) | null {
    const questions = input.tool_name === "AskUserQuestion" ? hookQuestions(input) : [];
    if (!questions || (input.tool_name === "ExitPlanMode" && typeof input.tool_input.plan !== "string")) return null;
    const dialog: Dialog = {
      pairing, input, reply, questions, answers: new Map(), id: this.nextId(),
      menu: questions.length ? null : hookPermissionMenu(input),
    };
    this.dialogs.add(dialog);
    // Waiting for adoption would miss a short-lived prompt on a newly paired pane.
    void this.get(pairing.paneId).then(agent => {
      if (!this.dialogs.has(dialog)) return;
      if (!agent || agent.agent !== "claude" || agent.sessionId !== input.session_id) {
        this.finish(dialog, null, CLOSED);
        return;
      }
      if (agent.evidence.kind === "classified" && agent.evidence.status === "blocked") this.observe(pairing, agent);
      if (this.dialogs.has(dialog) && !dialog.post && input.agent_id) this.post(dialog);
    }).catch(error => console.error("[hook] could not verify the session:", error));
    return () => {
      if (!this.dialogs.has(dialog)) return;
      dialog.gone = true;
      this.finish(dialog, null, CLOSED);
    };
  }

  observe(pairing: Pairing, agent: AgentInfo | null): void {
    const { paneId } = pairing;
    const previous = this.blocked.get(paneId);
    const dialogs = [...this.dialogs].filter(d => d.pairing.paneId === paneId);
    const waiting = agent?.agent === "claude" && agent.evidence.kind === "classified" && agent.evidence.status === "blocked";
    if (previous && (!waiting || previous.sessionId !== agent?.sessionId || previous.at !== agent.hcBlockedAt)) {
      clearTimeout(previous.timer);
      this.blocked.delete(paneId);
    }
    for (const d of dialogs) {
      if (!agent || agent.agent !== "claude" || agent.sessionId !== d.input.session_id || d.pairing.key !== pairing.key) {
        this.finish(d, null, CLOSED);
      } else if (!d.input.agent_id) {
        // A new blocked report means the terminal answered this one and went straight to the next, in about 0.1 s.
        if (d.period && (!waiting || d.period.at !== agent.hcBlockedAt)) this.finish(d, null, CLOSED);
      } else {
        // The root's blocked period belongs to whichever dialog the terminal shows; a background
        // subagent's request shows none while its hook waits, so only its own record can end it.
        const record = agent.hcRecords?.[d.input.agent_id];
        if ((d.record !== undefined && record === undefined) || (d.record === "blocked" && record !== "blocked")) {
          this.finish(d, null, CLOSED);
        } else if (record !== undefined) {
          d.record = record;
        }
      }
    }
    if (!waiting) return;
    const available = dialogs.filter(d => this.dialogs.has(d));
    const block = this.blocked.get(paneId);
    if (!block) {
      this.startBlockedPeriod(pairing, agent, available.length > 0);
    } else if (available.length) {
      clearTimeout(block.timer);
      block.timer = undefined;
    }
    for (const dialog of available) {
      if (dialog.gone || dialog.post) continue;
      if (!dialog.input.agent_id) dialog.period = { at: agent.hcBlockedAt };
      this.post(dialog);
    }
  }

  private startBlockedPeriod(pairing: Pairing, agent: AgentInfo, hasHook: boolean): void {
    const pane = pairing.paneId;
    const period: BlockedPeriod = { sessionId: agent.sessionId, at: agent.hcBlockedAt };
    this.blocked.set(pane, period);
    if (agent.hcFolderTrust) {
      void this.notifier.postReply(pairing.channel, pairing.threadTs ?? "",
        "フォルダの信頼を求められています。ディレクトリを確認して端末で回答してください。").catch(console.error);
      return;
    }
    if (hasHook) return;
    const deadline = (agent.hcBlockedAt ?? Date.now()) + HOOK_GRACE_MS;
    period.timer = setTimeout(() => {
      void this.checkMissingHook(pairing, period).catch(error => {
        if (this.blocked.get(pane) === period) this.blocked.delete(pane);
        console.error("[hook] could not check the blocked terminal:", error);
      });
    }, Math.max(0, deadline - Date.now()));
  }

  private async checkMissingHook(pairing: Pairing, period: BlockedPeriod): Promise<void> {
    const current = await this.get(pairing.paneId);
    if (!period.timer || this.blocked.get(pairing.paneId) !== period) return;
    this.observe(pairing, current);
    if (!period.timer || this.blocked.get(pairing.paneId) !== period) return;
    period.timer = undefined;
    await this.notifier.postReply(pairing.channel, pairing.threadTs ?? "",
      "このダイアログはhookから届かなかったため、Slackからは答えられません。端末で回答してください。hookを入れていない場合は `cctag-spoke install` で入れられます。");
  }

  private post(d: Dialog): void {
    const { paneId, channel, threadTs } = d.pairing;
    const q = d.questions[d.answers.size];
    const plan = d.input.tool_name === "ExitPlanMode";
    const title = q ? `❓ ${q.header}: ${q.question}` : plan ? "📋 プランの承認" : "⚠️ 許可リクエスト";
    const blocks = q ? askUserQuestionBlocks(paneId, d.id, q) :
      permissionBlocks(paneId, d.id, d.menu!.menu, plan ? title : undefined);
    if (q) {
      const previews = q.previews.flatMap(preview => (preview.match(/[\s\S]{1,2900}/gu) ?? [])
        .map(text => ({ type: "section", text: { type: "plain_text", text } })));
      blocks.splice(1, 0, ...previews);
      blocks.push(permissionActions(paneId, d.id, [{ num: "no", label: "回答を断る" }]));
    }
    if (q || plan) {
      let hint = plan ? "修正してほしい点はスレッドに返信してください。" : "";
      if ([...this.dialogs].some(other => other !== d && !other.gone && other.pairing.paneId === paneId &&
        (other.questions.length || other.input.tool_name === "ExitPlanMode"))) {
        hint += `回答待ちの投稿が複数ある場合は \`#${d.id} 回答\` と返信してください。`;
      }
      if (hint) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: hint }] });
    }
    const send = async () => {
      // A single message cannot carry more than 50 Slack blocks.
      while (blocks.length > 50) {
        await this.notifier.postMessage(channel, threadTs ?? "", title, blocks.splice(0, Math.min(50, blocks.length - 50)));
      }
      return this.notifier.postMessage(channel, threadTs ?? "", title, blocks);
    };
    d.post = send();
    void d.post.catch(error => {
      console.error("[hook] could not post the dialog:", error);
      this.finish(d, null, CLOSED);
    });
  }

  private finish(d: Dialog, decision: HookDecision | null, text: string): boolean {
    if (!this.dialogs.delete(d)) return false;
    if (!d.gone) d.reply(decision);
    void d.post?.then(handle => handle.update(d.gone ? CLOSED : text, [])).catch(console.error);
    return true;
  }

  clear(paneId?: string): void {
    for (const [pane, block] of this.blocked) {
      if (paneId !== undefined && pane !== paneId) continue;
      clearTimeout(block.timer);
      this.blocked.delete(pane);
    }
    for (const d of this.dialogs) if (!paneId || d.pairing.paneId === paneId) this.finish(d, null, CLOSED);
  }

  private find(pane: string, id: number, key?: string): Dialog | undefined {
    return [...this.dialogs].find(d => !d.gone && d.id === id && d.pairing.paneId === pane && d.pairing.key === key && d.post);
  }

  /** Reads the terminal again right before a Slack answer reaches the hook. */
  private async stillWaiting(d: Dialog): Promise<boolean> {
    let agent: AgentInfo | null;
    try {
      agent = await this.get(d.pairing.paneId);
    } catch (error) {
      console.error("[hook] could not check the terminal before answering:", error);
      return false;
    }
    // Claude Code 2.1.337 still applies a hook decision that arrives after the terminal answered,
    // so a post the last poll left open must not answer a dialog the terminal already closed.
    this.observe(d.pairing, agent);
    return this.dialogs.has(d) && !d.gone;
  }

  async permission(pane: string, id: number, key: string | undefined, num: string, actor?: string): Promise<boolean> {
    const d = this.find(pane, id, key);
    if (!d) return false;
    const decision = d.questions.length && num === "no" ? decline : d.menu?.decisions.get(num);
    if (!decision || !await this.stillWaiting(d)) return false;
    return this.finish(d, decision, `→ ${d.menu?.menu.choices.find(c => c.num === num)?.label ?? "回答を辞退しました"}${actor ? `（${actor}）` : ""}`);
  }

  async selection(pane: string, id: number, key: string | undefined, choice: number | number[], actor?: string): Promise<boolean> {
    const d = this.find(pane, id, key);
    if (!d) return false;
    const q = d.questions[d.answers.size];
    if (!q || q.multiSelect !== Array.isArray(choice)) return false;
    const indices = Array.isArray(choice) ? choice : [choice];
    if (!indices.length || new Set(indices).size !== indices.length ||
        !indices.every(i => Number.isInteger(i) && q.options[i])) return false;
    if (!await this.stillWaiting(d) || d.questions[d.answers.size] !== q) return false;
    this.answerQuestion(d, q, indices.map(i => q.options[i].label).join(", "), actor);
    return true;
  }

  async text(pane: string, text: string, kind: "question" | "plan"): Promise<boolean> {
    const addressed = /^#(\d+)\s+([\s\S]+)$/u.exec(text);
    const matches = [...this.dialogs].filter(d => !d.gone && d.pairing.paneId === pane && d.post &&
      (d.questions.length || d.input.tool_name === "ExitPlanMode") && (!addressed || d.id === Number(addressed[1])));
    if (matches.length > 1) {
      const candidates = matches
        .map(d => `• \`#${d.id}\` ${d.questions[d.answers.size]?.header ?? "プランの承認"}`)
        .join("\n");
      const hint = `返信先を指定してください。次の候補から番号を選び、\`#番号 回答\` の形式で返信してください。\n${candidates}`;
      throw new ExpectationLost(hint, hint);
    }
    const d = matches[0];
    if (!d || !await this.stillWaiting(d)) return false;
    const value = addressed?.[2] ?? text;
    const q = d.questions[d.answers.size];
    if (q && kind === "question") {
      const numbers = optionNumbersIn(value, q);
      this.answerQuestion(d, q, numbers ? numbers.map(i => q.options[i].label).join(", ") : value);
    } else if (!q && kind === "plan") {
      return this.finish(d, { behavior: "deny", message: value }, `→ 修正を依頼しました: ${value}`);
    } else return false;
    return true;
  }

  private answerQuestion(d: Dialog, q: HookQuestion, value: string, actor?: string): void {
    d.answers.set(q.question, value);
    const text = askUserQuestionAnsweredText(q.header, value, actor);
    if (d.answers.size === d.questions.length) {
      this.finish(d, { behavior: "allow", updatedInput: { ...d.input.tool_input, answers: Object.fromEntries(d.answers) } }, text);
    } else {
      void d.post?.then(handle => handle.update(text, [])).catch(console.error);
      d.id = this.nextId();
      this.post(d);
    }
  }
}
