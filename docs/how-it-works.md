This document explains how cctag works internally (for setup steps, see the [README](../README.md)).

# How cctag works

## 1. What this tool does

**cctag bridges a Slack thread to a coding-agent terminal session running on
your own machine.**

The Herdr backend supports Claude Code and Codex CLI. Orca supports Claude Code
with the same cctag features as Herdr, plus Codex CLI and `omp` text turns,
output, and status, and `omp` `.cctag/outbox` uploads. Incoming attachments are passed as local paths;
Claude Code converts image paths into native image attachments. OMP questions
and approvals are reported to Slack but must be answered in the terminal.
Both backends keep the agent and local files on your machine; nothing is copied
to a sandbox.

How that compares to tools that start a fresh session instead — and where
those are the better choice — is [comparison.md](comparison.md). This document
only explains the mechanism.

This walkthrough uses Claude Code throughout, because the details that are
worth explaining — transcript layout, how a pending question is detected,
Plan Mode — are its own. Herdr supports Claude Code and Codex CLI through
per-pane drivers; Orca supports the same cctag feature set for Claude Code,
plus `omp` text turns, output, status, and `.cctag/outbox` uploads. Incoming
files are passed as paths, and only Claude Code turns image paths into native
image attachments. Codex approvals on Orca and OMP questions and
approvals must be answered in the terminal. See the agent support table in the
[README](../README.md) for what differs.

```
Slack thread (@cctag)
        ↕
   cctag (Hub / Spoke)
        ↕
   Herdr or Orca (local)
        ↕
   Claude Code (on your PC)
```

## 2. Overall shape: Hub and Spoke

So that multiple people can share a single `@cctag`, cctag splits into two
roles.

| | Role | Runs on | Can do |
|---|---|---|---|
| **Hub** | The one connection to Slack | A small always-on server (e.g. a small cloud VM) | Receives Slack messages and forwards them to the right person's Spoke. **Never touches Claude Code or the local terminal backends** |
| **Spoke** | The local terminal connection | **Your own PC** | Lists, reads, and sends input to supported agents. Claude Code and Codex CLI run on Herdr, Orca or herdr-core. `omp` runs on Orca |

The important part: **the Hub has no way to reach your terminal.** Even if
the Hub's server were compromised, it has no ability to control the Claude
Code running on your machine — only the Spoke running on your own PC can
actually do that. So anyone who wants to control their own PC's Claude Code
from Slack needs to have **their own Spoke running on their own PC**.

## 3. How this relates to herdr: why only "running agents" show up

cctag's Herdr backend talks to
[herdr](https://herdr.dev), whose agent registry narrows the available
panes. Orca is a separate backend with process-based discovery and write
identity checks, described below.

### herdr itself can write to any pane

herdr is fundamentally a tmux-like terminal multiplexer. Commands like
`pane read` (read the screen) and `pane send-keys` (send keystrokes) work
on **any pane herdr manages**, whether Claude Code is running in it or it's
just a plain shell. The in-house bridge that used raw tmux before herdr
(cc-slack-bridge v4) used exactly this raw power — it could send anything
to a hardcoded pane number, for better or worse.

### Herdr's agent list is one source for the picker

Herdr's `agent list` contributes supported, registered agents to cctag's
`@cctag connect` picker; it does not represent every terminal backend. What
appears there depends on Herdr's supported agent integrations, not on every
managed pane. Start Claude Code or Codex CLI with `herdr agent start` and
install its matching `herdr integration`; the integration supplies
agent-specific session reporting. Claude Code's `SessionStart` hook reports
its session ID. Codex CLI can appear in the list without one; trusting its
`herdr-agent-state.sh` `SessionStart` hook adds full session-ID reporting, and
cctag otherwise falls back to the paired terminal's working directory.

Plain shells and processes not registered as Herdr agents remain visible in
`herdr pane list` but do not appear in `herdr agent list`. Orca candidates are
discovered by Orca's own process-based backend, not by Herdr.

### What makes the Herdr path safe is choosing not to use that raw power

Herdr is just as capable as tmux underneath, but **cctag's Herdr path imposes
its own rule: only ever operate on a `pane_id` that came from `herdr agent
list`/`agent get`.** There's no Slack command that lets you target an
arbitrary pane.

(Before herdr 0.7.5 this was a `terminal_id`. 0.7.5 stopped accepting one as
an agent-command target, hence the move to `pane_id` — which also means a
pairing survives quitting the CLI and restarting it in the same pane.)

Put together:

- **Herdr's agent registry** limits candidates to supported, registered CLI
  agents (Claude Code and Codex CLI), not every managed pane
- **cctag's implementation choice** narrows down what it will actually
  *operate on* (only things discovered via the agent list)

Together, these rules let cctag operate only on supported agents in registered
panes; Herdr's raw pane commands remain capable of addressing arbitrary panes.

### Orca: process-based discovery and writes

When the Orca CLI is available (`CCTAG_ORCA_BIN`, default
`/opt/homebrew/bin/orca`), cctag combines Orca's terminal and worktree metadata
with the local agent process tree. It joins a process to an Orca terminal by an
exact `tabId:leafId` pane-key match. Only if no direct match exists may it use
the process's `ORCA_TERMINAL_HANDLE`, and only when that handle names an
explicitly orphaned terminal whose `tabId:leafId` pair is not another pane's
ordinary key.

Claude Code on Orca supports the same cctag features as Claude Code on Herdr.
Orca also supports Codex CLI and `omp` text turns, output, and status. A Codex
pane is listed once its TUI holds its own rollout open for writing: Codex runs
its own app server there (Orca's default) and has had its first message. Codex
approvals and `model` are answered in the terminal. When `omp` waits for input, cctag posts the
visible prompt when available and a notice to answer in the terminal; Slack
answers are not supported.

Before every Orca terminal write, cctag rechecks the foreground process
identity. For Codex and `omp`, it also verifies the identity of the transcript open
for writing. A pane whose agent or session cannot be verified is omitted rather
than guessed.

### herdr-core: the same terminals the Herdr app shows

[herdr-core](https://github.com/herdrdev/herdr-core) is a headless terminal
server; the Herdr app is one of its clients and `hc` is another. It is a
separate product from the herdr TUI and does not share agents with it. cctag
drives it with `hc` (`CCTAG_HC_BIN`, default `~/.local/bin/hc`), so a person
watching the Herdr app sees cctag's input arrive in the same terminal. Targets
carry an `hc:` prefix (`hc:t3j`), the way Orca's carry `orca:`.

- **Discovery.** cctag considers live local terminals that `hc ls` identifies
  as `claude-code` or `codex`. For Claude Code, it checks with `hc get` that the foreground executable is
  `claude` or `claude-code`, the foreground PID is a positive safe integer,
  and the status app is either absent or `claude-code`. The foreground PID identifies
  `~/.claude/sessions/<pid>.json`, which must contain a nonempty session ID and
  a working directory string, the foreground PID, and a positive safe integer
  `startedAt`; a Claude Code that writes either differently is not listed, so it cannot be connected. The executable
  name comes from `hc get` as the OS reports it: a Claude Code that runs as
  `node` (an npm install without the native binary) is not listed either. Remote terminals
  (`machine/t7`) belong to the Spoke on that machine. For Codex, cctag verifies
  the foreground process and uses the same `lsof` checks as Orca to find user
  rollouts that the process alone has open for writing. A fresh
  `codex --no-daemon` is eligible before its first rollout. If a rollout
  cannot be bound to a terminal on a shared app server, cctag explains how
  to start a per-terminal server.
- **Status.** The core takes status only from what the program reports (OSC
  7501), not from the screen. Claude Code reports `blocked` while a question
  or an approval is up, and `done` after a turn. Codex reports the same
  states for command approvals and Plan mode questions. Folder trust can report
  `blocked` with the message `trust this folder` and requires a terminal answer.
- **Claude Code dialogs.** Each PermissionRequest hook connects to the Spokes
  on the same machine. The paired Spoke translates tool permissions, questions
  and plan approvals into Slack posts. Each answer goes back on the socket that
  supplied that request. A closing hook, a transition out of `blocked`, or a
  newer `blocked` report invalidates the buttons, and a button press reads the
  terminal again before it answers. A blocked report with no hook for two seconds
  produces a terminal-answer notice. Only the model-switch command can send
  an affirmative digit to Claude's verified “Switch model?” menu.
- **Writes.** Before sending a message, confirming a model switch or changing
  mode, cctag checks the foreground PID, session ID and recorded start time
  against the Claude Code process observed at the start of the operation.

  For Codex, writes recheck the foreground PID and process start time. Messages
  require an idle or done report and a recognizable composer. A Slack button
  records the hc turn, blocked status timestamp, and verified rollout
  identities and offsets observed when the button is published. cctag compares those values
  around a complete screen capture and repeats the check on click before
  sending one digit. A changed or unverified observation calls for an answer
  at the terminal. The final check and the key write are separate hc calls.

  A message goes through `hc send`, which pastes the text and
  presses Enter, and refuses a `blocked` program. Codex answers and Claude model or mode changes use named keys through
  `hc keys`. For Claude Code, a Slack image arrives as a real attachment
  (`[Image #1]`), as on herdr, and the paste-then-Enter of `hc send` was not
  swallowed by the conversion, so the Enter retry described in 5.8 is not used
  on herdr-core.
- **Claude Code's composer.** Before a message, cctag reads the composer
  through a read-only observer channel that keeps the paint's attributes, the
  caret and trailing cells that `hc read` drops. Claude Code draws its
  next-prompt suggestion and the first-run `Try "…"` placeholder faint (SGR 2)
  and typed text plain, so cctag tells them apart without typing anything.
  An empty composer, or one showing only a suggestion, receives the message
  directly; whitespace hidden under the caret is accepted and may travel with
  the message. A typed draft is stashed with one Ctrl+S, and the message is
  sent only once the stash marker shows over a composer with no plain text.
  cctag never presses Ctrl+S a second time: on an empty composer that brings
  the stash back. Claude Code restores the draft after the send, and Slack
  says the restoration was not checked. Claude Code keeps one stash, so a
  press would replace one made earlier; the marker is therefore read wherever
  the renderer puts it — in the footer, or right-aligned above the rules after
  whatever hints share that row (`ctrl+y to paste deleted text`, the
  logged-out notice) — and in any styling. On Claude Code 2.1.332 it stayed on
  screen through typing and those hints, for the ten minutes measured in the
  classic renderer and the 75 seconds measured in the fullscreen one.

  cctag types no key and sends nothing when a stash is already shown (Ctrl+S
  would bring it back), when a typed draft meets a slash command or a message
  with images (a menu or the image conversion could interrupt the send before
  the draft returns), when the draft spans several rows or holds a pasted
  block or image (Ctrl+S has not been checked on those; Slack says the
  composer holds unsent text), or when the only character sits under a
  classic-mode caret, whose reverse video hides whether it is faint. Each
  refusal, including one for `@cctag model`, is written to the Spoke's log
  with the reason and, for an unreadable screen, which check failed. The
  screen reading was checked against hc 0.1.22 and Claude Code 2.1.332; an
  unreadable screen that keeps recurring after an update of either points at
  a changed format, and Slack says so.
- **Codex replies.** Pairing follows the terminal across `/new` and resume.
  Codex can keep both the old and new rollouts open through the next turn.
  cctag records the end of each open rollout before sending and binds the
  turn only when one candidate records the exact input sent and every eligible
  candidate was readable. A competing task start ends the turn before cctag
  offers any answer buttons. A newly observed
  rollout is read from the beginning only when it was created after submission.
  cctag checks the opened file's device and inode for both baselines and
  reads. Once a turn is bound, a later task start ends collection before
  the new task's output. When the input cannot be matched uniquely, check
  the terminal. The watcher also needs a unique rollout to relay a turn
  begun at the terminal.
- **Starting the core.** Any `hc` command starts a stopped core, and a core
  passes the environment of whoever started it to every terminal. cctag
  therefore connects to the core's socket first and runs nothing when no core
  listens, and it drops `HC_TERMINAL_ID` / `HC_SCOPE` so a Spoke running inside
  an hc terminal does not get its messages wrapped in `<hc from=…>`.

## 4. From `@cctag connect` to an actual conversation

1. **`@cctag connect`** (owner only) → posts a Slack button menu built from
   the enabled backends. Herdr provides Claude Code and Codex, Orca provides
   Claude Code, Codex and `omp`, and herdr-core provides Claude Code and Codex.

   "Owner only" is not simply a narrowed permission. **The Spoke runs on the
   owner's own machine, so `connect` is choosing which of your own panes to
   expose to this thread.** Nobody else can run it because nobody else's panes
   are there — it is less an access rule than the shape of the thing. Once
   paired, anyone in the thread can talk to it (see "What this actually looks
   like in use" in the [README](../README.md)) — so what is restricted is
   *deciding what to attach*, not *using it*.
2. Pick one → that thread (channel + thread_ts) and the backend-qualified
   target (a Herdr pane, `orca:<paneKey>`, or `hc:<address>`) are recorded as a
   pairing.

   Orca supports the same cctag features for Claude Code as Herdr, plus Codex
   CLI and `omp` text turns, output, and status. Codex approvals and OMP
   questions and approvals are reported to Slack but must be answered in the
   terminal. Before each Orca write, cctag rechecks the foreground process
   identity and, for Codex and `omp`, the open transcript identity.
3. For a Herdr-backed pairing, sending **`@cctag <message>`**:
   - Submits the text via herdr's `agent prompt`, which sends the text *and*
     the Enter in **one call**. Sending them separately raced Claude Code's
     paste handling: an Enter arriving before the injected text settled got
     absorbed as a newline, leaving the message unsent. `agent prompt`
     sequences both server-side, so there is no such race
   - Polls `agent get` every 1.5s for status (working/blocked/idle/done)
   - Meanwhile reads the Claude Code session's transcript
     (`~/.claude/projects/.../*.jsonl`) incrementally, collecting the
     assistant's reply text
   - **Whether the turn is over is decided from the transcript's own turn
     boundary** (`turn_duration` for Claude Code, the `task_complete` event
     for Codex). herdr's `idle`/`done` alone is not enough: a lingering
     background shell can make it report `working` indefinitely while the
     agent sits idle, and waiting on that never ends. See `src/settle.ts`
   - Once the turn finishes, posts the collected text back to Slack as one
     message

## 5. How multiple-choice prompts (AskUserQuestion, permission menus) work

This is where a real gotcha turned up during development.

Claude Code and Codex CLI do not write pending questions or permission prompts
to their transcripts until after they're answered. Claude Code's
`AskUserQuestion` question and answer land together as a single record, so
while the question is on screen the transcript shows nothing about it.

On herdr-core, Claude Code supplies tool permissions, AskUserQuestion and
ExitPlanMode as JSON. The Spoke builds the choices from the hook input, sends
the answers in its return value, and uses OSC 7501 to see when a blocked
interval ends. For setup and the choices each dialog offers, see
[the Spoke guide](spoke-setup.md#answering-claude-code-permission-prompts-through-a-hook).

For screen-based prompts, cctag reads the terminal through the selected backend: Herdr pairings use `herdr pane read`, while Orca pairings use
Orca's terminal reader. A line reading `N. Type something.` identifies a
Claude Code `AskUserQuestion` menu; its absence means a permission menu.
`omp` follows a separate path: cctag posts a terminal-only notice, and the
prompt must be answered at the terminal.

For Slack-answerable screen-based prompts:

- **Click a button** → sends the chosen option through the selected backend.
- **Reply in the thread with free text** → supported when the prompt has a
  free-text row, such as Claude Code's "Type something"; cctag moves the
  on-screen cursor there, types the text, and presses Enter.

## 5.5 Work started without going through Slack

Everything in section 4 ("From `@cctag connect` to an actual conversation")
happens inside a **turn** — cctag only reads the transcript or watches
status while that turn is running.

So what happens if you start a conversation directly at the terminal
(Claude Code app), never touching Slack at all? **Nothing gets posted.**
There's no turn, so there's nothing watching.

That's awkward for a common workflow — start a long task at the terminal,
pair cctag partway through — so `src/watcher.ts`'s **background watcher**
covers this separately. It polls every paired instance with no active turn
roughly every second on herdr-core and every seven seconds on Herdr and Orca.
When one transitions from working to idle/done, it
posts the newly-produced text to the paired thread, prefixed with 🖥️.

To avoid replaying old history, the very first time it sees a pairing
(right after pairing, right after an active turn just finished, or after a
session rotation) it just records the transcript's current end as a
baseline — it only ever reports what happens after that point.

What if that terminal-driven work instead hits an AskUserQuestion or a
permission prompt? Just waiting for `idle`/`done` isn't enough — if no one
answers it, the terminal stays `blocked` forever, and the watcher would
never notice anything (this exact gap surfaced during development and is
what the following fix closes).

So instead of waiting, the moment the watcher sees `blocked` it hands that
terminal off to `TurnEngine.adoptBlockedTerminal()` — putting it on the
**same poll loop** a Slack-initiated turn uses and sending no new input (the
prompt is already on screen). Supported Claude Code and Codex CLI prompts then
use their existing Slack-button and terminal-answer paths, whether discovered
by the watcher or started from Slack.

`omp` is different: its prompt goes through the terminal-only notice path.
Slack receives a notice that tells the user to answer at the terminal; it
cannot be answered by button or thread reply. Once handed off, `watcher.ts`
stops tracking the terminal (`this.watches`); when it finishes, `TurnEngine`
removes it from `turns`, and the next poll cycle re-baselines it as a fresh
pairing.

## 5.6 Switching model

For Claude Code, `@cctag model <name>` (e.g. `model opus`) forwards Claude's
own `/model <name>` command rather than starting a normal conversational turn;
the command's output doesn't reliably land in the session transcript. Claude
Code model switching is supported on Herdr, Orca and herdr-core. `omp` has no model
command; Codex CLI on Herdr uses its separate model and reasoning-level picker, covered
in [usage.md](usage.md).

The Claude driver sends the slash command through the backend's `submit`.
On each poll it checks for a confirmation menu before deciding from
`idle` or `done` that the command has settled. It reads the command output
from the pane and trims the footer before relaying the result to Slack.

On herdr-core, the driver reads the full visible screen without scrollback.
When it recognizes Claude's `Switch model?` confirmation, cctag compares
the dialog in that complete capture with the dialog in a second complete
capture. It verifies the same Claude process and session, and checks that the
state stays unchanged before and after the second read. The confirmation
can be answered in either `blocked` or `done`. cctag sends the affirmative
key at most once per command. Claude Code resolves the model argument, and
cctag authorizes the key from the verified dialog. If the screen or the
confirmation cannot be verified, answer in the terminal.

The model command holds the pane lease while it runs. The background watcher
(section 5.5) treats the leased pane as busy.

## 5.6.1 Switching mode (the four Shift+Tab modes)

`@cctag mode <name>` (`manual` / `accept-edits` / `plan` / `auto`) works
differently from switching model. These four modes have **no slash
command** — the only way to change them in Claude Code is cycling with
Shift+Tab. On Herdr, `pane send-keys shift+tab` is accepted but
**delivers nothing Claude Code reacts to**. Empirically, sending the raw
CSI Z sequence (`\x1b[Z`, backtab) via `pane send-text` works.

Orca sends the backtab through its guarded composer channel. herdr-core
rechecks Claude's identity before sending each `hc keys … shift+tab`.

`runModeCommand()` matches the mode with a closed loop: read the current
mode off the footer status line (`⏸ manual mode on` / `⏵⏵ accept edits on` /
`⏸ plan mode on` / `⏵⏵ auto mode on`), and while it differs from the target,
send one backtab and re-read — repeating until it matches. Because it checks
after each press rather than computing a press count up front, it's robust
to the ring order or footer wording changing across versions. Two
safeguards: (1) if the current mode can't be read, it refuses to cycle
(there'd be no way to know where it landed), and (2) it presses at most one
full ring, so an unavailable target leaves the mode back where it started
rather than somewhere unpredictable. `@cctag plan` is shorthand for `mode
plan`.

## 5.6.2 Plan Mode over Slack

Claude Code Plan Mode works on Herdr, Orca and herdr-core. When a plan-mode
turn finishes, Claude Code shows a "Here is Claude's plan / ready to execute?"
approval prompt. On herdr-core the Spoke posts `tool_input.plan` and returns
the original input with either approval, together with a session `setMode`
update: `auto`, or `default` for manual approval of edits. Without a mode,
leaving plan mode would restore the mode from before it, which is not what
manual approval means. A thread reply requests revision through the
denial message, which Claude receives as `Error: <feedback>`.

On Herdr and Orca, the plan approval menu is read from the screen.

- cctag **attaches the full plan as a `.md` file** when it can locate it. The plan is written to
  `~/.claude/plans/<slug>.md`, and its path shows in the footer — but a
  narrow pane wraps and truncates that path, so the parsed path is only a
  hint: if it doesn't resolve to an existing file, cctag falls back to the
  **most-recently-modified file** in the plans directory (which Claude Code
  writes right before the prompt). See `resolvePlanFile()`.
- cctag posts **approval buttons** (proceed / proceed with auto mode).
- You can **reply with changes in the thread**. The approval menu has a
  "Tell Claude what to change" free-text option; a plain thread reply is fed
  into it (move the cursor to that option's number, type the feedback,
  Enter), which regenerates the plan and stays in plan mode — so you can
  refine the plan from Slack before any code runs (`answerPlanFeedback()`).

Whether a prompt is a plan-approval prompt is decided by scanning only the
**active prompt region** — from the bottom-most cursor line down — for the
"Tell Claude what to change" marker. That way it (1) doesn't miss the option
when a narrow pane wraps an earlier option's label and cuts
`parsePermissionMenu`'s consecutive-number scan short, and (2) doesn't
misfire on the same line left in scrollback by an earlier, already-resolved
plan prompt (which sits above the current cursor). The "Tell Claude what to
change" option itself isn't rendered as a button — pressing its number only
moves the cursor without confirming, so changes are taken via free-text
reply instead.

## 5.7 Catching up on messages cctag wasn't mentioned in

cctag normally only ever sees the literal text of a message that mentions
it. A review posted by another Slack bot (like `@Claude`) or a teammate
elsewhere in the same thread is otherwise invisible to it unless someone
manually copies it into an `@cctag` message.

`@cctag log [instruction]` closes that gap. Rather than guessing intent
from wording, it looks up the thread's actual history via Slack's
`conversations.replies` API, mechanically finds **cctag's own last
message** in that thread, and takes everything posted after it. Each
message is formatted as `sender: text` (human display names resolved via
`users.info`, bot names via `bot_profile.name`/`username`), then fed into
the paired session as one turn — reusing `startTurn()` unchanged, so any
permission prompt or AskUserQuestion that comes up mid-turn is handled by
the same existing machinery. With no instruction, it defaults to "act on
whatever the log contains"; with one, that instruction is appended
instead. If nothing's been posted since cctag's last message, it says so
rather than starting a no-op turn.

`Notifier` gains an optional `getThreadHistorySinceLastBotPost?`, mirroring
`getPermalink?`'s design: `SlackNotifier` implements it directly for
standalone mode, while Hub–Spoke mode proxies it through a `get_thread_history`
RPC call the Hub executes (since the Hub is the side holding the real Slack
client there). The actual formatting logic
(`formatThreadHistorySinceLastBotPost`) lives once in `slack/notifier.ts`
and is shared by both paths.

## 5.8 How file attachments work (Slack ⇄ agent)

### Inbound: why handing over a path is enough

An image pasted into Slack arrives in the message's `files[]`, never in its
`text`. cctag downloads it to `~/.cctag/inbox/<file_id>-<name>` and appends
the paths to the prompt, one per line (`buildPromptWithAttachments()`).

Claude Code converts an image path in a prompt into a real image attachment.
This behavior is specific to Claude Code:

- the path text is removed and replaced by an `[Image #N]` placeholder (which
  moves to the front of the text)
- the bytes land in the transcript as a separate base64 `image` block
- one extra record is appended noting `[Image: source: <path>]`
- the `Read` tool is never called — no extra tool round trip
- a path outside the cwd triggers no permission prompt, precisely because
  `Read` isn't involved
- paths containing spaces and non-ASCII (`スクリーンショット 2026-07-27
  14.02.33.png`) work unquoted

Base64-in-the-prompt was rejected on token grounds. Measured on a 2.8MB PNG:
~3.6k tokens this way (Claude Code re-encodes it to JPEG and downscales first)
versus ~170k as text — ~50x — and the text version isn't an image to the model
at all.

Other agents receive paths, not a cctag-created image block; their own file
tools determine how those files are read.

### The inbound catch: an image path swallows the Enter

`herdr agent prompt` sequences the text injection and the Enter server-side, but
**a prompt carrying an image path doesn't submit — it sits in the input box.**
The path→attachment conversion is asynchronous and the Enter is absorbed while
it runs. A prompt with only non-image paths submits immediately, so this is
specific to images (measured: 500ms–1000ms to convert a 2.8MB PNG).

The existing "resend Enter if nothing was submitted" safety net (`0d4c830` /
`624389c`) waited once and retried once, so it's now a bounded loop of
`SUBMIT_RETRIES_WITH_IMAGES` attempts. An Enter into an empty box is a harmless
no-op, which is why erring toward over-retrying is the safe direction.

### Outbound: two routes

`Notifier.uploadFile?` (bytes as base64) sits alongside the `uploadTextFile?`
used for plan attachments, with the same shape: standalone goes straight through
`SlackNotifier`, Hub–Spoke goes through an `upload_file` RPC the Hub executes.
What gets sent is decided by two routes:

- **`<cwd>/.cctag/outbox/`** — the directory is snapshotted at turn start
  (name → `mtime:size`) and anything new or changed at turn end is uploaded.
  Per-cwd rather than global because several threads can be paired to different
  panes at once, and a shared outbox would post one pane's files into another
  pane's thread. Uploaded files are left in place — consuming a directory the
  user also writes to is hard to undo — and the mtime/size comparison keeps an
  untouched file from being re-sent.

  Per-cwd still leaves an ambiguity when **two panes share one cwd**. So
  whenever the outbox has additions, cctag asks its live terminal list for every
  pane's cwd and checks whether another pairing points at the same one. If one
  does — or if the listing can't be fetched — it skips the outbox, says why in
  the thread, and leaves the files alone. Transcript detection is unaffected:
  those paths come from this turn's own transcript.
- **Transcript detection** — Claude Code's `SendUserFile` `input.files`. The
  agent states outright that it wants a file delivered, so nothing is filtered
  by type, and its `caption` becomes the upload comment. Paths come from
  `input.files`, resolved against the pane's cwd (`tool_result` carries
  absolute paths but in an undocumented human-readable format, so it is used
  only for its success bit).

  This replaced detecting `Write` `file_path`s narrowed to images/SVG/PDF, which
  inferred "send this" from "a file changed": it posted artifacts nobody asked
  for, needed an extension allowlist that dropped legitimate `.csv` and `.md`
  files, and still missed the common case, since files produced by Bash (a
  matplotlib PNG) leave no recoverable path in the transcript. Codex CLI and
  `omp` have no equivalent tool, so `.cctag/outbox` is their only automatic
  outbound file route.

  Crucially, **the `tool_use` alone must not be trusted.** A request and its
  result are separate records that routinely arrive in different poll batches,
  and a denied call changes nothing — acting on the request alone would have
  cctag read and upload a file the human just refused to release (measured: a
  denial records `is_error: true` on the `tool_result`). `WrittenFileTracker`
  therefore correlates request and result by `tool_use_id` and only surfaces
  **confirmed** calls.

### Hub–Spoke file flow and authorization

A Spoke holds no bot token, so the Hub always performs the download. The Hub
forwards the file metadata it saw on the event *and* records **which file id it
offered to which owner** (`fileOwner`, capped at 500), and the `fetch_file` RPC
serves only ids in that record for that owner. Without it, a Spoke could name
any file id and pull down anything the bot can see. The download URL itself is
never handed to the Spoke; the Hub re-resolves it from Slack.

A transfer moves megabytes of base64 in one JSON message and includes a Slack
API round trip, which the RPC's 20s default (sized for `chat.postMessage`)
doesn't cover — file calls use 120s instead. The caps
(`CCTAG_MAX_FILE_MB` / `CCTAG_MAX_FILE_COUNT`) are enforced on both the Spoke
and the Hub.

Because **Hub and Spoke ship independently**, a Hub that predates `upload_file`
answers `no handler for ...`. That's reported to the thread once as "the Hub
needs updating" rather than as a transfer failure (`isUnsupportedByRemote()`).

## 6. Connecting one PC to more than one Slack workspace

A Hub is tied to exactly one workspace (by its Slack app token). To reach a
second workspace, you run a second Hub (it can live on the same server)
and a second Spoke on your own PC.

In that case, **both Spokes use the same local terminal backends** (Herdr
daemon and/or Orca runtime), so a terminal paired in one workspace can also
show up in the other workspace's `connect` picker. Avoid pairing the same
terminal from both at once — the keystrokes would collide.

## 7. Security notes

- Anyone who can post in a paired thread can send text into a
  full-permission local agent. Only pair threads in channels with people
  you trust
- Supported Claude Code and Codex CLI permission prompts can be answered with
  Slack buttons or at the terminal. OMP prompts are reported in Slack as
  terminal-only notices and cannot be answered there.
- A Hub token (`token issue <name> <ownerUserId>`) is bound to the Slack
  user ID it was issued for and can't register as anyone else — but it can
  still act on that owner's own paired threads, so only hand tokens to
  people you trust

## See also

- Source: https://github.com/TMLlaboratory/cctag
- herdr: https://herdr.dev
