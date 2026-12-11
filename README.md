# Faros Desktop plugins

Official GitHub Copilot plugins for [Faros Desktop](https://desktop.faros.ai).

## Faros Session Lens

Faros Session Lens is a local-first Copilot Canvas for inspecting recent Copilot sessions collected by `faros-agent`. Select a session in the Canvas to share focus with Copilot, then open it in Faros Desktop for deeper inspection.

The plugin reads local summary data only. It does not read transcript text, credentials, or agent socket contents. Canvas actions can return session titles, project paths, kinds, and token totals to Copilot, where those results can enter the model context.

### Requirements

- Faros Desktop with `faros-agent` running
- A GitHub Copilot host that supports Canvas extensions

### Local development

From this repository:

```sh
copilot --plugin-dir .
```

Then ask Copilot to open **Faros Session Lens**. In CLI hosts without a native Canvas opener, run `/faros` and open the protected local browser link.

The plugin resolves the Faros CLI in this order:

1. `FAROS_CLI` when explicitly set
2. `faros` on `PATH`
3. `~/.faros/bin/faros`
4. the CLI bundled in `/Applications/Faros Desktop.app`

It runs the fixed, read-only command:

```sh
faros sessions list --limit 40 --provider copilot
```

### Test

```sh
node --test com.github.copilot/extensions/faros-session-lens/*.test.mjs
```

### Data handling

- The Canvas UI reads session summaries through a loopback-only server. Canvas actions can also share summary fields with Copilot's model context.
- The local HTTP server binds to `127.0.0.1` on an ephemeral port.
- Every data route requires a random capability token and validates host and origin.
- Opening Faros Desktop is a separate user action.
- Canvas selection is ephemeral and is discarded when the session closes.

## License

Proprietary. See `plugin.json`.
