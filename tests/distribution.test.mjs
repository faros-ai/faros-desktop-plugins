import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {Script} from 'node:vm';

const readme = readFileSync('README.md', 'utf8');
const demo = 'previews/faros-trail.html';
const hosts = ['copilot', 'claude', 'codex', 'antigravity'];

test('every linked ZIP contains the current plugin and its complete nested files', () => {
  const entries = archive => execFileSync('unzip', ['-Z1', archive], {encoding: 'utf8'}).trim().split('\n');
  for (const host of hosts) {
    const file = `faros-trail-${host}.zip`;
    const archive = `downloads/${file}`;
    assert.ok(readme.includes(`](${archive})`));
    assert.ok(readme.includes(`mkdir -p dist\nunzip ${file} -d dist/${host}`));
    const files = entries(archive);
    assert.deepEqual(files, entries(`dist/${file}`), `Run npm run bundle to refresh ${archive}`);
    for (const path of files) {
      assert.ok(path.startsWith('faros-trail/') || (host === 'codex' && path === '.agents/plugins/marketplace.json'));
      assert.ok(!path.split('/').includes('..'));
      const archived = execFileSync('unzip', ['-p', archive, path]);
      assert.ok(archived.equals(readFileSync(`dist/${host}/${path}`)), `${archive}: stale ${path}; run npm run bundle`);
    }
  }
});

test('the tracked demo is reproducible and ships no real host actions', () => {
  assert.ok(readme.includes(`](${demo})`));
  const html = readFileSync(demo, 'utf8');
  assert.ok(html === readFileSync('dist/preview.html', 'utf8'), 'Run npm run bundle to refresh the preview');
  for (const host of hosts) assert.ok(html.includes(`data-host="${host}"`));
  assert.doesNotMatch(html, /faros:\/\/|https:\/\/|<input|<iframe|<form|\b(?:href|src)\s*=|postMessage\(|EventSource\(|\bfetch\(/i);
  assert.match(html, /connect-src 'none'/);
  const script = html.match(/<script>([\s\S]+)<\/script>/)[1];
  const digest = createHash('sha256').update(script).digest('base64');
  assert.ok(html.includes(`script-src 'sha256-${digest}'`));
  new Script(script);
});
