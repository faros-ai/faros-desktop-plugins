import manifest from './plugin.json' with {type: 'json'};
import {servePanel} from './shared/panel.mjs';
import {trailPage} from './page.mjs';

await servePanel('antigravity', manifest, () => trailPage(true));
