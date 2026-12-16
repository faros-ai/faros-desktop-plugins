---
name: faros-trail
description: Only on explicit $faros-trail invocation, read this thread's local Codex rollout and open a private snapshot in the browser.
---

Only run for an explicit `$faros-trail` request (the installed plugin may
qualify it as `$faros-trail:faros-trail`) on the user's local machine.
This reads the current thread's local rollout. If the user has not opted in to
that read, explain it and obtain permission first. Respect local execution and
file-access policy; do not request new privileges, use a remote executor, or
change settings.

Run `node scripts/open.mjs --current` with this skill's directory (the one
containing this `SKILL.md`) as the working directory. Preserve the host-provided
environment. Do not supply a thread ID, a transcript path or a different home.

Return only the script's fixed status. Do not read files yourself, inspect the
page, disclose any paths, IDs, viewer URLs, messages or tool data, or open
Faros Desktop. If unavailable, stop; never substitute a different rollout.
