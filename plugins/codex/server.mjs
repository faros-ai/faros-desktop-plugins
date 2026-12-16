import {readFileSync} from 'node:fs';
import manifest from './plugin.json' with {type: 'json'};
import {renderPage} from './skills/faros-trail/shared/html.mjs';
import {servePanel} from './skills/faros-trail/shared/panel.mjs';
import {buildTrail} from './skills/faros-trail/shared/trail.mjs';

const pickerSource = ['messages', 'projection'].map(name =>
  readFileSync(new URL(`./skills/faros-trail/scripts/${name}.mjs`, import.meta.url), 'utf8')
    .replace(/^export /gm, '')
).join('\n');

// A thread entrypoint supplies no verified current-session identity. No
// filesystem path, argument or process environment can select a rollout here.
await servePanel('codex', manifest, () => renderPage(
  buildTrail({provider: 'codex', mac: process.platform === 'darwin', events: []}),
  {pickerSource, app: true}
));
