import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, stat} from 'node:fs/promises';
import {dirname} from 'node:path';
import {Script} from 'node:vm';
import {buildTrail, classifyTool, foldEvents, testOutcome} from '../shared/trail.mjs';
import {renderPage} from '../shared/html.mjs';
import {openSnapshot} from '../shared/snapshot.mjs';

test('only explicit results and repeated, non-overlapping checks support a retry and outcome', () => {
  const check = classifyTool('Bash', {command: 'npm test', cwd: '/example'});
  const events = [
    {kind: 'prompt'}, {kind: 'read'}, {kind: 'read'}, {kind: 'search'},
    {...check, exitCode: 2, endSeq: 5}, {...check, exitCode: 0},
    {...check, outcome: 'failed'}, {kind: 'edit'},
    classifyTool('Bash', {command: 'npm test', cwd: '/another'}),
    {...check, exitCode: 0}, {kind: 'compact'}, {kind: 'reply'}
  ];
  const trail = buildTrail({provider: 'claude', events});
  assert.deepEqual(trail.events.filter(row => row.retry).map(row => row.retryOf), [6]);
  assert.equal(trail.events[9].outcome, undefined);
  assert.equal(trail.events[4].outcome, 'failed');
  assert.doesNotMatch(JSON.stringify(trail), /example|another|npm test/);
  assert.deepEqual(foldEvents(trail.events)[1], {kind: 'read', start: 1, end: 2});
  assert.equal(classifyTool('Bash', {command: 'echo "npm test"'}).kind, 'tool');
  assert.equal(testOutcome('Process exited with code 0'), undefined);
  assert.equal(testOutcome('# tests 2\n# suites 0\n# pass 2\n# fail 0\n'), 'passed');
  assert.equal(testOutcome('# tests 2\n# suites 0\n# pass 0\n# fail 0\n'), undefined);
});

test('handoff is bound to the provider and native ID on Mac, with a data-free unbound fallback', () => {
  for (const provider of ['copilot', 'claude', 'codex', 'antigravity']) {
    const options = {provider, events: [], mac: true};
    const {links} = buildTrail({...options, externalId: 'native +&/#?é'});
    assert.equal(links.primary, `faros://dashboard?view=trail&provider=${provider}&external_id=native%20%2B%26%2F%23%3F%C3%A9`);
    assert.equal(buildTrail(options).links.primary, 'faros://dashboard');
    assert.equal(buildTrail({...options, mac: false, externalId: 'native'}).links, null);
  }
});

test('bounded snapshots retain the newest prompt, show missing data honestly and treat messages as text', () => {
  const text = '</script><img src="https://untrusted.invalid/">\n`code`';
  const trail = buildTrail({
    provider: 'copilot', usage: {inputTokens: -1, outputTokens: 0, contextTokens: null, contextWindow: 0},
    events: [...Array.from({length: 1300}, () => ({kind: 'read', path: '/private', text: 'not shown'})),
      {kind: 'prompt', text, at: 0}, {kind: 'reply', text: 'x'.repeat(18000)}]
  });
  assert.equal(trail.events.length, 1200);
  assert.ok(trail.partial && trail.events.at(-1).clipped);
  assert.equal(trail.events.at(-2).at, 0);
  assert.equal(trail.events[0].at, undefined);
  assert.deepEqual(trail.usage, {outputTokens: 0});
  const html = renderPage(trail);
  assert.doesNotMatch(html, /<\/script><img|not shown|\/private/);
  assert.match(html, /connect-src 'none'/);
  assert.equal(html.match(/<\/script>/g).length, 1);
  new Script(html.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)[1]);
});

test('snapshot files are private and cleaned on success and launch failure', async () => {
  for (const failed of [false, true]) {
    let path;
    const operation = openSnapshot('private fixture', async file => {
      path = file;
      assert.equal(await readFile(file, 'utf8'), 'private fixture');
      if (process.platform !== 'win32') {
        assert.equal((await stat(file)).mode & 0o777, 0o600);
        assert.equal((await stat(dirname(file))).mode & 0o777, 0o700);
      }
      if (failed) throw new Error('test launcher failure');
    }, 0);
    if (failed) await assert.rejects(operation, /test launcher failure/);
    else await operation;
    await assert.rejects(stat(dirname(path)), {code: 'ENOENT'});
  }
});
