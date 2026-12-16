import {readFileSync} from 'node:fs';
import {renderPage} from './shared/html.mjs';
import {buildTrail} from './shared/trail.mjs';

export function trailPage(app) {
  const pickerSource = readFileSync(new URL('./parser.mjs', import.meta.url), 'utf8').replace(/^export /gm, '');
  const trail = buildTrail({provider: 'antigravity', mac: process.platform === 'darwin', events: []});
  return renderPage(trail, {pickerSource, app});
}
