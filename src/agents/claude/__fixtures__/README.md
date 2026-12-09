# Claude Code screen captures

The eight Claude frames were captured on 2026-09-28 from the same live Claude Code session in one isolated Orca scratch terminal. Claude Code 2.1.283; Orca CLI 1.4.215; Orca app 1.4.215.

Each of those eight Claude files stores the `result.terminal` object from `orca terminal read --terminal <terminal-B> --screen --json` with the default, unbounded read. `tail` order, all returned rows, and every terminal field are preserved; only the redactions listed in each `capture.redactions` map alter values. All eight report `source: "screen"`, `limited: false`, and `truncated: false`. The additional `shell-prompt.screen.json` is a redacted excerpt from `design/capture/V3-codex-after-quit-shell-screen.json`; its captured `truncated: true` flag is preserved.

The four multi-select frames were captured on 2026-09-29 from a live Claude Code 2.1.283 session in a registered-worktree Orca terminal. Each stores the raw `result.terminal` object from a default unbounded screen read with every returned row preserved; only the listed redactions alter values. Orca CLI and app versions were not recorded.

- `idle-composer.screen.json` — blank composer after cancelling `/model` (68 returned rows).
- `working.screen.json` — active screen while the prompt-submission hook was running, with the observed `✳ Ionizing… (running UserPromptSubmit hooks… 1/2 · 0s)` status (65 returned rows). This exact in-progress status is retained; no `esc to interrupt` row appeared in this frame.
- `ask-user-question-before-down.screen.json` and `ask-user-question-after-down.screen.json` — the single-select question before and after one Down (69 rows each; cursor moves from amber to cobalt).
- `ask-user-question-cancelled.screen.json` — Escape cancellation (`User declined to answer questions`); the complete screen returns to an empty composer (69 rows).
- `model-menu-before-down.screen.json` and `model-menu-after-down.screen.json` — `/model` before and after one Down (69 rows each; cursor moves from the recommended default row to the Opus 5.5 row).
- `model-menu-cancelled.screen.json` — Escape result; Opus 5.5 remains the default and the complete screen returns to an empty composer (68 rows).
- `ask-user-question-multiselect-before-down.screen.json` — multi-select prompt with the cursor on option 1 (19 returned rows).
- `ask-user-question-multiselect-submit-row.screen.json` — Amber and Jade selected; cursor on the unnumbered Submit row after four Down keys (19 rows).
- `ask-user-question-multiselect-review.screen.json` — Enter on Submit displays the actual review screen with `Amber, Jade`, `1. Submit answers`, and `2. Cancel` (13 rows).
- `ask-user-question-multiselect-cancelled.screen.json` — selected the visible `2. Cancel` row without sending `1`; Claude reports `User declined to answer questions` (16 rows).
- `idle-composer-named-session.screen.json` — blank composer after `/rename design`, captured on 2026-10-07 from a live Claude Code 2.1.291 session (Orca CLI 1.4.218). The session name sits in the rule above the prompt; the rule below stays plain. An excerpt: the rows above the finished turn were private work content and were dropped, and the recap and status-line values are redacted as listed in its `capture.redactions`. The read itself returned 33 rows with `truncated: false` and `limited: false`.
- `shell-prompt.screen.json` — redacted shell tail from the Codex-after-quit capture; incomplete source screen, not a Claude composer.

Existing transcript fixture:
- `claude-interrupt.jsonl` — a four-record transcript where the final user-interruption record marks the turn as aborted rather than started.
- `claude-compact.jsonl` and `claude-model.jsonl` — the records `/compact` (Claude Code 2.1.287) and `/model` (2.1.285) write, ending on `<local-command-stdout>` with no assistant reply. Record order, `type` / `subtype` / `isMeta` / `isCompactSummary` / `isSidechain` / `version` and `message.role` are copied from real interactive transcripts (2026-10-02); all text is replaced by placeholders except each string's leading tag and the first words of the stdout. Timestamps are normalized.

`<plan>` replaces the account-tier label; `<scratch>` replaces the scratch path/status; `<prior-session-note>` masks the earlier-session notification and recap; `<task-content>` masks non-TUI task prose while preserving its rows; usage values are `<redacted>`. Japanese question/option labels remain as visible TUI content. Terminal/worktree identifiers and the task-specific workspace/branch use the placeholders described by the shared redaction map; `<terminal-C>` replaces this task's registered-worktree terminal handle. No screen rows in the twelve complete Claude captures were curated or trimmed; the shell fixture is a redacted excerpt.

Side-pane frames, captured on 2026-10-09 from a live Claude Code 2.1.292 session in an Orca terminal (Orca CLI 1.4.222) with the qa-guide 0.4.0 mod installed. Each stores the `result.terminal` object from a default unbounded `--screen --json` read, 84 rows, `limited: false`, `truncated: false`. Redactions are padded with spaces to the original display width, so the divider column stays where the terminal drew it.

- `side-pane-question.screen.json` — single-select question with the mod pane open to its right; every row carries the pane after a `│` at display column 128.
- `side-pane-after-answer.screen.json` — the same session after answering option 1; the pane stays open beside the transcript, and the composer and footer are drawn full-width below it.
- `side-pane-question-herdr.screen.json` — the same kind of question on herdr 0.9.3 (120-column pane, pane opened with `/qa-guide`). Not an Orca read: it stores the raw stdout of `herdr pane read <pane> --source recent --lines 200` as `text`, 40 rows. The divider sits at display column 70 and the question row runs flush against it.

Free-text frames, captured on 2026-10-10 from one live Claude Code 2.1.292 session in an Orca terminal (Orca CLI 1.4.222, qa-guide 0.4.0 installed), each the `result.terminal` object of a default unbounded `--screen --json` read. The question was dictated long enough to wrap onto two gutter rows. Redactions are padded to the original display width.

- `free-text-before.screen.json` — the dialog as it first appears, cursor on option 1.
- `free-text-cursor-on-row.screen.json` — after three Down keys, cursor on the empty `4. Type something.` row.
- `free-text-typed.screen.json` — after one `orca terminal send --text` carrying a two-line answer: the placeholder is replaced by the text, the second line continues indented below it, and nothing is submitted.

Named-session frame, captured on 2026-10-12 from a live Claude Code 2.1.296 session on herdr 0.9.3 (detection manifest 2026.09.11.1):

- `question-named-session-herdr.screen.json` — a single-select question in a session named `cctag`. The dialog's bottom rule carries the session name, and herdr reported the pane `idle` while this was on screen (issue #46). Stores the raw stdout of `herdr pane read <pane> --source visible` as `text`, cut to the dialog's 15 rows; the rows above it were the session's own transcript.

herdr-core frames, captured on 2026-11-06 from live Claude Code 2.1.318 sessions in throwaway herdr-core terminals (hc 0.1.18, qa-guide installed). Each stores `text`, `complete` and `how` from `hc read <terminal> --json` (the visible screen, 120 rows). Redactions keep each row's display width: `<plan>` replaces the account-tier label, `<user>` the local user name, and `<hook-note>` a local Stop-hook message about another repository.

The composer ANSI captures were taken from logged-out scratch sessions
running Claude Code 2.1.330 on 2026-11-22. They keep the prompt rows,
colors, caret styling and rules. Paths are replaced with placeholders and
legacy shell startup rows are omitted.

- `hc-composer.ansi.json` contains read-only observer paints from herdr-core
  0.1.21 at 200 columns. It includes a middle caret, whitespace at the end,
  an intervening input after stash and the restored draft.

- `hc-question.screen.json` — single-select question with the qa-guide pane to its right; the core reported `status.state: blocked`.
- `hc-plan-approval.screen.json` — the plan-approval menu (`Ready to code?`); the core reported `blocked` with the message `approve plan`.

- `hc-alternate-japanese-suggestion.ansi.json` contains a sanitized read-only
  `observeHcScreen` paint from a live named Claude Code fullscreen session on
  2026-11-24 (#77). The 119-column, 70-row geometry, composer rules, dim
  suggestion row, and visible caret at row 65, column 3 are preserved. The
  inactive screen and preceding content were blanked, footer text was
  replaced in place, and the session name, window title and status metadata
  were sanitized.
- `hc-fullscreen-composer.ansi.json` contains read-only `observeHcScreen`
  paints from a scratch, logged-in Claude Code 2.1.332 session with
  `"tui": "fullscreen"` on hc 0.1.22, 200 columns by 120 rows, captured on
  2026-11-29. It holds an empty composer, the first-run `Try "…"`
  placeholder, a live prompt suggestion, a typed draft with the caret at its
  end and at its start, and the stash banner over an empty composer and
  over the placeholder. The placeholder and the suggestion are drawn faint
  (SGR 2); typed text carries no attribute. Every row other than the
  banner, the two rules and the input row was blanked, footer rows were
  replaced with `  status`, the inactive main screen was dropped, and the
  window title and the 7501 status message were replaced. The same session
  showed that Ctrl+S leaves an empty composer unchanged when nothing is
  stashed and brings a stash back when one exists, and that the fullscreen
  stash banner was still drawn 60 seconds later.
- `hc-composer-shapes.ansi.json` contains read-only `observeHcScreen` paints
  captured on 2026-11-29 from logged-out Claude Code 2.1.332 sessions on hc
  0.1.22 (200 columns by 120 rows), each started with its own empty
  `CLAUDE_CONFIG_DIR`: classic renderer by default, fullscreen through
  `"tui": "fullscreen"` in that directory's settings. It holds a typed draft
  beside the classic footer marker (`… · draft stashed`), a classic and a
  fullscreen two-line draft (caret on the last and on the first line), a
  fullscreen line long enough to wrap, the fullscreen marker joined to
  `ctrl+y to paste deleted text` over the `Try "…"` placeholder, and a
  fullscreen composer whose caret is drawn as a reverse cell (right after
  `/model`) under `Not logged in · run /login · draft stashed`. Rows above the
  marker row were blanked in place; the inactive main screen of the
  fullscreen paints was dropped. In the same kind of sessions the marker
  stayed on screen through typing, Ctrl+U and the `ctrl+y` hint, for the ten
  minutes measured in the classic renderer and the 75 seconds measured in the
  fullscreen one.
- `hc-background-shells.ansi.json` holds a read-only `observeHcScreen` paint
  (`frame`, 200 columns by 120 rows) and the `status` and `records` of
  `hc get --json`, both captured on 2026-12-02 from a scratch Claude Code
  2.1.333 session (Haiku, `"tui": "fullscreen"`) on hc 0.1.22. The session had
  started two `sleep` commands with `run_in_background` and ended its turn: the
  composer is empty, the footer reads `2 shells · ↓ to manage`, the root
  status stays `working` with `1 shell still running`, and the paint ends with
  three 7501 reports, the root's and one per background shell. Every row
  above the turn's `✻ … · 2 shells still running` row was blanked in place, and
  the three status-line rows were replaced with `<statusline>`.
- `hc-background-agent.ansi.json` holds a read-only `observeHcScreen` paint
  (`frame`, 200 columns by 120 rows) and the `status` and `records` of
  `hc get --json`, both captured on 2026-12-09 from a scratch Claude Code
  2.1.337 session (Haiku, `"tui": "fullscreen"`) on hc 0.1.23. The session had
  started a general-purpose subagent with `run_in_background` and ended its
  turn: the composer is empty, the turn row reads `✻ Waiting for 1 background
  agent to finish`, the root status stays `working`, the paint ends with two
  7501 reports (the root's and the subagent's), and the footer lists
  `⏺ main` and the agent under a row holding only two spaces. Every row above
  the turn row was blanked in place, and the three status-line rows were
  replaced with `<statusline>`.
- `hc-file-links.ansi.json` holds a read-only `observeHcScreen` paint
  (`frame`, 247 columns by 70 rows) captured on 2026-12-08 from a live
  Claude Code 2.1.337 session (`"tui": "fullscreen"`) on hc 0.1.23 that had
  ended its turn on an empty composer, the screen cctag refused to send to.
  The finished answer above the composer showed three file links, each drawn
  with a dotted underline in colon form (`ESC[4:4m`). The two rows holding
  them keep their escape sequences; the link text is replaced with `<path>`
  and the other text with `<text>`. Every other row above the composer was
  blanked in place, the three status-line rows were replaced with
  `<statusline>`, the label after `⧉` in the mode row with `<name>`, the inactive
  main screen was dropped, and the window title and the 7501 status message
  were replaced.
- `hc-model-result.screen.json` stores `text`, `complete` and `how` from
  `hc read <terminal> --json` after `/model haiku` in a logged-out, safe-mode
  Claude Code 2.1.330 session (classic renderer; the hc version was not
  recorded). The echoed row
  is `❯ /model haiku` with a plain space, and the result row follows it. The
  scratch directory is replaced with `<scratch-workdir>`. The same command
  path, run against a fullscreen Claude Code 2.1.332 session on 2026-11-29,
  returned the same `Set model to …` row.
