# Changelog

All notable changes to cctag are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0/).

**cctag is pre-1.0, and `0.x` is a deliberate claim rather than a placeholder:**
the interface still moves. A minor bump may change behavior that a `1.x` project
would have to keep. Pin an exact version if that matters to you.

## [Unreleased]

## [0.8.1] - 2026-12-13

Spoke only: the Hub and the Hub–Spoke messages are unchanged.

### Fixed

- Pressing the same Slack button twice on a hook dialog now returns an
  "already handled" reply on the second press instead of appearing to accept it.

### Changed

- Claude Code hook dialogs in Slack show a reply number only when another
  dialog on the same terminal also accepts a thread reply. If a reply is
  ambiguous, cctag lists the candidate numbers with their question headers or
  plan approval labels.
- The `@cctag connect` picker ends each option with its project directory, so
  typing part of a project name (`iri` for `irireshi`) finds its terminals.
  Slack's type-ahead searches option text, not the group labels.

## [0.8.0] - 2026-12-11

Spoke only: the Hub and the Hub–Spoke messages are unchanged. After updating,
run `cctag-spoke install` once (or write the hook into a declaratively managed
`settings.json`) so herdr-core's Claude Code dialogs reach Slack.

### Added

- `cctag-spoke install` adds a `PermissionRequest` hook to Claude Code's user
  settings, and `cctag-spoke uninstall` removes it. With the hook, tool
  permissions (subagents' included), `AskUserQuestion` and plan approval of a
  Claude Code on herdr-core reach Slack as JSON from Claude Code, and the Slack
  answer goes back as the hook's decision. See
  [Answering Claude Code permission prompts through a hook](docs/spoke-setup.md#answering-claude-code-permission-prompts-through-a-hook).
  The hook runs the executable through the `PATH` entry that links to it
  (`/opt/homebrew/bin/node`), not the versioned file behind it
  (`Cellar/node/<version>/bin/node`), which the next `brew upgrade` deletes.

### Changed

- On herdr-core, cctag no longer reads Claude Code's tool permissions,
  questions and plan approvals from the screen, nor answers them with typed
  keys. Without the hook, Slack asks you to answer them at the terminal. When
  a dialog closes without a Slack answer, its post loses its buttons and says
  it was answered at the terminal or expired.

### Fixed

- A message sent from Slack to a fullscreen Claude Code in a herdr-core
  terminal is no longer refused as an unread screen when the conversation shows
  a file link. Claude Code 2.1.337 draws file links with a colon-form underline
  (`ESC[4:4m`), and cctag took that styling for a control sequence and gave up
  on the whole screen.
- A message sent from Slack to a fullscreen Claude Code in a herdr-core
  terminal is no longer refused as an unread screen while the main agent waits
  for a background subagent. Claude Code then lists the agents (`⏺ main`, `◯ …`)
  under the footer, set apart by a blank row, and cctag rejected any footer row
  that was not indented text.

## [0.7.2] - 2026-12-07

Dependency update for both the Hub and the Spoke; no cctag code changed.
Redeploy the Hub to pick up the `ws` fix.

### Security

- `ws` is updated to 8.23.1, which fixes memory exhaustion from unbounded
  automatic pong responses
  ([GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)).
  The Hub accepts WebSocket connections from the internet, so this matters most
  there. `follow-redirects`, pulled in by the Slack SDK through axios, is
  updated to 1.16.3
  ([GHSA-mrwp-f3q8-3g9p](https://github.com/advisories/GHSA-mrwp-f3q8-3g9p)).
  Both `package-lock.json` and `bun.lock` carry the new versions.

## [0.7.1] - 2026-12-07

Spoke only: the Hub and the Hub–Spoke messages are unchanged.

### Fixed

- cctag can now send a Slack message to Claude Code on herdr-core when it
  still reports `working` with a running background task. This requires an
  input-ready composer and a latest transcript boundary of `turn_duration`,
  a user interruption, or `<local-command-stdout>`. If a background task's
  completion notification starts a new turn after these checks and before
  `hc send` writes, the message can still be sent during that turn. The
  fullscreen composer is also read when each background task adds its own
  status report to the end of the screen.
- A permission prompt from Claude Code in fullscreen mode (`"tui": "fullscreen"`)
  on herdr-core now reaches Slack with its buttons. cctag read the prompt with
  the history above the screen, which a fullscreen program does not leave, so
  hc reported the read incomplete and Slack showed only a warning to answer at
  the terminal. When the history read is incomplete, cctag now reads the screen
  alone.

## [0.7.0] - 2026-11-30

Spoke only: the Hub and the Hub–Spoke messages are unchanged, so a 0.6.x Hub
serves a 0.7.0 Spoke. herdr and Orca pairings keep their format.

### Added

- A herdr-core backend. cctag drives Claude Code in
  [herdr-core](https://github.com/herdrdev/herdr-core) terminals — the core
  behind the Herdr app, separate from the herdr TUI — through `hc`
  (`CCTAG_HC_BIN`, default `~/.local/bin/hc`). Its rows appear under
  `herdr-core · <directory>` in `@cctag connect`, and its targets carry an
  `hc:` prefix, so herdr and Orca pairings are unchanged. cctag never starts the
  core. A free-text answer to a multi-select question is answered in the
  terminal there, because `hc` cannot type text without pressing Enter.
- Codex CLI on herdr-core appears in the connect picker, accepts Slack turns,
  and posts replies from its verified rollout. Use `codex --no-daemon` for
  a per-terminal writer. The pairing follows the terminal across `/new`
  and resume. Verified command approvals and Plan mode questions have Slack
  buttons, with a terminal fallback for other screens.
- Claude Code on herdr-core accepts a Slack message while the composer holds
  a typed draft: cctag stashes the draft with one Ctrl+S, sends, and Claude
  Code restores it. cctag tells a faint suggestion from typed text by the
  attributes Claude Code paints, so it types nothing to find out and sends
  over an empty composer or a suggestion directly. It refuses without a key
  when a stash is already shown, when a draft meets a slash command or
  images, when the draft spans several rows or holds a pasted block (Slack
  says the composer holds unsent text), or when the only character sits under
  a classic-mode caret.
- A refused submission, including one for `@cctag model`, is written to the
  Spoke's log with a timestamp, its reason and the composer state; for
  herdr-core, an unreadable screen also names the check that failed.

### Fixed

- Before writing to a herdr-core terminal, cctag rechecks that the paired
  Claude Code process and session still own the foreground. Prompt answers
  require a complete visible screen. If the approval cannot be read, cctag
  directs the user to the terminal. A verified Claude model-switch confirmation
  can also be answered while Claude reports `done`.

- A permission prompt in auto mode is again read as one prompt while its
  countdown runs. By 2.1.325, Claude Code had reworded the countdown to "will
  automatically block this request in 1:56, to avoid holding up an unattended
  session", which the 2.1.281 wording no longer matched, so each poll saw a new
  prompt: the Slack post was marked answered at the terminal and posted again,
  and a button press stopped on its screen check. The countdown is now
  recognized by its shape (a ⚠ row with an m:ss timer), not its words. The
  parser is shared, so this applies to herdr and Orca as well.

### Changed

- The command in a Slack permission request is posted as plain text, split
  into as many sections as it needs, instead of a code block cut at 2,900
  characters. This applies to every backend.

## [0.6.3] - 2026-10-31

### Security

- body-parser and qs, which `@slack/bolt` pulls in through express, are
  updated to 2.4.0 and 6.17.1 past two denial-of-service advisories
  (GHSA-27r3-jxmh-p828, GHSA-6pq8-jhm2-2vcw). cctag connects to Slack over
  Socket Mode and never serves express's HTTP endpoint, so neither path was
  reachable. Both `package-lock.json` and the `bun.lock` the release binaries
  are built from are updated. cctag's own code is unchanged.

## [0.6.2] - 2026-10-31

### Changed

- CONTRIBUTING.md no longer pins the test count, lists `npm ci` as CI runs it,
  and covers the Orca backend alongside herdr where it describes what the
  tests fake and where screens are read from.

### Fixed

- `log` on a long thread now hands the agent the messages since cctag's last
  post. It read the thread from its start, stopped after ten pages (2,000
  messages) or at the first page that failed, and treated what it had as the
  whole thread: on a two-month lab thread, the agent got a message from the day
  before as the newest history, and the two messages actually since cctag's
  last post never reached it. It now reads back from the `log` message — the
  last day, then the last week, then the whole thread, stopping at the first
  window that holds a cctag post — and a page that fails to load fails the
  command with an error instead of passing on a partial history. Takes effect
  once the Hub runs it.
- A message to an agent that never received it is no longer reported as done.
  A `claude --resume` stalled on a sign-in dialog before drawing anything, the
  terminal reported the pane idle, and the thread was told "完了（テキスト応答なし）"
  eleven seconds in although the session's transcript held no trace of the
  message. When a pane goes idle while the transcript has not grown since the
  prompt was sent, cctag now waits up to 30 seconds for the first record and,
  if none comes, says the message may not have arrived and to check the
  terminal.
- A message to a long-lived Orca terminal is no longer refused with "the screen
  could not be read completely" while the whole screen was read. Orca's
  `limited` flag on a screen read also reports that the terminal's stream
  buffer outgrew the read window, so cctag no longer reads it and instead checks
  the returned screen against Orca's own cuts (120 rows, 32,768 characters)
  (#63).

## [0.6.1] - 2026-10-22

### Security

- follow-redirects, which `@slack/bolt` pulls in through axios, is updated to
  1.16.1 past two advisories where credential headers could survive a
  cross-origin redirect (GHSA-q3jh-wrc6-jgq8, GHSA-8r9p-f939-6h3c). Both
  `package-lock.json` and the `bun.lock` the release binaries are built from
  are updated. cctag's own code is unchanged.

## [0.6.0] - 2026-10-16

### Added

- Codex CLI on Orca is listed in `connect` when it runs its own app server
  (Orca's default, "Run each Codex terminal on its own server"). cctag ties the
  pane to the one rollout the Codex process holds open for writing, skipping
  its guardian reviewer's, rechecks that binding before every write, and reads
  its output and status from that rollout. A Codex on the shared background
  server writes no rollout of its own and is not listed, nor is one that has
  not had its first message yet (it creates its rollout then); `list` says what
  to do. If the person switches to another Codex thread mid-turn, the Slack
  turn ends with a notice rather than replaying that thread into Slack. Approval prompts are
  posted as "answer in the terminal" without buttons, and `model` is refused
  before `/model` is typed: Codex 0.162 confirms an approval on its digit alone,
  and Orca has no way to back out of the model menu.

### Changed

- Someone who has never been issued a token is now told so when they mention
  cctag, with a link to the Spoke setup steps. They used to get the notice for
  a stopped Spoke ("spokeデーモンが起動しているか確認してください"), which pointed a
  new user at a daemon they had never set up. Takes effect once the Hub runs it.

### Fixed

- A Claude Code permission prompt that carries the auto-deny countdown (the
  dangerous `rm` prompt in auto mode, since Claude Code 2.1.281) is now one
  prompt in Slack. The countdown redrew every second, so cctag took each redraw
  for a new prompt: it marked the last post answered at the terminal, posted the
  same prompt again every few seconds, and a button press stopped on a changed
  screen. This happened on herdr and Orca alike.
- The same holds when the pane is too narrow for the countdown and it wraps:
  the rows that finish its sentence are dropped with it. Before, the second row
  stayed in the prompt and came and went with terminal focus, so the prompt was
  re-posted each time focus moved.
- A Slack turn on Codex CLI on Orca no longer ends with "インスタンスが終了しました"
  when a poll lands while Codex's guardian reviewer has opened its rollout but
  not yet written the first line. That poll now counts as a failed query and is
  retried, instead of reading as a gone agent.

## [0.5.0] - 2026-10-12

### Added

- One Spoke can now use herdr and Orca at once: Claude Code works on either
  backend, Codex CLI on herdr, and `omp` on Orca. Orca's shared Codex app server
  can attribute status to the wrong pane, so its Codex panes are not listed.
  OMP questions and approvals show “answer in the terminal” with no Slack
  answer buttons; Slack answers to those prompts and `mode`/`plan`/`model`
  commands are unavailable.
  Orca writes revalidate the foreground process identity; `omp` writes also
  revalidate the transcript. Herdr target IDs and existing pairings keep their
  format. The Hub is unchanged.

### Changed

- The README and guides distinguish supported Herdr/Orca agent combinations,
  terminal-only OMP prompt handling, and Claude Code/Codex answers from Slack
  or the terminal.

### Fixed

- A turn on herdr is no longer closed by a moment of `idle` mid-turn. herdr's
  `idle`/`done` was believed at once even while the transcript said the turn
  was still running, so an adopted terminal turn was posted as
  "完了（テキスト応答なし）" nine seconds in, its transcript ending on a tool
  call. Against a running turn, that status now has to last 15 seconds; a turn
  that writes its end still settles at once (#47).
- A Claude Code question in a named session reaches Slack again on herdr.
  The dialog's bottom rule carries the session name, and herdr's rule for a
  blocked form looks only below the last rule, so herdr reported the pane
  `idle` with the question on screen and no buttons were posted. When herdr
  says `idle`/`done` while the transcript says the turn is still running,
  cctag now reads the screen itself and treats a prompt it finds there as
  blocked (#46).
- Both of those now also hold for a turn that was already running when the
  Spoke started. On herdr, the watcher's baseline did not record that the
  turn was running, so after a restart mid-turn one moment of `idle` posted
  the terminal's response half-finished, and a question in a named session
  was missed.
- On Orca, a free-text answer to a Claude Code question is submitted again.
  Typing replaced the "Type something." row the dialog was recognized by, so
  the check before Enter took the screen for a different prompt and stopped,
  leaving the text typed but unsent. An answer with a line break also failed
  the check, which read only its first line.
- An answer from Slack starts from where the dialog's cursor is. Buttons and
  free text assumed option 1, so after someone moved the cursor at the terminal
  a digit was typed into the free-text row and free text landed on "Chat about
  this". With text already in the free-text row, or a digit to send while the
  cursor is on it, cctag now says so and sends nothing.
- A question that wraps onto two rows is posted whole, not only its last row.
- A Claude Code question is read again while a mod draws a side pane beside
  the TUI (seen with qa-guide). The pane's text shared every row with the
  dialog, so on Orca the question was reported as unreadable, and on herdr it
  was offered as a y/n permission menu whose buttons would have typed into it.
  When a prompt still cannot be read, Slack now shows the bottom of the screen,
  where the prompt is, instead of the top.
- A thread reply that mentions @cctag now answers a Claude Code question or
  plan waiting for a typed answer. It used to be refused as busy, because the
  turn is still running while the prompt waits, so the "reply in this thread"
  the prompt offers only worked without the mention.
- On Orca, a Slack message is no longer refused because Claude Code shows a
  next-prompt suggestion in the composer: Orca reports the suggestion like typed
  text, so cctag now tells the two apart with one reversible character. A
  suggestion is replaced by the message; a typed draft is stashed with Ctrl+S,
  the message is sent, and Claude Code restores the draft (an earlier stash is
  overwritten). A new session's empty `Try "…"` composer is now accepted as
  empty, so sending to it is no longer refused. When cctag cannot confirm the
  composer's state it sends nothing and says what may be left there. Verified
  with Claude Code 2.1.287.

### Security

- Dependencies pulled in by `@slack/bolt` are updated past published
  advisories: axios 1.20.0, proxy-addr 2.0.8 and qs 6.16.0, in both
  `package-lock.json` and the `bun.lock` the release binaries are built from.
  cctag's own code is unchanged.

## [0.4.0] - 2026-10-11

### Fixed

- The Hub now notices a Spoke that went silent. The Spoke already pinged the
  Hub and reconnected when its pongs stopped, but nothing watched the other
  direction: a Spoke that vanished without closing its connection (sleep, a
  network change) stayed registered, and every Slack message for its owner was
  dispatched into it and lost without a word until the OS gave up on the TCP
  connection. The Hub pings each Spoke every 30 seconds and drops one that has
  not answered for 90. A dispatch that fails now gets a reply in the thread:
  that the Spoke could not be reached when its connection closed, or that it
  has not answered when the call timed out — which can also be a mention whose
  attachment is still downloading, so that reply does not say the message was
  lost. An exception on the Spoke gets no reply, since the Spoke got the message
  and is alive. Ordinary messages, which arrive as a stream, get at most one
  reply a minute per thread. Takes effect when the Hub is
  redeployed; Spokes need no change, and the released Bun-compiled Spoke was
  measured answering the Hub's pings.
- Long replies no longer lose their tables. Prose was cut into pieces of up
  to 3,900 characters, but a Block Kit section holds 3,000, so a reply with a
  3,000–3,900-character run of prose was rejected as `invalid_blocks` and
  re-posted as plain text, its tables turned into monospace grids. Long
  bilingual replies hit this most. Prose bound for blocks is now cut at the
  section limit.
- The Hub no longer keeps the location of every message it has ever posted.
  `messageLocations`, which lets a Spoke edit a message it posted earlier, got
  an entry per post and lost none, so it grew for the life of the process. It
  is now capped at the 5,000 most recent, as `fileOwner` already was at 500;
  edits happen within a turn or when a prompt is answered, and an edit to an
  evicted message is skipped as an unknown one already was. Takes effect when
  the Hub is redeployed.
- Interrupting Claude Code now ends the turn. The transcript records an
  interrupt as a user message beginning `[Request interrupted by user`, which
  was read as a new turn starting: the transcript never said the interrupted
  turn had ended. It is now an `aborted` boundary, as Codex's `turn_aborted`
  already was.
- A Claude Code local command (such as `/compact`, `/model`, `/effort` or
  `/copy`) now ends its turn when it prints its output. These commands write no
  assistant reply, so the transcript read as a turn that started and never
  ended. herdr's own idle status hid this; a backend that takes the turn's end
  from the transcript waited until the turn timed out.
- Bold in an agent's reply now renders as bold in Slack. The italic rule ran
  after the bold one and rewrote its `*x*` as `_x_`, so every `**x**` since the
  first release came out italic — and next to Japanese text, where Slack needs a
  boundary outside the markers, as literal underscores. A zero-width space now
  goes outside a bold or italic marker wherever there is no whitespace or line
  edge, which is what makes `これは*太字*です` and `「*太字*」` render (checked
  in a live thread). Inline code is also left alone now: `` `**x**` `` used to
  come out as `*x*`, and a lone `` `*` `` could pair with a later one and break
  the span.
- A question or permission button now answers only the prompt it was posted for,
  and only from the thread the pane is paired to. Prompt IDs restarted at 1 on
  every turn, so a button left over from an earlier turn could match a newer
  prompt with the same number and send its keystroke there. IDs are now random
  and never reused within a Spoke process, and the pressing thread's pairing
  must be the one the turn belongs to. The button value keeps its shape, so the
  Hub is unchanged.
- The Hub's file cap now bounds what it will read, not just what it will accept.
  `CCTAG_MAX_FILE_MB` was compared only after a frame had been received and
  parsed, so an oversized upload was rejected having already cost the memory —
  and `ws` defaults its own frame ceiling to 100 MiB. Measured on the Hub this
  was written for: 954 MB of RAM, no swap, two Hub processes, and no systemd
  memory limit, where one 100 MB frame becomes the frame, the parsed base64
  string and the decoded buffer at once. `maxPayload` is now derived from the
  file cap, and `ws` compares it against the length declared in the frame header
  before reading the payload. A well-behaved Spoke never reaches it — it clamps
  to the cap reported at registration — so this is the floor under one that is
  old, or not ours. The inbound direction was already right: `downloadSlackFile`
  applies the cap while streaming.
- `assets/cctag-hub.service` sets `MemoryMax`, so a spike kills the Hub at fault
  rather than leaving the choice of victim to the OOM killer — on a box where the
  other victim could be the other workspace's Hub, or sshd.
- A thread whose agent is not known gets its own help text. The Claude variant
  had been doing double duty as the fallback, which is why the same defect was
  reported twice: first the `connect` line told an unpaired reader to connect "a
  Claude Code instance", and after that line was made agent-agnostic, `model`
  still described switching *Claude Code's* model and `mode` / `plan` were listed
  without saying they are Claude-only. One text cannot serve both cases — every
  agent-specific line is either wrong for the unpaired reader or missing for the
  paired one. The lines the three variants share are now written once.
- The ownership note is separated from the bullet above it by a blank line. It is
  the only line without a `•`, under a bullet long enough to wrap, so it read as
  another wrapped fragment of that bullet — and a note that exists to correct a
  misreading has to be legible on its own.
- The help no longer names one agent as the thing to connect. An unpaired thread
  has no driver, so `helpTextFor` falls back to the Claude variant — and that
  variant said to connect "a Claude Code instance", in exactly the state where
  nobody has picked an agent yet. `connect` offers every running pane, Codex
  included, and the help now says so.
- The help says what "owner only" means. "（オーナーのみ）" is accurate as access
  control and was read as *the channel's* owner. The authority is not a narrowed
  Slack permission: the Spoke runs on that person's own machine, so `connect` is
  them choosing among their own panes. `docs/how-it-works.md` already said this;
  the strings a reader actually sees did not. The refusal replies and the
  "not connected" reply carried the same word and are reworded too — the latter
  was written out at five call sites, which is why a wording fix had missed it,
  and is now one constant.

## [0.3.0] - 2026-08-31

### Fixed

- Terminal-side work no longer re-sends every file it has already sent. The
  watcher keeps one write tracker per watched pane and uploads on every settle
  it notices, and nothing cleared the confirmed set — so each settle handed over
  everything confirmed since the watch began. Measured in a thread where it
  happened: the oldest file posted 13 times, the next 6, the next 4, oldest most
  often. The text collected for a settle was emptied and the outbox baseline
  advanced right beside it; only the writes were not.
- A multi-select `AskUserQuestion` can now be answered from Slack. It never
  could: the message carried a numbered list and an invitation to reply in free
  text, and no interactive element at all. Reported from a four-question dialog
  where question 1 was answered by button and question 2 — the multi-select one
  — was not, so the whole dialog was finished at the keyboard instead. Slack has
  had a `checkboxes` element the whole time; the gap was cctag's. The submitting
  keystrokes were measured against a live dialog rather than inferred: a digit
  *toggles* a box and does not submit, the `Submit` row sits one past the
  free-text row, and the Enter there opens a review screen that needs its own
  confirmation. Answering a multi-select from Slack requires the Hub to be
  updated too; an older one is told to, rather than silently sending nothing.
- Replying to a multi-select question with free text no longer un-does itself.
  Typing into the dialog's free-text row ticks it automatically, and the Enter
  the single-select path sends means "select" there — so it unticked the answer
  and submitted nothing, leaving the dialog on screen. Reported as "replying
  1,3 didn't work".
- A reply of nothing but option numbers ("1,3") now ticks those boxes. Claude
  Code never read it that way: the free-text row records what was typed
  verbatim, so the agent received the string and had to guess. Only for
  multi-select, and only when every token is a valid option number.
- A prompt answered at the terminal keeps its question in the thread. The
  message was replaced by the bare note "answered at the terminal", so a thread
  showed that *something* had been asked and answered with no way to see what.

### Changed

- The README is split by who is reading it (667 lines to 236): joining a Hub,
  hosting one, and using a paired thread are now `docs/spoke-setup.md`,
  `docs/running-a-hub.md` and `docs/usage.md`. Detailed setup instructions are
  English only; the README stays bilingual.
- The mechanism walkthrough (`docs/how-it-works.md`) describes what cctag
  actually does now — pairings are addressed by `pane_id`, text is submitted in
  one call with `agent prompt`, and a turn ending is decided from the
  transcript. It also no longer calls `connect` a Claude-Code-only, permission-
  gated operation: it reaches Codex too, and being owner-only follows from the
  Spoke running on the owner's own machine rather than from an access rule.

### Added

- `docs/comparison.md` — where cctag sits relative to Claude Tag, Slack Code and
  Buzz, including where those are the better choice. Leads with the part that
  makes the rest credible: the artifact is not novel.
- `CONTRIBUTING.md` — how to run the checks, what a review looks for, the parts
  that can only be verified against a live pane, and the release process.
- Tests for the documentation invariants that nothing else noticed: the two
  READMEs keep the same heading structure, every internal link resolves, and the
  version the READMEs claim matches `package.json`.
- `src/slack/blocks.test.ts`, which did not exist: the block builders had no
  tests, which is how a branch that produced no buttons went unnoticed.

## [0.2.0] - 2026-08-25

The first tagged release. Everything below was developed between 2026-07-09 and
2026-08-25 without version tags — recoverable only as commit hashes, which is
what this file and the tags alongside it exist to fix. The README described this
period as "v0.1"; that label was never released and 0.2.0 is where versioning
actually starts.

### Requirements

- **herdr 0.7.5 or newer is required.** 0.7.5 stopped accepting `terminal_id`
  as an agent target, so cctag addresses panes by `pane_id` throughout. Pairings
  written before that change cannot be resolved; they are dropped on load with
  an explanation in the thread, and `@cctag connect` re-creates them.
- Verified against herdr 0.8.2. Its agent-state detection ships in a remotely
  updated manifest, so rendering and status behavior can change without a herdr
  release — see the settlement note under *Changed*.

### Added

- **Hub–Spoke mode**, so more than one person can share a single Slack app.
  Slack's Socket Mode delivers each event to exactly one connection, so separate
  full daemons would steal each other's events. The Hub holds the one connection
  and routes; each Spoke drives its owner's own machine and is the only side
  that touches a coding-agent session. Includes per-instance token namespacing,
  owner-bound token issuance, and support for several Spokes (one per Slack
  workspace) on one machine via `CCTAG_ENV_FILE`.
- **Codex CLI support**, through a per-pane `AgentDriver` abstraction selected
  from herdr's live-reported agent kind. One `@cctag` bot can be paired to either
  Claude Code or Codex sessions; unsupported features reply saying so rather than
  failing quietly.
- **Files and images in both directions.** Slack attachments are delivered to the
  agent (real image attachments for Claude Code, an `exec` read for Codex), and
  the agent sends files back via `SendUserFile` or the `.cctag/outbox` directory.
- **Prompts as Slack buttons.** Tool-permission and command-approval menus, and
  Claude Code's `AskUserQuestion` dialogs, are posted with buttons; free-text
  answers are supported where the dialog offers them. Answering at the keyboard
  instead updates the Slack message to say so.
- **Plan Mode over Slack** — the plan is attached as a `.md` file, approval is a
  button, and a plain thread reply is routed to "Tell Claude what to change", so
  a plan can be refined from Slack before any code runs.
- **`@cctag model` and `@cctag mode`** for switching model and the Shift+Tab mode
  ring (`manual` / `accept-edits` / `plan` / `auto`).
- **Background watcher**, so work started at the terminal — before pairing, or
  between Slack turns — still reaches the thread. A prompt hit outside Slack is
  handed to the same turn engine, so it gets buttons like any other.
- **`@cctag log`**, which feeds thread messages that were never addressed to
  cctag into the paired agent.
- **Attribution for multi-person threads**: messages and button presses from
  someone other than the owner carry the sender's display name, and mentions are
  resolved to names rather than dropped.
- **Markdown tables** are rendered as Block Kit tables, with a plain-text
  fallback when Slack rejects a block post.

### Changed

- **Turn completion is decided from the agent's own transcript, not from herdr's
  `agent_status`.** A lingering background shell makes herdr report `working`
  indefinitely — a detection rule outranking every idle signal — so both the
  poll loop and the watcher waited forever: turns burned their full timeout and
  reported one, and terminal-side output was collected but never posted. Claude
  Code's `turn_duration` record and Codex's `task_complete` event are the
  boundaries now, and `blocked` is never second-guessed, so prompt handling is
  unchanged.
- **The turn timeout measures silence, not elapsed time.** Transcript progress
  refreshes the deadline, so a long turn that is producing output is no longer
  cut off at `CCTAG_TURN_TIMEOUT_MS`.
- **Prompts are submitted atomically** via herdr's `agent prompt`, replacing
  send-text-then-Enter, which raced Claude Code's paste handling and left
  messages unsent. A verify-and-retry guard covers the case where the submit is
  silently dropped.
- **One exclusive pane lease** replaced three separate busy-markers as the way
  concurrent turns are kept off the same pane.
- **The connect picker** groups by project directory and reads session titles
  from herdr.
- Per-file attachment cap raised from 8MB to 10MB.

### Fixed

- A pairing whose pane outlives its agent is no longer kept forever. Quitting the
  CLI to restart it in the same pane is still survivable, but after five minutes
  the pairing is dropped and the thread is told — previously only *closing the
  terminal* ever triggered that.
- A multi-select `AskUserQuestion` is read correctly. Such dialogs put a checkbox
  on every row including the free-text one (`5. [ ] Type something`), which
  defeated the anchor the parser finds the dialog by, so the question was posted
  as an unparseable menu.
- A prompt cctag cannot read is no longer answered blind. It used to offer
  yes/no buttons that sent a bare `y`, which in a checkbox list can toggle or
  submit a choice nobody made; an unreadable *question* now asks for a keyboard
  answer instead. The screen is also logged, so a failure stays diagnosable after
  the Slack message is gone.
- A denied `Write` no longer uploads the file it was denied on, and outbox files
  are no longer delivered to the wrong thread when two panes share a directory.
- `@cctag log <instruction>` no longer discards the instruction when the scanned
  history is empty.
- Corrupted or incomplete pairing entries are dropped at load instead of hanging
  the thread that owns them.
- Attachment downloads enforce their size cap while streaming rather than after
  buffering, and a Spoke clamps to the Hub's cap before transferring rather than
  discovering the limit afterwards.
- Spoke reconnect storms, and a turn that outlived its own loop finalizing a
  different turn on the same pane.
- Startup dialogs — the directory-trust prompt, and Codex's update prompt, which
  defaults to running `brew upgrade` — are detected before a turn is started on
  a pane sitting at one.
- A permission prompt's quoted context no longer reaches past the rule that
  bounds it, which used to paste unrelated output into the Slack code block.

[Unreleased]: https://github.com/TMLlaboratory/cctag/compare/v0.8.1...HEAD
[0.8.1]: https://github.com/TMLlaboratory/cctag/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/TMLlaboratory/cctag/compare/v0.7.2...v0.8.0
[0.7.2]: https://github.com/TMLlaboratory/cctag/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/TMLlaboratory/cctag/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/TMLlaboratory/cctag/compare/v0.6.3...v0.7.0
[0.6.3]: https://github.com/TMLlaboratory/cctag/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/TMLlaboratory/cctag/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/TMLlaboratory/cctag/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/TMLlaboratory/cctag/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/TMLlaboratory/cctag/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/TMLlaboratory/cctag/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/TMLlaboratory/cctag/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/TMLlaboratory/cctag/releases/tag/v0.2.0
