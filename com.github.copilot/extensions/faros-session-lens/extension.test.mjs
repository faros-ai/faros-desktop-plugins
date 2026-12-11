// Exercise the real extension/HTTP handler with a fake SDK and Faros boundary;
// no live Copilot session, daemon, browser or model is contacted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

let config;
const logs = [];
const fixtureSession = { id: "fixture-session", title: "Fixture session" };
let listCopilotSessions = async () => [fixtureSession];
globalThis.__farosSDKFixture = {
  createCanvas: value => value,
  CanvasError: Error,
  joinSession: async value => {
    config = value;
    return { log: async message => logs.push(message) };
  },
};
globalThis.__farosBoundaryFixture = {
  listCopilotSessions: (...args) => listCopilotSessions(...args),
};
const loader = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@github/copilot-sdk/extension') return { url: 'fixture:sdk', shortCircuit: true };
    if (specifier === './faros.mjs' && context.parentURL?.endsWith('/extension.mjs')) return { url: 'fixture:faros', shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'fixture:sdk') return { format: 'module', shortCircuit: true, source: 'export const {createCanvas, CanvasError, joinSession} = globalThis.__farosSDKFixture;' };
    if (url === 'fixture:faros') return { format: 'module', shortCircuit: true, source: 'const fixture = globalThis.__farosBoundaryFixture; export const listCopilotSessions = (...args) => fixture.listCopilotSessions(...args); export const openSessionInFaros = async () => { throw new Error("Unexpected external open"); };' };
    return next(url, context);
  },
});
await import('./extension.mjs');
loader.deregister();
delete globalThis.__farosSDKFixture;

async function assertUnavailable(url) {
  await assert.rejects(fetch(url, { signal: AbortSignal.timeout(1_000) }));
}

function endpoint(viewURL, pathname) {
  const url = new URL(viewURL);
  url.pathname = pathname;
  return url;
}

test('CLI opens the same protected view without a native canvas and closes it', async () => {
  const command = config.commands.find(c => c.name === 'faros');
  try {
    await command.handler({ args: 'unsupported' });
    assert.match(logs.at(-1), /Use \/faros/);
    await Promise.all([command.handler({ args: '' }), command.handler({ args: '' })]);
    const urls = logs.filter(x => x.startsWith('Open Faros Session Lens in your browser: ')).map(x => x.split('browser: ')[1]);
    assert.equal(urls.length, 2);
    assert.equal(urls[0], urls[1]);
    const url = new URL(urls[0]);
    assert.equal(url.hostname, '127.0.0.1');
    assert.ok(url.searchParams.get('cap'));
    const state = new URL(url); state.pathname = '/api/state';
    const response = await fetch(state);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).sessions[0].id, 'fixture-session');
    const forbidden = new URL(state); forbidden.search = '';
    assert.equal((await fetch(forbidden)).status, 403);
    assert.equal((await fetch(state, { headers: { Origin: 'https://untrusted.example' } })).status, 403);
    await command.handler({ args: 'close' });
    await assertUnavailable(state);
    await command.handler({ args: '' });
    const reopened = logs.at(-1).split('browser: ')[1];
    assert.notEqual(new URL(reopened).searchParams.get('cap'), url.searchParams.get('cap'));
    await config.hooks.onSessionEnd();
    await assertUnavailable(reopened);
  } finally { await config.hooks.onSessionEnd(); }
});

test('CLI close leaves a separately opened native canvas available', async () => {
  const command = config.commands[0];
  const canvas = config.canvases[0];
  try {
    const native = await canvas.open({ instanceId: 'native-fixture' });
    await command.handler({ args: '' });
    await command.handler({ args: 'close' });
    assert.equal((await fetch(native.url)).status, 200);
    await canvas.onClose({ instanceId: 'native-fixture' });
    await assertUnavailable(native.url);
  } finally { await config.hooks.onSessionEnd(); }
});

test('HTTP selection is validated against the requesting canvas', async () => {
  const canvas = config.canvases[0];
  let call = 0;
  listCopilotSessions = async () => [{
    id: ++call === 1 ? 'first-session' : 'second-session',
    title: 'Fixture session',
  }];
  try {
    const first = await canvas.open({ instanceId: 'first-native' });
    await canvas.open({ instanceId: 'second-native' });
    const response = await fetch(endpoint(first.url, '/api/select'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'first-session' }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).session.id, 'first-session');
  } finally {
    listCopilotSessions = async () => [fixtureSession];
    await config.hooks.onSessionEnd();
  }
});

test('closing during initial refresh does not finish opening or start polling', async () => {
  const canvas = config.canvases[0];
  let releaseRefresh;
  listCopilotSessions = () => new Promise((resolve) => {
    releaseRefresh = () => resolve([fixtureSession]);
  });
  try {
    const opening = canvas.open({ instanceId: 'closing-native' });
    while (!releaseRefresh) await new Promise((resolve) => setImmediate(resolve));
    await canvas.onClose({ instanceId: 'closing-native' });
    releaseRefresh();
    await assert.rejects(opening, { message: 'canvas_closed' });
  } finally {
    listCopilotSessions = async () => [fixtureSession];
    await config.hooks.onSessionEnd();
  }
});
