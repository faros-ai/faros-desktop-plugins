---
name: faros-trail
description: Open the local Faros Trail browser picker only when the user explicitly invokes /faros-trail.
disable-slash-command: false
disable-model-invocation: true
---

Only on an explicit `/faros-trail` request on this device, run `node ./scripts/open.mjs` once with
this installed skill's directory as the working directory. Pass no arguments.
Do not search for, read, or ask for a transcript, identifier, or path. The user
selects the file privately in the browser. Do not run remotely or change permissions.
Report only whether the picker opened.
