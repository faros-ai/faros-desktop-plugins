import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {get} from 'node:http';
import {registerHooks} from 'node:module';
import {test} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {copilotSource} from '../dist/copilot/faros-trail/com.github.copilot/extensions/faros-trail/source.mjs';
import {canvasStartup} from '../dist/copilot/faros-trail/com.github.copilot/extensions/faros-trail/startup.mjs';

function host(sessionId, history) {
  const listeners = new Set();
  const signals = new Map();
  const logs = [];
  return {
    sessionId, listeners, signals, logs,
    rpc: {eventLog: {read: async () => ({events: await history, hasMore: false, cursorStatus: 'ok', cursor: 'start'})}},
    on(type, fn) {
      if (fn) {
        signals.set(type, fn);
        return () => signals.delete(type);
      }
      listeners.add(type);
      return () => listeners.delete(type);
    },
    emit(event) {
      if (event.type === 'capabilities.changed') this.capabilities = {ui: {...this.capabilities?.ui, ...event.data.ui}};
      signals.get(event.type)?.(event);
      for (const fn of listeners) fn(event);
    },
    log: async (message, options) => logs.push({message, options})
  };
}

const user = (id, content) => ({type: 'user.message', id, data: {content}});
const cli = host('cli-session', [user('1', 'CLI fixture')]);
let registration;
globalThis.copilotFixture = {
  createCanvas: options => options,
  CanvasError: class extends Error {
    constructor(code, message) { super(message); this.code = code; }
  },
  joinSession: async options => { registration = options; return cli; }
};
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === '@microsoft/copilot-sdk/extension') return {url: 'fixture:sdk', shortCircuit: true};
    return next(name, context);
  },
  load(url, context, next) {
    if (url !== 'fixture:sdk') return next(url, context);
    return {format: 'module', shortCircuit: true, source: 'export const {createCanvas, CanvasError, joinSession} = globalThis.copilotFixture;'};
  }
});
await import('../dist/copilot/faros-trail/com.github.copilot/extensions/faros-trail/extension.mjs');
hooks.deregister();
delete globalThis.copilotFixture;
const [canvas] = registration.canvases.definitions;
const [command] = registration.interaction.commands;

function stream(url) {
  const endpoint = new URL(url);
  endpoint.pathname = '/events';
  return endpoint;
}

async function read(reader) {
  let text = '';
  while (!text.includes('\n\n')) {
    const {value, done} = await reader.read();
    assert.equal(done, false);
    text += value;
  }
  return JSON.parse(text.slice('data: '.length));
}

test('eager registration has no model actions; CLI and native capabilities are private and independent', async t => {
  assert.equal(existsSync(new URL('../dist/copilot/faros-trail/com.github.copilot/extensions/faros-trail/extension.json', import.meta.url)), false);
  const {open, onClose} = canvas;
  assert.equal(canvas.id, 'faros-trail');
  assert.equal(canvas.actions, undefined);
  assert.equal(registration.tools, undefined);
  assert.equal(command.name, 'faros-trail');
  const {handler} = command;
  const session = host('native-session', [user('1', 'native fixture')]);
  const ctx = {instanceId: 'one', session};
  t.after(() => Promise.all([onClose(ctx), handler({args: 'close'})]));
  await assert.rejects(open({...ctx, sessionId: 'other'}), {code: 'session_unavailable'});
  assert.throws(() => handler({sessionId: 'other', args: ''}), {code: 'session_unavailable'});
  assert.equal(cli.listeners.size, 0);
  assert.equal(cli.logs.length, 0);
  const [native, reopened] = await Promise.all([open(ctx), open(ctx)]);
  assert.equal(native.url, reopened.url);
  assert.equal(session.listeners.size, 1);
  assert.deepEqual(await Promise.all([handler({args: ''}), handler({args: ''})]), [undefined, undefined]);
  assert.equal(cli.logs.at(-2).message, cli.logs.at(-1).message);
  assert.ok(cli.logs.every(log => log.options.ephemeral));
  const url = new URL(cli.logs.at(-1).message.split(' ').at(-1));
  assert.equal(url.hostname, '127.0.0.1');
  assert.notEqual(url.search, new URL(native.url).search);
  const response = await fetch(url);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.match(await response.text(), /CLI fixture/);
  assert.equal((await fetch(url.origin)).status, 403);
  assert.equal((await fetch(url.origin + '/events')).status, 403);
  assert.equal((await fetch(stream(url), {headers: {Origin: 'https://untrusted.invalid'}})).status, 403);
  assert.equal((await fetch(url, {method: 'POST'})).status, 405);
  const wrongHost = await new Promise((resolve, reject) => {
    get(url, {headers: {Host: 'untrusted.invalid'}}, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(wrongHost, 403);
  await handler({args: 'close'});
  assert.equal(cli.listeners.size, 0);
  await assert.rejects(fetch(url));
  const nativeHtml = await (await fetch(native.url)).text();
  assert.match(nativeHtml, /native fixture/);
  assert.doesNotMatch(nativeHtml, /CLI fixture/);
  await onClose(ctx);
  assert.equal(session.listeners.size, 0);
  await assert.rejects(fetch(native.url));
});

const capability = canvases => ({type: 'capabilities.changed', data: {ui: {canvases}}});

function renderer() {
  const session = host('local', []);
  session.capabilities = {ui: {canvases: true}};
  session.requests = [];
  session.rpc.metadata = {snapshot: async () => ({sessionId: 'local', isRemote: false})};
  session.rpc.canvas = {
    listOpen: async () => ({openCanvases: []}),
    open: async params => session.requests.push(params)
  };
  return session;
}

test('a late renderer opens once, even after a detach mid-check', async () => {
  const session = renderer();
  delete session.capabilities;
  const pending = Promise.withResolvers();
  let checks = 0;
  session.rpc.metadata.snapshot = () => { checks++; return pending.promise; };
  await canvasStartup(canvas.id).start(session);
  session.emit(capability(false));
  session.emit({type: 'capabilities.changed', data: {ui: {elicitation: true}}});
  assert.equal(checks, 0);
  assert.deepEqual([...session.signals.keys()], ['session.shutdown', 'capabilities.changed']);
  session.emit(capability(true));
  session.emit(capability(true));
  session.emit(capability(false));
  pending.resolve({sessionId: 'local', isRemote: false});
  await setImmediate();
  assert.equal(checks, 1);
  assert.deepEqual(session.requests, []);
  session.emit(capability(true));
  await setImmediate();
  session.emit(capability(true));
  assert.deepEqual(session.requests, [{canvasId: 'faros-trail', instanceId: 'faros-trail-live'}]);
  assert.equal(session.signals.size, 0);
  assert.equal(session.listeners.size, 0);
  assert.equal(session.logs.length, 0);
});

test('shutdown while waiting drops the readiness listener and cannot launch a later canvas', async () => {
  const session = renderer();
  delete session.capabilities;
  await canvasStartup(canvas.id).start(session);
  session.emit({type: 'session.shutdown'});
  session.emit(capability(true));
  await setImmediate();
  assert.equal(session.signals.size, 0);
  assert.deepEqual(session.requests, []);
});

test('startup requires a local identity and authoritative, unoccupied canvas slot', async () => {
  for (const configure of [
    session => { delete session.rpc.metadata; },
    session => { delete session.rpc.canvas.listOpen; },
    session => { delete session.rpc.canvas.open; },
    session => { session.rpc.metadata.snapshot = async () => ({sessionId: 'local'}); },
    session => { session.rpc.metadata.snapshot = async () => ({sessionId: 'other', isRemote: false}); },
    session => { session.openCanvases = [{canvasId: canvas.id, instanceId: 'retained'}]; },
    session => { session.rpc.canvas.listOpen = async () => ({}); },
    session => { session.rpc.canvas.listOpen = async () => ({openCanvases: [{canvasId: 'other', instanceId: 'faros-trail-live'}]}); }
  ]) {
    const session = renderer();
    configure(session);
    await canvasStartup(canvas.id).start(session);
    assert.deepEqual(session.requests, []);
    assert.equal(session.signals.size, 0);
  }
});

test('shutdown, a manual panel or an identity change supersedes an in-flight startup check', async () => {
  for (const cancel of [
    session => session.emit({type: 'session.shutdown'}),
    session => { session.openCanvases = [{canvasId: canvas.id, instanceId: 'manual'}]; },
    session => { session.sessionId = 'changed'; }
  ]) {
    const session = renderer();
    session.rpc.canvas.listOpen = async () => {
      cancel(session);
      return {openCanvases: []};
    };
    await canvasStartup(canvas.id).start(session);
    session.emit(capability(true));
    assert.deepEqual(session.requests, []);
    assert.equal(session.signals.size, 0);
  }
});

test('stream-before-history merges by event ID, pushes changes once and shuts down', async t => {
  const delayed = Promise.withResolvers();
  const session = host('active', delayed.promise);
  const ctx = {instanceId: 'stream', session};
  t.after(() => canvas.onClose(ctx));
  const opening = canvas.open(ctx);
  session.emit(user('duplicate', 'Raced prompt'));
  session.emit({id: 'reply', type: 'assistant.message', data: {content: 'Live reply'}});
  delayed.resolve([user('first', 'First prompt'), user('duplicate', 'Older copy')]);
  const {url} = await opening;
  const response = await fetch(stream(url), {signal: AbortSignal.timeout(3000)});
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const first = await read(reader);
  assert.deepEqual(first.events.map(row => row.text), ['First prompt', 'Raced prompt', 'Live reply']);
  session.emit(user('next', 'Latest prompt'));
  session.emit(user('next', 'Duplicate'));
  const next = await read(reader);
  assert.equal(next.events.length, 4);
  assert.equal(next.events.at(-1).text, 'Latest prompt');
  session.emit({type: 'session.shutdown', data: {}});
  assert.equal(session.listeners.size, 0);
  await assert.rejects(fetch(url));
});

test('close during restoration cancels opening; unavailable history never falls back to another session', async () => {
  const ctx = {instanceId: 'rehydrated', session: host('pending', new Promise(() => {}))};
  const opening = canvas.open(ctx);
  await canvas.onClose(ctx);
  await assert.rejects(opening, {code: 'canvas_closed'});
  assert.equal(ctx.session.listeners.size, 0);
  const denied = host('blocked', []);
  denied.rpc.eventLog.read = async () => { throw new Error('private denial detail'); };
  const {url} = await canvas.open({...ctx, session: denied});
  try {
    const html = await (await fetch(url)).text();
    assert.match(html, /"unavailable":true/);
    assert.doesNotMatch(html, /private denial detail|CLI fixture/);
  } finally {
    await canvas.onClose({...ctx, session: denied});
  }
});

test('backward pages keep row order, rebase on expiry and continue across short pages', async () => {
  const source = copilotSource('root', true);
  const pages = [
    {events: [user('old', 'discarded')], cursor: 'expired', hasMore: true},
    {events: [user('3', 'three'), user('4', 'four')], cursor: 'back', hasMore: true, cursorStatus: 'expired'},
    {events: [], cursor: 'earlier', hasMore: true},
    {events: [user('1', 'one'), user('2', 'two')], cursor: 'end', hasMore: false}
  ];
  const requested = [];
  const reading = source.replay({read: async ({cursor}) => {
    requested.push(cursor);
    return pages.shift();
  }});
  source.add(user('4', 'live four'));
  source.add(user('5', 'five'));
  await reading;
  assert.deepEqual(requested, [undefined, 'expired', 'back', 'earlier']);
  const result = source.snapshot();
  assert.deepEqual(result.events.map(e => e.text), ['one', 'two', 'three', 'live four', 'five']);
  assert.equal(result.partial, true);
});

test('backfill has a hard RPC budget and retains available history on a stalled cursor or read failure', async () => {
  for (const failure of ['repeating', 'error', 'infinite']) {
    let reads = 0;
    const source = copilotSource('root', true);
    await source.replay({read: async ({max, direction}) => {
      reads++;
      if (failure === 'error' && reads === 2) throw new Error('denied');
      if (reads > 16 || direction !== 'backward' || max > 256) return null;
      return {events: [user(`p${reads}`, `page ${reads}`)], cursor: failure === 'repeating' ? 'stuck' : `c${reads}`, hasMore: true};
    }});
    assert.equal(reads, failure === 'infinite' ? 16 : 2);
    assert.equal(source.snapshot().events.at(-1).text, 'page 1');
    assert.ok(source.snapshot().partial);
  }
});

test('hosts without the bounded RPC stay live and never request an unbounded transcript', async t => {
  const session = host('legacy', []);
  delete session.rpc;
  let unbounded = false;
  session.getEvents = () => { unbounded = true; };
  const ctx = {instanceId: 'older-host', session};
  t.after(() => canvas.onClose(ctx));
  const {url} = await canvas.open(ctx);
  assert.equal(unbounded, false);
  assert.match(await (await fetch(url)).text(), /"unavailable":true/);
  session.emit(user('prompt', 'Live only'));
  const html = await (await fetch(url)).text();
  assert.match(html, /Live only/);
  assert.match(html, /"partial":true/);
  assert.match(html, /"unavailable":false/);
});

test('reusing a panel for a new session revokes the old view, even with overlapping opens and a late close', async t => {
  const first = {instanceId: 'panel', session: host('first', [user('p1', 'first fixture')])};
  const next = {instanceId: 'panel', session: host('next', [user('p2', 'second fixture')])};
  t.after(() => canvas.onClose(next));
  const old = await canvas.open(first);
  const [current, reopened] = await Promise.all([canvas.open(next), canvas.open(next)]);
  assert.equal(current.url, reopened.url);
  await canvas.onClose(first);
  await assert.rejects(fetch(old.url));
  assert.equal(first.session.listeners.size, 0);
  assert.equal(next.session.listeners.size, 1);
  const html = await (await fetch(current.url)).text();
  assert.match(html, /second fixture/);
  assert.doesNotMatch(html, /first fixture/);
});

test('ambiguous usage mirrors are not summed and directory changes break retry attribution', () => {
  const source = copilotSource('root', true);
  const data = {toolCallId: 'a', toolName: 'bash', arguments: {command: 'npm test'}};
  [
    {id: '1', type: 'assistant.usage', data: {apiCallId: 'request', inputTokens: 10, outputTokens: 3}},
    {id: '2', type: 'session.usage_record', data: {usage: {inputTokens: 10, outputTokens: 3}}},
    {id: '3', type: 'tool.execution_start', data},
    {id: '4', type: 'tool.execution_complete', data: {toolCallId: 'a', success: false}},
    {id: '5', type: 'session.context_changed', data: {cwd: '/another'}},
    {id: '6', type: 'tool.execution_start', data: {...data, toolCallId: 'b'}}
  ].forEach(source.add);
  const {events, usage} = source.snapshot();
  assert.deepEqual(usage, {inputTokens: 10, outputTokens: 3});
  assert.equal(events[1].retry, undefined);
});

test('only confirmed child work, receipts, context and matched results enter the projection', () => {
  const source = copilotSource('root', true);
  const usage = {apiCallId: 'same', inputTokens: 12, outputTokens: 0, cost: 89};
  const call = toolCallId => ({toolCallId, toolName: 'bash', arguments: {command: 'node --test private'}});
  const steps = [
    ['session.start', {sessionId: 'root'}], ['session.title_changed', {title: 'private'}],
    ['user.message', {content: 'private skill', source: 'skill-file'}],
    ['user.message', {content: 'private', isAutopilotContinuation: true}],
    ['user.message', {content: 'Test', transformedContent: 'private'}],
    ['subagent.started', {}, 'empty'], ['subagent.started', {}, 'child'],
    ['assistant.message', {content: 'private'}, 'child'], ['subagent.completed', {}, 'child'],
    ['tool.execution_start', call('a')],
    ['tool.execution_complete', {toolCallId: 'a', success: true, shellExecution: {exitCode: 1}}],
    ['tool.execution_start', call('b')],
    ['tool.execution_complete', {toolCallId: 'b', success: true, shellExecution: {exitCode: 0}, result: {content: 'private'}}],
    ['assistant.usage', usage], ['session.usage_record', {usage}],
    ['session.usage_info', {currentTokens: 0, tokenLimit: 8192}],
    ['session.compaction_complete', {success: true, summaryContent: 'private'}]
  ];
  steps.forEach(([type, data, agentId], i) => source.add({id: String(i), type, data, agentId}));
  const snapshot = source.snapshot();
  assert.deepEqual(snapshot.events.map(row => row.kind), ['prompt', 'subagent', 'check', 'check', 'compact']);
  const [, child, check] = snapshot.events;
  assert.ok(child.seq < child.endSeq && child.endSeq < check.seq);
  assert.equal(snapshot.events[2].outcome, 'failed');
  assert.equal(snapshot.events[3].retry, true);
  assert.equal(snapshot.events[3].outcome, 'completed');
  assert.deepEqual(snapshot.usage, {inputTokens: 12, outputTokens: 0, contextTokens: 0, contextWindow: 8192});
  assert.doesNotMatch(JSON.stringify(snapshot), /private|node --test|cost/);
  source.add({type: 'session.start', data: {sessionId: 'another'}});
  assert.equal(source.snapshot().unavailable, true);
  assert.deepEqual(source.snapshot().events, []);
});
