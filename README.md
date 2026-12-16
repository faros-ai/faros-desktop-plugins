# Faros Desktop plugins

**Faros Trail** shows what happened after a prompt in one local coding session.
**Start with your desktop app or Finder.** You don't need to install a CLI
or find Faros Trail in a public marketplace. No Faros account, Faros Agent
or [Faros Desktop](https://desktop.faros.ai) installation is required.

Claude Desktop and GitHub Copilot request a view automatically in supported
local sessions. In Codex and Antigravity, open the panel yourself and choose
one local file. Keep the view beside your work or close it at any time.

<!-- repository-only -->
## Try it without installing

**[Interactive preview for all four hosts](previews/faros-trail.html)** — on
GitHub, choose **Download raw file**, save it with the `.html` extension, then
open it in a browser. GitHub shows the source instead of running the page.
The demo works offline with synthetic data only. It never opens Desktop,
reads a transcript or needs a plugin.

Switch hosts and press **F** for a failed test, then **R** for the retry.
Try a simulated update in Copilot, expand the Claude Code Activity panel
illustration, inspect the Codex thread panel or switch example conversations
in Antigravity. The Claude illustration uses demo shortcuts; the installed pane
uses `x` for failures and `f` for follow.

## Download a plugin

Choose your app's ZIP, then **Download raw file**. Keep the Claude Desktop
ZIP (**1.1.1**) intact. Extract each of the other ZIPs (**1.1.0**) in a
separate folder.

| App and instructions | Download | Recommended setup |
| --- | --- | --- |
| [Claude Desktop · Code tab](#claude-code) | [faros-trail-claude.zip](downloads/faros-trail-claude.zip) | **Add > Upload plugin** |
| [GitHub Copilot](#github-copilot) | [faros-trail-copilot.zip](downloads/faros-trail-copilot.zip) | Copy the inner canvas extension |
| [Codex](#codex) | [faros-trail-codex.zip](downloads/faros-trail-codex.zip) | Install from the included local catalog |
| [Google Antigravity](#antigravity) | [faros-trail-antigravity.zip](downloads/faros-trail-antigravity.zip) | Copy the whole plugin folder |

<!-- /repository-only -->
## Install and run

Use a **local session** in your app. Install only code you trust and follow
your organization's plugin policy. If an administrator blocks a feature,
ask them before proceeding.

**Finder on Mac:** Leave the Claude Desktop ZIP intact for upload. When a
step calls for extraction, double-click each ZIP in its own folder; they all
contain `faros-trail`. Press `Command + Shift + G` for **Go to Folder**, paste
a path below and press Return. `~` means your home folder. Press
`Command + Shift + .` to show hidden folders. Create missing subfolders as
needed, but don't replace existing files or folders.

### Claude Code

**Faros Trail 1.1.1** supports Claude Code **2.1.331 or newer** with mods
permitted. On 2.1.331, the previous 1.1.0 plugin could appear enabled
without loading its widget or command.

**Recommended: upload the original ZIP in Claude Desktop.** This adds the
plugin package to your Claude account, not your transcript.

1. In the sidebar, open **Customize > Plugins** (or **Plugins**). **Upgrading from 1.1.0 or 1.0.0?** Choose **Remove** from your previous upload's menu first.
2. Choose **Add > Upload plugin** and select `faros-trail-claude.zip` **without unzipping it**.
3. Check that **Faros Trail 1.1.1** is enabled. Using the same account and organization, open the **Code** tab and start a **new local session**. Faros Trail requests a compact widget automatically, without taking keyboard focus.

**Show the Activity panel:** Widen the chat and click **Show session rail** or
**Activity panel** in the title bar, or **⋯ > View options > Show session rail**.
Claude [controls placement](https://code.claude.com/docs/en/desktop#see-session-details):
the widget sits below the cards when the rail is visible, or may float over
chat otherwise. Use [**Expand** or **Minimize**](https://code.claude.com/docs/en/desktop#minimize-a-pane)
in its header. Closing it stops updates for that session.

**Not seeing the widget?** Type `/faros-trail` in the **Code** message box,
not in Terminal, Chat or Cowork. If the command appears in the suggestions,
the plugin loaded. Select it to open or reopen the full pane. If it's missing,
check the version and your organization's mod policy, then restart Claude
Desktop or use `/reload-plugins` in Code and start a new local Code session.
[Claude plugin installation and sync](https://claude.com/docs/plugins/overview#find-and-add-a-plugin)

**Local-only alternative:** If you prefer not to upload or already extracted
the ZIP, and your organization permits [skills-directory plugins](https://code.claude.com/docs/en/plugins/create#make-a-plugin-load-in-every-session),
copy the **whole** `faros-trail` folder into `~/.claude/skills/` instead.
For a folder upgrade, move the old `faros-trail` folder out of `skills/` first.
Check for `~/.claude/skills/faros-trail/.claude-plugin/plugin.json`, then
start a new local Code session.

### GitHub Copilot

1. Extract `faros-trail-copilot.zip`. Inside the outer `faros-trail` folder, open `com.github.copilot/extensions/`.
2. Copy the entire **inner** `faros-trail` folder, including `extension.mjs`, `startup.mjs` and `shared/`, into `~/.copilot/extensions/`. The entry file should be `~/.copilot/extensions/faros-trail/extension.mjs`.
3. Start a new local session in the GitHub Copilot app. Review any extension launch prompt. Faros Trail requests the [canvas](https://docs.github.com/en/copilot/how-tos/github-copilot-app/working-with-canvas-extensions) once when Copilot confirms a local session and a canvas renderer. If it doesn't appear or you closed it, ask **“Open the Faros Trail canvas.”**

**Upgrading from 1.0.0?** Move the old extension folder out of `extensions/`
before copying the new one. Don't merge them: the old `extension.json` would
prevent automatic startup.

**Using VS Code instead?** With plugins and [canvases](https://code.visualstudio.com/docs/agents/run/canvases)
enabled, select the **Copilot** harness. Open the Command Palette and choose
[**Chat: Install Plugin from Source**](https://code.visualstudio.com/docs/agent-customization/agent-plugins#install-a-plugin-from-source).
Select the extracted **outer** `faros-trail` folder containing `plugin.json`,
not the ZIP. Start a new local Copilot session and ask to open the canvas.

### Codex

**Recommended for the thread panel:** Extract `faros-trail-codex.zip`. The included
[local catalog](https://developers.openai.com/plugins/build/plugins#build-your-own-curated-plugin-list)
looks for the plugin beside the hidden `.agents` folder.

1. Check for `~/faros-trail/` and `~/.agents/plugins/marketplace.json`. If either exists, use the standalone skill below rather than overwriting it.
2. Copy the outer `faros-trail` folder into your home folder. Copy `.agents/plugins/marketplace.json` into `~/.agents/plugins/`. If `~/.agents` doesn't exist, copy the extracted `.agents` folder into your home folder instead.
3. Keep both items in place. Restart the ChatGPT desktop app, open **Plugins**, choose **faros-trail-local** as the source and install **Faros Trail**.
4. In a **new local Codex thread**, open the conversation's side panel and choose **Faros Trail** as a new content tab. This [thread entrypoint](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#thread-entrypoint) is user-opened, not automatic.
5. Select **Choose Codex rollout**. Under `~/.codex/sessions/YYYY/MM/DD/` (or your custom Codex home), choose the `rollout-…-<thread-id>.jsonl` for the thread you want. Check the ID, not the modification time.

The plugin requires **Node.js 22.15+** for its local MCP server and browser
launcher. The panel needs a desktop client with MCP Apps and thread tabs.
Opening a tab does not reliably supply a thread ID, so the panel never picks a
file automatically. If the tab isn't offered, or you can't identify the file,
use the included **snapshot skill**: type `@` in ChatGPT and select **Faros
Trail** in a local Codex thread. In clients using `$`, select
`$faros-trail:faros-trail`. This asks to read the current local thread and
opens the trail in a browser.

**Standalone skill alternative (browser only, no panel):** Copy only
the **inner** `faros-trail/skills/faros-trail` folder into `~/.agents/skills/`,
keeping `SKILL.md`, `agents/`, `scripts/` and `shared/` together. Restart the
app and choose **Faros Trail** in a new local thread as above (short name
`$faros-trail`). [Where Codex loads skills](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills)

Choose one installation method. The standalone skill also needs Node.js 22.15+
and permission to run locally. If upgrading the local plugin, replace only
your previous Faros Trail package with the new folder (including `mcp.json`)
and reinstall from **faros-trail-local** to refresh the app's cached copy.

### Antigravity

1. Extract `faros-trail-antigravity.zip`. Copy the **whole** `faros-trail` folder containing `plugin.json` and `mcp_config.json` into `~/.gemini/config/plugins/`.
2. Reopen Antigravity and check **Customizations > Installed** to make sure **Faros Trail** is enabled.
3. In a new local conversation in **Antigravity App 2.34.0+**, open **Overview > Plugins > Faros Trail**. Right-click the plugin tab and choose [**Pin Tab**](https://antigravity.google/docs/side-panel#manage-tabs) to keep it alongside the chat.
4. Click **Choose local transcript** and select `transcript_full.jsonl` for that conversation.

The **Plugins** sidebar also offers a full-page view where supported. Neither
view opens automatically. The app can use its bundled Node.js runtime. In the IDE or CLI,
`/faros-trail` opens the same picker in a browser and requires Node.js 22.15+.
[Manual installation](https://antigravity.google/docs/plugins#manual-plugin-installation) ·
[Side pane support](https://antigravity.google/docs/mcp-apps)

Use the ID of the conversation you want, not the newest folder. Replace
`<conversation-id>` in the matching path and use **Go to Folder** in the picker:

| Host | Local logs folder |
| --- | --- |
| App | `~/.gemini/antigravity/brain/<conversation-id>/.system_generated/logs/` |
| CLI | `~/.gemini/antigravity-cli/brain/<conversation-id>/.system_generated/logs/` |
| IDE | `~/.gemini/antigravity-ide/brain/<conversation-id>/.system_generated/logs/` |

If you can't confirm the ID, don't guess. The supported file has `USER_INPUT`,
`PLANNER_RESPONSE` and `GENERIC` steps. The picker reads up to the last 8 MiB
and 5,000 lines **inside the view**, never via the model or MCP server. A file
selection doesn't establish a Desktop session ID.

## Reading the trail

- **Compact view** shows the latest activity, counts and failure shortcuts
  without displaying messages. It opens first in file panels and narrow Copilot
  views. Choose **Full trail** for the map and conversation, or click a recent
  step to inspect it. In Claude Desktop, use the widget header's **Expand**.
- The map shows event order, not elapsed time. Select a prompt dot, block,
  reported clock tick or milestone. Scroll the map horizontally on narrow
  screens. The conversation below shows the selected prompt and its folded
  runs. Inspecting an earlier event pauses live following.
- In HTML views, use `←` / `→` for events, `[` / `]` for prompts, `F` / `R` /
  `C` for failures, retries and compactions, `Home` for the first event and
  `End` for the latest prompt. Rerun a snapshot skill for a new snapshot.
- A retry requires a matching check invocation after a recorded failure.
  A tool completing or exiting with code 0 is **not** a passing test. Unknown
  tools stay generic. A request to spawn a child isn't enough for a Subagents
  lane. Missing times and usage values aren't estimated. Counts refer to the
  available history, not necessarily the entire session.

### Following a selected file in Codex or Antigravity

Only the view reads the file you choose. **Live** means the host supports a
read-only file handle. While the view is visible it checks for appends every
three seconds; **Refresh** checks now. A rewritten or truncated file requires
a new selection. The plugin never saves the handle or requests write access.

Some embedded views allow only a one-time read through the local file picker.
If live access is blocked, choose the file again for a **Snapshot**, or use
**Snapshot only** when offered. **Reselect to refresh** reads a fresh copy.
**Clear** stops following and clears the selection. A new panel invocation also
resets it. No file contents or paths are sent to the MCP server or model.
These manual selections don't establish a current session ID for Desktop.

### Copilot live updates

Each view subscribes before paging backwards from the newest events, then
merges overlapping event IDs in chronological order. Backfill stops at 16
requests of up to 256 events each, five seconds, or the text limit. A view
keeps at most 4,096 projected records and 1,048,576 text characters. An expired
cursor restarts from the new boundary and marks the view partial. Hosts without
`session.rpc.eventLog.read()` show new activity only. Closing a canvas releases
its listener and loopback server. Reopen a disconnected view.

### Claude pane controls

The Desktop widget shows recent activity and counts without message text.
Expand it to inspect a prompt or reply. In the terminal and VS Code, the
pane opens only with `/faros-trail`. It reads
the last 160 transcript rows, checking for changes every 2.5 seconds while
visible. The main conversation API supplies context usage but no per-row clock.
Compactions are shown only for summary rows observed while open and allowed by
host policy. After a clear or resume, the widget follows the new conversation.
If the host omits the session-start notification, it rebinds on the next
main conversation turn.

Use `k` / `j` for previous / next, `p` / `n` for prompts, `i` to inspect,
`e` to expand or fold, `f` to pause or follow, `x` / `r` / `c` for failures,
retries and compactions, `d` for Desktop links, and `q` to close. Use the
buttons where the host doesn't support hotkeys. Nonterminal surfaces may
require opening the displayed Desktop link manually.

### Codex snapshot skill

The skill runs only when you select it. This opts in to reading the current
local rollout and opening a private browser snapshot.
The plugin requires a local executor and declares no lifecycle hooks. It matches
`CODEX_THREAD_ID` to one rollout filename under `$CODEX_HOME/sessions` (default
`~/.codex/sessions`) and verifies the first `session_meta.id`. It never picks
the newest session. Missing, ambiguous or child identities are unavailable.
For forks, a `thread_settings_applied` record naming this thread must establish
the start of local history. Only the last 8 MiB and 10,000 lines are considered
after the identity check. `token_count` deltas take precedence over duplicate
`token_usage_record` receipts; inherited counters are not counted.

The skill's HTML file contains **no prompt or reply text**. It retains navigation,
outcomes, reported usage, the optional Desktop link and a checksum of the
captured rollout window. For private inspection, select **Inspect messages
locally** and choose the same rollout under `~/.codex/sessions/YYYY/MM/DD/`
or your custom `$CODEX_HOME/sessions`. The tab verifies the original header
and snapshot bytes before showing text. Later appends aren't displayed;
rewritten or different files don't match. **Hide messages** clears the text.
Inspection requires browser Web Crypto support and uses no server.

### Antigravity file selection

The host runs the packaged stdio MCP server. Clients advertising MCP Apps
get only the supported `aux_pane` and `global` views. CLI and IDE clients
without these capabilities get no MCP tools.
The skill requests explicit invocation on hosts that honor that setting. A hook's
`conversationId` and `transcriptPath` aren't reliably bound to a later pane or
skill launch. The plugin therefore doesn't install hooks, inspect databases,
guess a conversation or associate a selected file with a Desktop session ID.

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

## Optional: CLI and developer tools

**Skip this section for desktop installation.** If you already use a CLI,
run only your host's example from the folder containing the downloaded ZIP.
Extract to a fresh directory and keep hidden files. If you built from source,
skip the extraction steps and use the repo root. For Copilot or Claude Code
in another project, pass the absolute plugin folder path to `--plugin-dir`.

### Copilot CLI

```sh
mkdir -p dist
unzip faros-trail-copilot.zip -d dist/copilot
copilot --experimental --plugin-dir ./dist/copilot/faros-trail
```

In Copilot, `/faros-trail` displays a private browser link. **Do not share
it.** Anyone on the same machine with the link can view the session until
`/faros-trail close`, session shutdown or five minutes without a connected page.

### Claude Code CLI

```sh
mkdir -p dist
unzip faros-trail-claude.zip -d dist/claude
claude --plugin-dir ./dist/claude/faros-trail
```

Type `/faros-trail` in the Claude Code session.

### Codex CLI

```sh
mkdir -p dist
unzip faros-trail-codex.zip -d dist/codex
codex plugin marketplace add ./dist/codex
codex plugin add faros-trail@faros-trail-local
```

Keep `dist/codex` in place. Select `$faros-trail:faros-trail` in a new local
thread. For the standalone `$faros-trail` skill instead, extract the ZIP but
skip both `codex plugin` commands. From the project root, run the following
(use the absolute source path if you extracted it elsewhere):

```sh
mkdir -p .agents/skills
test ! -e .agents/skills/faros-trail && cp -R ./dist/codex/faros-trail/skills/faros-trail .agents/skills/
```

### Antigravity CLI

```sh
mkdir -p dist
unzip faros-trail-antigravity.zip -d dist/antigravity
agy plugin validate --strict ./dist/antigravity/faros-trail
agy plugin install ./dist/antigravity/faros-trail
```

Use `/faros-trail` in a new conversation and select a transcript in the browser.

<!-- repository-only -->
### Build and regenerate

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
