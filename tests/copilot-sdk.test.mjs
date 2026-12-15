import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import manifest from '../dist/copilot/faros-trail/com.github.copilot/extensions/faros-trail/extension.json' with {type: 'json'};

const resources = '/Applications/GitHub Copilot.app/Contents/Resources';
const bootstrap = join(resources, 'copilot-extension-host/preloads/extension_bootstrap.mjs');
const entry = fileURLToPath(new URL('../dist/copilot/faros-trail/com.github.copilot/extensions/faros-trail/extension.mjs', import.meta.url));

// Use the app's own extension host and SDK. Only the parent RPC peer is a
// fixture; it exposes one synthetic session and no inference or account APIs.
test('installed Copilot SDK registers, activates, opens and closes the packaged canvas', {
  skip: !existsSync(bootstrap) && 'GitHub Copilot app bootstrap not installed', timeout: 10000
}, async t => {
  const home = await mkdtemp(join(tmpdir(), 'faros-sdk-'));
  const sessionId = '4d301f17-ec32-473d-8dcd-6e44049aef2b';
  const child = spawn(process.execPath, [bootstrap], {
    cwd: home, env: {
      HOME: home, COPILOT_HOME: home, SESSION_ID: sessionId, EXTENSION_PATH: entry,
      COPILOT_SDK_PATH: join(resources, 'copilot-sdk'), COPILOT_EXTENSION_PARENT_PID: String(process.pid),
      COPILOT_EXTENSION_INITIALIZATION: manifest.initialization
    }
  });
  t.after(async () => {
    if (child.exitCode === null) child.kill('SIGTERM');
    await rm(home, {recursive: true, force: true});
  });
  const send = message => {
    const data = JSON.stringify({jsonrpc: '2.0', ...message});
    child.stdin.write(`Content-Length: ${Buffer.byteLength(data)}\r\n\r\n${data}`);
  };
  const ctx = {sessionId, canvasId: 'faros-trail', extensionId: 'plugin:faros-trail', instanceId: 'synthetic'};
  let registered = false;
  let pages = 0;
  let opened;
  let buffer = Buffer.alloc(0);
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  for await (const chunk of child.stdout) {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.includes('\r\n\r\n')) {
      const start = buffer.indexOf('\r\n\r\n') + 4;
      const length = Number(buffer.subarray(0, start).toString().match(/Content-Length: (\d+)/i)[1]);
      if (buffer.length < start + length) break;
      const {method, id, params, result, error} = JSON.parse(buffer.subarray(start, start + length));
      buffer = buffer.subarray(start + length);
      assert.ifError(error);
      if (method === 'connect') {
        send({id, result: {protocolVersion: 4}});
      } else if (method === 'session.resume') {
        assert.equal(params.sessionId, sessionId);
        assert.deepEqual(params.canvases.definitions, manifest.canvases);
        assert.deepEqual(params.interaction.commands, manifest.commands);
        registered = true;
        send({id, result: {sessionId}});
      } else if (method === 'extension.initialized') {
        assert.ok(registered);
        send({id: 'open', method: 'canvas.open', params: ctx});
      } else if (method === 'session.eventLog.read') {
        assert.equal(params.sessionId, sessionId);
        assert.equal(params.direction, 'backward');
        assert.ok(params.max >= 1 && params.max <= 1000);
        assert.equal(params.cursor, pages === 0 ? undefined : 'older');
        const first = pages++ === 0;
        send({id, result: {
          events: [{id: first ? 'r' : 'p', type: first ? 'assistant.message' : 'user.message',
            data: {content: first ? 'SDK reply' : 'SDK prompt'}}],
          hasMore: first, cursor: first ? 'older' : 'start', cursorStatus: 'ok'
        }});
      } else if (id === 'open') {
        opened = result.url;
        assert.equal(pages, 2);
        assert.match(await (await fetch(opened)).text(), /SDK prompt.*SDK reply/);
        send({id: 'close', method: 'canvas.close', params: ctx});
      } else if (id === 'close') {
        await assert.rejects(fetch(opened));
        return;
      } else {
        assert.fail(`Unexpected RPC: ${method}`);
      }
    }
  }
  assert.fail(`Extension exited before close: ${stderr}`);
});
