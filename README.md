# Faros Desktop plugins

**Faros Trail** shows what happened after a prompt in one local coding session.
Open it in GitHub Copilot, Claude Code, Codex or Google Antigravity. No Faros
account, Faros Agent, Faros CLI or [Faros Desktop](https://desktop.faros.ai)
installation is required. These are independent plugins, not a replacement for
`/faros`, `faros-session-lens` or `faros-desktop`.

<!-- repository-only -->
## Try it without installing

**[Interactive preview for all four hosts](previews/faros-trail.html)** — on
GitHub, choose **Download raw file**, save it with the `.html` extension, then
open it in a browser. GitHub shows the source instead of running the page.
The demo works offline with synthetic data only. It never opens Desktop,
reads a transcript or needs a plugin.

Switch hosts and press **F** for a failed test, then **R** for the retry.
Try a simulated update in Copilot, inspect the compact Claude Code pane
illustration, reveal sample messages in Codex or switch example conversations
in Antigravity. The Claude illustration uses demo shortcuts; the installed
pane uses `x` for failures and `f` for follow.

## Download a plugin

Choose a ZIP below, then **Download raw file**. Each package is independent.

| Host and instructions | Install ZIP | Entry point |
| --- | --- | --- |
| [GitHub Copilot](#github-copilot) | [faros-trail-copilot.zip](downloads/faros-trail-copilot.zip) | Faros Trail canvas or `/faros-trail` |
| [Claude Code](#claude-code) | [faros-trail-claude.zip](downloads/faros-trail-claude.zip) | `/faros-trail` native pane |
| [Codex](#codex) | [faros-trail-codex.zip](downloads/faros-trail-codex.zip) | `$faros-trail:faros-trail` or standalone `$faros-trail` |
| [Antigravity](#antigravity) | [faros-trail-antigravity.zip](downloads/faros-trail-antigravity.zip) | Faros Trail side pane or `/faros-trail` |

<!-- /repository-only -->
## Install and run

Use a local host with plugin support and Node.js 22.15 or newer for the
browser launchers. Run the commands for your host **from the folder containing
the downloaded ZIP**. Extract to a fresh folder, keeping hidden files. If
you built from source, skip `mkdir` and `unzip` and use the repo root instead.
To launch Copilot or Claude Code from a different project, use the absolute
path to the extracted `faros-trail` folder with `--plugin-dir`.

### GitHub Copilot

```sh
mkdir -p dist
unzip faros-trail-copilot.zip -d dist/copilot
copilot --experimental --plugin-dir ./dist/copilot/faros-trail
```

Use an extension-capable local Copilot host with `@microsoft/copilot-sdk`,
`ctx.session` and `session.rpc.eventLog.read()`. Review the extension launch prompt.
The extension is dormant until a canvas or command opens. In a canvas-capable
host, ask to open **Faros Trail**. In the CLI, `/faros-trail` displays a private,
temporary link. **Do not share the link.** Anyone with it on this machine can
view that session until the viewer stops.

Each view subscribes before paging backwards from the newest events, then
merges overlapping event IDs in chronological order. Backfill stops at 16
requests of up to 256 events each, five seconds, or the text limit. A view
keeps at most 4,096 projected records and 1,048,576 text characters. An expired
cursor restarts from the new boundary and marks the view partial. Hosts that
don't support bounded reads show new activity only, never an unbounded read.
Closing a canvas releases its listener and loopback server. `/faros-trail close`
stops the separate browser view; it also expires after five minutes without a
connected page. Session shutdown stops both. Reopen a disconnected view.

### Claude Code

```sh
mkdir -p dist
unzip faros-trail-claude.zip -d dist/claude
claude --plugin-dir ./dist/claude/faros-trail
```

Use Claude Code 2.1.333 or newer with mods permitted. `/faros-trail` opens a
native pane without changing your status line or posting a report. It reads
the last 160 transcript rows, checking for changes every 2.5 seconds while
visible. The main conversation API supplies context usage but no per-row clock.
Compactions are shown only for summary rows observed while open and allowed by
host policy. Reopen the pane after changing sessions.

Use `k` / `j` for previous / next, `p` / `n` for prompts, `i` to inspect,
`e` to expand or fold, `f` to pause or follow, `x` / `r` / `c` for failures,
retries and compactions, `d` for Desktop links, and `q` to close. Use the
buttons where the host doesn't support hotkeys. Nonterminal surfaces may
require opening the displayed Desktop link manually.

### Codex

Install the plugin from the included **local** catalog (no publication):

```sh
mkdir -p dist
unzip faros-trail-codex.zip -d dist/codex
codex plugin marketplace add ./dist/codex
codex plugin add faros-trail@faros-trail-local
```

Keep `dist/codex` in place: its hidden `.agents/plugins/marketplace.json`
points to the sibling `faros-trail` directory. In a local Codex thread, type
`$faros-trail` and select the skill (`$faros-trail:faros-trail`). For the
literal short name, extract the ZIP but skip the two `codex plugin` commands.
From your project root, copy the skill **instead** of installing the plugin
(replace the source below with its absolute path if extracted elsewhere):

```sh
mkdir -p .agents/skills
test ! -e .agents/skills/faros-trail && cp -R ./dist/codex/faros-trail/skills/faros-trail .agents/skills/
```

Choose one installation method. The skill is explicit-only. Invoking it opts
in to reading the current local rollout and opening a private browser snapshot.
The plugin requires a local executor and declares no lifecycle hooks. It matches
`CODEX_THREAD_ID` to one rollout filename under `$CODEX_HOME/sessions` (default
`~/.codex/sessions`) and verifies the first `session_meta.id`. It never picks
the newest session. Missing, ambiguous or child identities are unavailable.
For forks, a `thread_settings_applied` record naming this thread must establish
the start of local history. Only the last 8 MiB and 10,000 lines are considered
after the identity check. `token_count` deltas take precedence over duplicate
`token_usage_record` receipts; inherited counters are not counted.

The Codex HTML file contains **no prompt or reply text**. It retains navigation,
outcomes, reported usage, the optional Desktop link and a checksum of the
captured rollout window. For private inspection, select **Inspect messages
locally** and choose the same rollout under `~/.codex/sessions/YYYY/MM/DD/`
or your custom `$CODEX_HOME/sessions`. The tab verifies the original header
and snapshot bytes before showing text. Later appends aren't displayed;
rewritten or different files don't match. **Hide messages** clears the text.
Inspection requires browser Web Crypto support and uses no server.

### Antigravity

```sh
mkdir -p dist
unzip faros-trail-antigravity.zip -d dist/antigravity
agy plugin validate --strict ./dist/antigravity/faros-trail
agy plugin install ./dist/antigravity/faros-trail
```

In the Antigravity App 2.34.0 or newer, use **Overview > Plugins > Faros Trail**.
The host runs the packaged stdio MCP server. It offers a side pane only to
clients advertising MCP Apps and `aux_pane`; CLI and IDE clients get no MCP
tools. Use `/faros-trail` in the CLI or IDE to open the same local picker in a
browser. The skill requests explicit invocation on hosts that honor that
setting. Both paths always require a manual file selection.

Use the ID of the conversation you want, not the newest folder. Replace
`<conversation-id>` in the matching path and select `transcript_full.jsonl`:

| Host | Local logs folder |
| --- | --- |
| App | `~/.gemini/antigravity/brain/<conversation-id>/.system_generated/logs/` |
| CLI | `~/.gemini/antigravity-cli/brain/<conversation-id>/.system_generated/logs/` |
| IDE | `~/.gemini/antigravity-ide/brain/<conversation-id>/.system_generated/logs/` |

On macOS, press `Command + Shift + G` for **Go to Folder** in the file picker
and paste the folder path. `Command + Shift + .` toggles hidden files.
If you can't confirm the ID, don't guess. The supported file has `USER_INPUT`,
`PLANNER_RESPONSE` and `GENERIC` steps. The picker reads up to the last 8 MiB
and 5,000 lines **inside the view**, never via the model or MCP server. A hook's
`conversationId` and `transcriptPath` aren't reliably bound to a later pane or
skill launch. The plugin therefore doesn't install hooks, inspect databases,
guess a conversation or associate a selected file with a Desktop session ID.

## Reading the trail

- The map shows event order, not elapsed time. Select a prompt dot, block,
  reported clock tick or milestone. Scroll the map horizontally on narrow
  screens. The conversation below shows the selected prompt and its folded
  runs. Inspecting an earlier event pauses live following.
- In HTML views, use `←` / `→` for events, `[` / `]` for prompts, `F` / `R` /
  `C` for failures, retries and compactions, `Home` for the first event and
  `End` for the latest prompt. Reopen snapshots to refresh them.
- A retry requires a matching check invocation after a recorded failure.
  A tool completing or exiting with code 0 is **not** a passing test. Unknown
  tools stay generic. A request to spawn a child isn't enough for a Subagents
  lane. Missing times and usage values aren't estimated. Counts refer to the
  available history, not necessarily the entire session.

## Local data and optional Desktop handoff

These packages don't call a model, Faros service, analytics endpoint or remote
asset server. Host chat and skill execution still follow the host's own model,
account and permission settings. Do not use cloud or remote sessions. If host
policy denies access, don't bypass it. No background indexing, database or
Faros Agent socket is used.

Prompt and reply text is private to the local view, never saved in a generated
snapshot. The projection retains at most 1,200 events, 16,384 characters per
message and 393,216 characters overall.
Truncated or incomplete inputs are marked partial. Tool arguments and output
are used only for local classification and evidence, not rendered or returned
to the model. Treat an open page like an open transcript. Browser snapshots are
self-contained temporary files; the launcher removes them after a short load
window, including on launch failure. The browser can retain the loaded page
until you close it. Reloading a removed snapshot won't work.

On macOS, only an explicit action opens Faros Desktop. For a bound top-level
session the link contains only the provider and URL-encoded native ID:

```text
faros://dashboard?view=trail&provider=codex&external_id=<percent-encoded native ID>
```

The provider is `copilot`, `claude`, `codex` or `antigravity`. This doesn't
import the conversation. If the session isn't bound, the link is
`faros://dashboard`. If Desktop doesn't recognize a link, open **Sessions today**
manually. Only sessions already collected by Desktop can appear there.
**For You** (`faros://insight`), **Observe** (`faros://power-ups?section=observe`)
and [Download for Mac](https://www.faros.ai/platform/desktop-download) carry no
session data. Other platforms keep the local trail without Desktop actions.

<!-- repository-only -->
## Build and regenerate

From the repo root with Node.js 22.15+, npm, `zip` and `unzip` on macOS or
Linux, no `npm install` is needed:

```sh
npm run build     # Unpacked plugins and ZIPs in dist/
npm run preview   # Standalone demo in dist/preview.html
npm run bundle    # Rebuild both and refresh downloads/ and previews/
npm test          # Verify packages, preview and synthetic host flows
```

`dist/` is ignored scratch space. Commit the regenerated ZIPs and demo with
their source changes. Don't load `plugins/` directly: the build adds shared
code, the icon and documentation. Nothing here installs or publishes a plugin.
The real Copilot SDK test runs when the macOS app's SDK is present. With Claude
Code installed you can also run `claude plugin validate ./dist/claude/faros-trail`
and `claude plugin test ./dist/claude/faros-trail`.
<!-- /repository-only -->
