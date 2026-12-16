import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const resources = '/Applications/GitHub Copilot.app/Contents/Resources';
const bootstrap = join(resources, 'copilot-extension-host/preloads/extension_bootstrap.mjs');
const entry = fileURLToPath(new URL('../dist/copilot/faros-trail/com.github.copilot/extensions/faros-trail/extension.mjs', import.meta.url));
const options = {skip: !existsSync(bootstrap) && 'GitHub Copilot app bootstrap not installed', timeout: 10000};
const sessionId = '4d301f17-ec32-473d-8dcd-6e44049aef2b';
const local = {sessionId, isRemote: false};
const renderer = {capabilities: {ui: {canvases: true}}};
const ctx = {sessionId, canvasId: 'faros-trail', extensionId: 'plugin:faros-trail'};
const instanceId = 'faros-trail-live';

async function* messages(stdout) {
  let buffer = Buffer.alloc(0);
  for await (const chunk of stdout) {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.includes('\r\n\r\n')) {
      const start = buffer.indexOf('\r\n\r\n') + 4;
      const length = Number(buffer.subarray(0, start).toString().match(/Content-Length: (\d+)/i)[1]);
      if (buffer.length < start + length) break;
      yield JSON.parse(buffer.subarray(start, start + length));
      buffer = buffer.subarray(start + length);
    }
  }
}

// Use the app's own extension host and SDK. Only the parent RPC peer is a
// fixture; it exposes one synthetic session and no inference or account APIs.
async function peer(t) {
  const home = await mkdtemp(join(tmpdir(), 'faros-sdk-'));
  const child = spawn(process.execPath, [bootstrap], {
    cwd: home, env: {
      HOME: home, COPILOT_HOME: home, SESSION_ID: sessionId, EXTENSION_PATH: entry,
      COPILOT_SDK_PATH: join(resources, 'copilot-sdk'), COPILOT_EXTENSION_PARENT_PID: String(process.pid)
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
  const incoming = messages(child.stdout);
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  async function next(expected) {
    const {done, value} = await incoming.next();
    assert.ok(!done, `Extension exited before ${expected}: ${stderr}`);
    assert.ifError(value.error);
    assert.equal(value.method ?? value.id, expected);
    if (value.method?.startsWith('session.')) assert.equal(value.params.sessionId, sessionId);
    return value;
  }
  async function answer(method, result) {
    const {id, params} = await next(method);
    send({id, result});
    return params;
  }
  function event(type, data) {
    send({method: 'session.event', params: {sessionId, event: {type, data, id: randomUUID(), ephemeral: true}}});
  }
  async function history() {
    for (const first of [true, false]) {
      const params = await answer('session.eventLog.read', {
        events: [{id: first ? 'r' : 'p', type: first ? 'assistant.message' : 'user.message',
          data: {content: first ? 'SDK reply' : 'SDK prompt'}}],
        hasMore: first, cursor: first ? 'older' : 'start', cursorStatus: 'ok'
      });
      assert.equal(params.direction, 'backward');
      assert.ok(params.max >= 1 && params.max <= 256);
      assert.equal(params.cursor, first ? undefined : 'older');
    }
  }
  async function open(panel) {
    send({id: 'open', method: 'canvas.open', params: {...ctx, instanceId: panel}});
    await history();
    const {result} = await next('open');
    assert.equal(new URL(result.url).hostname, '127.0.0.1');
    assert.match(await (await fetch(result.url)).text(), /SDK prompt.*SDK reply/);
    return {...ctx, instanceId: panel, ...result};
  }
  async function close(panel) {
    send({id: 'close', method: 'canvas.close', params: {...ctx, instanceId: panel.instanceId}});
    await next('close');
    await assert.rejects(fetch(panel.url));
  }
  // A command round trip fences earlier notifications without timing guesses.
  async function command(args) {
    const requestId = randomUUID();
    event('command.execute', {requestId, commandName: 'faros-trail', command: `/faros-trail ${args}`, args});
    if (!args) await history();
    const {message, ephemeral} = await answer('session.log', {});
    assert.equal(ephemeral, true);
    assert.deepEqual(await answer('session.commands.handlePendingCommand', {}), {sessionId, requestId});
    return message;
  }

  await answer('connect', {protocolVersion: 4});
  const {id, params} = await next('session.resume');
  assert.deepEqual(params.canvases.definitions.map(canvas => canvas.id), [ctx.canvasId]);
  assert.equal(params.canvases.definitions[0].actions, undefined);
  assert.deepEqual(params.interaction.commands.map(command => command.name), ['faros-trail']);
  const resume = result => send({id, result: {sessionId, ...result}});
  const capabilities = canvases => event('capabilities.changed', {ui: {canvases}});
  return {resume, next, answer, send, capabilities, open, close, command};
}

test('installed SDK eagerly requests one native panel and respects manual close', options, async t => {
  const host = await peer(t);
  host.resume(renderer);
  await host.answer('session.metadata.snapshot', local);
  host.capabilities(true);
  await host.answer('session.canvas.listOpen', {openCanvases: []});
  const {id, params} = await host.next('session.canvas.open');
  assert.deepEqual(params, {sessionId, canvasId: ctx.canvasId, instanceId});
  const panel = await host.open(instanceId);
  host.send({id, result: panel});
  await host.close(panel);
  host.capabilities(false);
  host.capabilities(true);
  assert.match(await host.command('help'), /^Use \/faros-trail/);
});

test('installed SDK stays idle without a renderer and serves a private CLI view on request', options, async t => {
  const host = await peer(t);
  host.resume({});
  host.capabilities(false);
  const url = new URL((await host.command('')).split(' ').at(-1));
  assert.equal(url.hostname, '127.0.0.1');
  assert.match(await (await fetch(url)).text(), /SDK prompt.*SDK reply/);
  await host.command('close');
  await assert.rejects(fetch(url));
});

test('installed SDK handles a late renderer and a refused auto-open without breaking explicit opens', options, async t => {
  const host = await peer(t);
  host.resume({capabilities: {ui: {canvases: false}}});
  await host.command('help');
  host.capabilities(true);
  host.capabilities(true);
  await host.answer('session.metadata.snapshot', local);
  await host.answer('session.canvas.listOpen', {openCanvases: []});
  const {id} = await host.next('session.canvas.open');
  host.send({id, error: {code: -32601, message: 'private refusal'}});
  host.capabilities(true);
  await host.close(await host.open('manual'));
});

test('installed SDK rehydrates a retained panel even before join completes', options, async t => {
  const host = await peer(t);
  const panel = await host.open('retained');
  host.resume(renderer);
  host.capabilities(true);
  await host.close(panel);
});

test('installed SDK never takes over another open trail or reopens one closed during startup', options, async t => {
  const host = await peer(t);
  host.resume(renderer);
  await host.answer('session.metadata.snapshot', local);
  const {id} = await host.next('session.canvas.listOpen');
  await host.close(await host.open('manual'));
  host.send({id, result: {openCanvases: []}});
  host.capabilities(true);
  await host.command('help');
});

for (const scenario of ['remote session', 'retained trail', 'missing metadata RPC', 'refused list RPC']) {
  test(`installed SDK skips automatic opening: ${scenario}`, options, async t => {
    const host = await peer(t);
    host.resume(renderer);
    if (scenario === 'missing metadata RPC') {
      const {id} = await host.next('session.metadata.snapshot');
      host.send({id, error: {code: -32601, message: 'missing method'}});
      await host.close(await host.open('manual'));
    } else {
      await host.answer('session.metadata.snapshot', {...local, isRemote: scenario === 'remote session'});
      if (scenario === 'retained trail') {
        await host.answer('session.canvas.listOpen', {openCanvases: [{...ctx, instanceId: 'previous'}]});
      } else if (scenario === 'refused list RPC') {
        const {id} = await host.next('session.canvas.listOpen');
        host.send({id, error: {code: -32000, message: 'denied'}});
      }
    }
    host.capabilities(true);
    await host.command('help');
  });
}
