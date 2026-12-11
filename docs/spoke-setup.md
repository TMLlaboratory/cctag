Connecting your own machine to a Hub someone else already runs. If you are
setting up that Hub, see [running-a-hub.md](running-a-hub.md) instead.

# Spoke setup

*(This is the section for you if someone else already runs a Hub and just
handed you a token, a Hub URL, and a Slack user ID.)*

You can't generate any of these yourself — get them from your Hub operator:

- `CCTAG_HUB_URL` — the Hub's `wss://...` address
- `CCTAG_SPOKE_TOKEN` — a token issued specifically for you
- `CCTAG_OWNER_USER_ID` — your own Slack user ID; must match the ID the
  token was issued for, or the Hub rejects the connection

Your Spoke can use Herdr, Orca, or both: Herdr supports Claude Code and Codex
CLI; Orca supports Claude Code, Codex CLI, and `omp`. If you use
Herdr, install it and register your Claude Code and/or Codex CLI instances as
Herdr agents first — see [Installing Herdr](../README.md#installing-herdr-macos-notes).

```bash
git clone https://github.com/TMLlaboratory/cctag.git
cd cctag
npm install
cp .env.example .env
$EDITOR .env   # CCTAG_HUB_URL, CCTAG_SPOKE_TOKEN, CCTAG_OWNER_USER_ID, CCTAG_HERDR_BIN, CCTAG_ORCA_BIN, CCTAG_HC_BIN
npm run build
npm run start:spoke   # or dev:spoke while iterating
```

`CCTAG_HERDR_BIN`, `CCTAG_ORCA_BIN` and `CCTAG_HC_BIN` select local CLI paths.
When unset, the defaults are `/opt/homebrew/bin/herdr`, `/opt/homebrew/bin/orca`
and `~/.local/bin/hc`. A selected
path that does not exist disables that backend; setting its variable to an
empty string disables it explicitly. At least one backend must be available.
Claude Code on Orca has the same cctag features as on Herdr. Orca also supports
`omp` text turns, output, and status; OMP questions and approvals are reported
in Slack but must be answered in the terminal. Codex CLI on Orca is listed once
it has had its first message, with approvals and `model` in the terminal.
On herdr-core, cctag drives Claude Code only, and it never starts the core:
start it yourself (the Herdr app, launchd or `hc server start`) before the
Spoke, or the backend reports that herdr-core is not running.

Running from a binary install instead of this checkout? Put the same
values at `~/.config/cctag/config.env` (see the config-discovery note under
[Running standalone](../README.md#running-standalone) above) rather than `./.env` —
that path is found from any working directory, so `cctag-spoke` behaves the
same no matter where you launch it from.

The Spoke reconnects automatically (with backoff) if the connection drops.
Pairing state lives locally on your machine
(`~/.cctag/pairings-<hub-url>.json`, namespaced per Hub) — the Hub only
keeps a lightweight, in-memory "which thread belongs to which Spoke" map,
rebuilt from what each Spoke reports on connect.

## Answering Claude Code permission prompts through a hook

Run `cctag-spoke install` on the machine running Claude Code to answer tool
permissions, questions and plan approvals from Slack. From a built checkout,
run `node dist/spoke/index.js install`. Use `uninstall` in the same command
to remove the hook.

The command edits `settings.json` under `CLAUDE_CONFIG_DIR` (by default
`~/.claude`). It follows symlinks, preserves file permissions and other
hooks, and reports an error if it cannot parse the JSON. Each installation records
the absolute paths of the executable — for a checkout, of `node` and of
`dist/spoke/index.js` — and a timeout of 86400 seconds, so reinstall after
moving the executable or checkout, or after removing the `node` it recorded.
When a directory on `PATH` links to the executable, as Homebrew's
`/opt/homebrew/bin/node` links to `Cellar/node/<version>/bin/node`, it records
the link, so upgrading `node` keeps the hook working.
The command starts the Spoke only inside a herdr-core terminal, where
`HC_TERMINAL_ID` is set. Only these explicit commands edit the settings.

If you manage `settings.json` declaratively (dotfiles, Nix), write the hook
there instead of running `install`. The trailing comment lets `install` and
`uninstall` recognize it:

```json
{
  "hooks": {
    "PermissionRequest": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "[ -z \"$HC_TERMINAL_ID\" ] || exec \"$HOME/.local/bin/cctag-spoke\" hook # cctag PermissionRequest",
            "timeout": 86400
          }
        ]
      }
    ]
  }
}
```

The hook uses `HC_TERMINAL_ID` to ask the Spokes listening on
`~/.cctag/hook-*.sock`. A Spoke with a pairing for that terminal posts the
request in its thread. If none handles it, the hook exits without output.

- **Tool permissions.** Each request gets its own message. Subagent requests
  include the agent type. Yes approves once. Permission suggestions can
  update rules, directories or the permission mode. Default-mode Bash also
  offers “Yes, and switch to auto mode”. There are at most five buttons,
  including Yes and No. No denies the request and interrupts the turn.
- **AskUserQuestion.** Choose a button, submit checked options, or reply in
  the thread with your own text. Option previews appear with the question.
  For several questions, answer each in turn. Claude receives the collected
  answers together. The decline button interrupts the turn.
- **Plan approval.** Read the plan in the post and choose auto mode or manual
  approval of edits. To request changes, reply in the thread. Claude receives
  that text as the reason for denying the plan and can revise it.
- When several requests accept a thread reply at once, prefix the reply with
  the request's `#number`. Later posts show their own numbers. If you reply
  without a number, cctag lists every candidate's number.

The terminal dialog stays open while the hook waits. A subagent's request was
the exception with Claude Code 2.1.337: in each run tried (four subagents,
all of which Claude Code listed as background agents), no terminal dialog
appeared while the hook waited and the terminal did not report `blocked`, so
answer it from Slack. Its post stays open until it is answered or the
subagent ends. When the blocked state
ends without an answer from Slack, or herdr-core reports a newer blocked state
because the terminal answered and went straight to the next dialog, the Slack
post loses its buttons and says the dialog was answered at the terminal or
expired (for example, an auto-deny countdown). Claude Code 2.1.337 does not
tell the hook which of the two happened: it leaves the hook running in both
cases, and the Spoke ends it. It also still applies a decision the hook sends
after the terminal answered — a late Deny stopped a command the terminal had
allowed — so the Spoke reads the terminal again when a Slack button is
pressed, and refuses the answer if the dialog is gone.

The post closes on the terminal's status rather than on the conversation
transcript: a long command allowed at the terminal writes nothing to the
transcript until it finishes, and its post would stay answerable meanwhile.
Nor does it wait for the status to stay changed for a while before closing:
every second of waiting is a second in which a Slack Deny can still stop a
command the terminal allowed. In Claude Code 2.1.337 the status stayed
`blocked` through an auto-deny countdown and while background shells and
subagents finished.
If no hook arrives within two seconds of a blocked report, Slack asks you to
answer in the terminal. That happens without the hook, and also for a dialog
that opened while no Spoke paired to the terminal was running: its hook has
already returned without a decision, and Claude Code does not call it again.
Folder trust and the model-switch confirmation still use their terminal
dialogs.

## Connecting to more than one workspace

If your operator runs more than one Hub (e.g. two Slack workspaces), you
need one Spoke per Hub, each with its own token. Run a second Spoke from
the same checkout by pointing `CCTAG_ENV_FILE` at a per-instance `.env`
instead of duplicating the whole directory — `CCTAG_HUB_URL`,
`CCTAG_SPOKE_TOKEN`, and pairing storage are all kept separate per Hub URL
automatically:

```bash
CCTAG_ENV_FILE=/opt/cctag/.env.workspace2 node dist/spoke/index.js
```

For a persistent second instance, add a second launchd
`LaunchAgent`/systemd unit whose `EnvironmentVariables`/`Environment` sets
`CCTAG_ENV_FILE` to that second `.env` file.

Both Spokes on one machine use the same local Herdr daemon and Orca runtime, so
their pickers can show the same supported sessions. Pairing one workspace to a
terminal does not stop the other workspace's picker from offering it. cctag
doesn't guard against this across separate Spoke processes (only within one
Spoke's own pairings); avoid pairing the same terminal from two workspaces at
once, or writes may be interleaved through Herdr or Orca.

## Troubleshooting: "invalid token"

```
[spoke] disconnected from hub (code 4001: invalid token)
```

This means the Hub you're connecting to doesn't recognize your token —
almost always because it was issued somewhere other than the exact Hub
process you're pointed at (a different machine, or, on a Hub bridging
multiple workspaces, a different workspace's token store — see [Bridging a
second Slack workspace](../README.md#bridging-a-second-slack-workspace)). Ask your
operator to double-check:

- `CCTAG_HUB_URL` in your `.env` matches the Hub they issued the token
  against
- `CCTAG_OWNER_USER_ID` exactly matches the `ownerUserId` the token was
  issued for
- `node dist/hub/index.js token list`, run on the actual Hub machine (with
  the matching `CCTAG_ENV_FILE`, if it bridges more than one workspace),
  shows your name

If it's not listed there, ask them to re-issue it.

## Troubleshooting: `protocol_mismatch` / "インスタンスが見つかりません" after a herdr update

If cctag suddenly can't reach any paired session — the Spoke log fills with

```
{"code":"protocol_mismatch","message":"client protocol N is newer than server protocol M; restart the Herdr server ..."}
```

or every Slack command replies **⚠️ インスタンスが見つかりません** — your local
herdr almost certainly auto-updated underneath a still-running herdr server.
This is a herdr-side issue, not a pairing you need to redo. Fix it in two steps:

**1. Restart the herdr server so client and server run the same version.**
The `herdr` CLI (client) is the freshly-installed binary, but the background
`herdr server` process is still the old one, so they disagree on the wire
protocol. Restarting the server exits pane processes, so save work first:

```bash
herdr server stop      # this closes running panes — expected
herdr                  # starts a fresh server on the new version
```

Then re-register your Claude Code / Codex agents (`herdr agent start ...`, see
[Installing herdr](../README.md#installing-herdr-macos-notes)) and re-run `@cctag connect`
in each thread.

**2. Update cctag if it's from before the herdr 0.7.5 change.**
herdr 0.7.5 (2026-07-21) stopped accepting a `terminal_id` as an agent-command
target — only a pane id resolves now — and removed `herdr agent send`
(`agent send-keys` only takes key *names*, not free text). cctag builds from
before this addressed agents by `terminal_id` and injected text with
`agent send`, so on herdr ≥ 0.7.5 every command fails even after a clean server
restart. Update to the current cctag, which addresses panes by `pane_id` and
submits text with `agent prompt`:

```bash
git fetch origin && git reset --hard origin/main   # NOT `git pull` — main history was rewritten once
npm install && npm run build
# then restart your Spoke (launchctl kickstart -k gui/$(id -u)/<your-spoke-label>,
# or just re-run npm run start:spoke)
```

The Hub↔Spoke wire protocol is unchanged across this fix, so a new Spoke and an
old Spoke both work against the same Hub — you can update at your own pace, and
the Hub itself does not need redeploying for this.
