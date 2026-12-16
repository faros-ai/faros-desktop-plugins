import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {trailPage} from '../dist/antigravity/faros-trail/page.mjs';

const ui = 'io.modelcontextprotocol/ui';
const agy = 'com.google.antigravity/ui';
const mimeType = 'text/html;profile=mcp-app';
const apps = {[ui]: {mimeTypes: [mimeType]}};
const panes = {...apps, [agy]: {entrypoints: ['aux_pane', 'global']}};
const thread = '22222222-2222-4222-8222-222222222222';
const trusted = {isTrusted: true};
const read = (host, path) => readFileSync(join('dist', host, 'faros-trail', path), 'utf8');

function exchange(host, extensions, modern = false) {
  const root = resolve('dist', host, 'faros-trail');
  const codex = host === 'codex';
  const config = JSON.parse(read(host, codex ? 'mcp.json' : 'mcp_config.json'));
  const {trail: server} = config.mcpServers;
  if (codex) assert.equal(server.type, 'stdio');
  const uri = `ui://faros-trail/${codex ? 'codex' : 'trail'}.html`;
  const calls = [
    modern ? ['server/discover'] : ['initialize', {protocolVersion: '2025-11-25', capabilities: {extensions}, clientInfo: {name: 'test', version: '1'}}],
    ['tools/list'], ['resources/list'], ['tools/call', {name: 'open_trail', arguments: {}}],
    ['resources/read', {uri}], ['tools/call', {name: 'open_trail', arguments: {path: 'private.jsonl', threadId: thread}}],
    ['resources/read', {uri: 'file:///private.jsonl'}], ['tools/list']
  ];
  const messages = calls.map(([method, params], id) => ({
    jsonrpc: '2.0', id, method, params: modern ? {...params, _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientInfo': {name: 'test', version: '1'},
      'io.modelcontextprotocol/clientCapabilities': id === calls.length - 1 ? {} : {extensions}
    }} : params
  }));
  if (!modern) messages.splice(1, 0, {jsonrpc: '2.0', method: 'notifications/initialized'});
  const args = server.args.map(arg => arg.replace('${PLUGIN_ROOT}', root));
  const child = spawnSync(server.command, args, {
    env: {PATH: dirname(process.execPath), CODEX_THREAD_ID: thread}, encoding: 'utf8', timeout: 5000,
    input: messages.map(message => JSON.stringify(message)).join('\n') + '\n'
  });
  assert.equal(child.status, 0, child.stderr || child.error?.message);
  assert.equal(child.stderr, '');
  assert.ok(!child.stdout.includes('private.jsonl') && !child.stdout.includes(thread));
  const replies = child.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(replies.map(reply => reply.id), calls.map((_, i) => i));
  return replies;
}

for (const [host, capabilities] of [['codex', apps], ['antigravity', panes]]) {
  test(`${host}: only the empty app-only tool launches a local picker over stdio`, () => {
    for (const modern of [false, true]) {
      const [init, tools, resources, call, page, badArgs, badUri, noUI] = exchange(host, capabilities, modern);
      const info = modern ? init.result._meta['io.modelcontextprotocol/serverInfo'] : init.result.serverInfo;
      assert.equal(info.version, JSON.parse(read(host, 'plugin.json')).version);
      assert.equal(tools.result.tools.length, 1);
      const [tool] = tools.result.tools;
      const [resource] = page.result.contents;
      assert.deepEqual(tool._meta.ui, {resourceUri: resource.uri, visibility: ['app']});
      if (host === 'codex') {
        assert.deepEqual(tool._meta['openai/ui'].entrypoints, [{type: 'thread'}]);
        assert.deepEqual(resource._meta['openai/ui'].availableDisplayModes, ['fullscreen']);
      } else {
        assert.deepEqual(tool._meta[agy].entrypoints.map(e => e.type), ['aux_pane', 'global']);
      }
      assert.deepEqual(resources.result.resources.map(r => r.uri), [resource.uri]);
      assert.equal(resource.mimeType, mimeType);
      assert.match(resource.text, /connect-src 'none'/);
      assert.ok(badArgs.error && badUri.error);
      assert.deepEqual(call.result.content, [{type: 'text', text: 'Choose a file privately in the Faros Trail pane.'}]);
      assert.deepEqual(Object.keys(call.result).sort(), modern ? ['content', 'resultType'] : ['content']);
      if (modern) assert.deepEqual(noUI.result.tools, []);
    }
  });
  test(`${host}: non-UI clients cannot discover or invoke the pane`, () => {
    const missing = [{}, {[agy]: panes[agy]}, {...capabilities, [ui]: {mimeTypes: ['text/plain']}}];
    if (host === 'antigravity') missing.push(apps);
    for (const capabilities of missing) {
      const [, tools, resources, call, page] = exchange(host, capabilities);
      assert.deepEqual(tools.result.tools, []);
      assert.deepEqual(resources.result.resources, []);
      assert.ok(call.error && page.error);
    }
  });
}

// Execute the packaged inline scripts with a synthetic File and a recording
// host. No real browser permission, transcript, process profile or model.
function mount(html, picker) {
  const element = () => ({
    dataset: {}, style: {}, clientWidth: 640, children: [], click() {}, setAttribute() {}, removeAttribute() {},
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; }
  });
  const elements = Object.fromEntries(Array.from(html.matchAll(/\bid="([^"]+)"/g), match => [match[1], element()]));
  const messages = [], listeners = new Map(), timers = new Map();
  const parent = {postMessage: message => messages.push(message)};
  function addEventListener(name, fn) {
    if (!listeners.has(name)) listeners.set(name, []);
    listeners.get(name).push(fn);
  }
  const document = {getElementById: id => elements[id], createElement: element, createElementNS: element, addEventListener};
  runInNewContext(html.match(/<script[^>]*>([\s\S]+?)<\/script>/)[1], {
    document, Blob, window: {parent, addEventListener, crypto: webcrypto, showOpenFilePicker: picker},
    ResizeObserver: class { observe() {} },
    setInterval(fn, ms) { timers.set(fn, ms); return fn; },
    clearInterval(fn) { timers.delete(fn); }
  });
  const fire = (name, event) => Promise.all((listeners.get(name) ?? []).map(fn => fn(event)));
  const post = data => fire('message', {source: parent, data: {jsonrpc: '2.0', ...data}});
  if (messages.length) post({id: messages[0].id, result: {hostContext: {toolInfo: {id: 'first'}}}});
  const choose = async file => {
    await elements.choose.onclick(trusted);
    if (file) {
      elements.file.files = [file];
      await elements.file.onchange(trusted);
    }
  };
  const visibility = hidden => {
    document.hidden = hidden;
    return fire('visibilitychange');
  };
  const tick = () => Promise.all([...timers.keys()].map(fn => fn()));
  assert.equal(elements.activity.hidden, true);
  return {elements, messages, post, fire, timers, choose, visibility, tick};
}

const content = records => records.map(row => JSON.stringify(row)).join('\n') + '\n';
const file = rows => new File([content(rows)], 'untrusted-title.jsonl');
const agyPrompt = text => ({type: 'USER_INPUT', source: 'USER_EXPLICIT', content: text});
const codexPrompt = text => ({type: 'response_item', payload: {role: 'user', type: 'message', content: text}});
const pageFor = (host, capabilities) => exchange(host, capabilities)[4].result.contents[0].text;

test('Antigravity picker still works in the standalone skill and the side pane with no host data bridge', async () => {
  const skill = 'skills/faros-trail/';
  const instructions = read('antigravity', skill + 'SKILL.md');
  assert.match(instructions, /^disable-slash-command: false$/m);
  assert.match(instructions, /^disable-model-invocation: true$/m);
  const launcher = instructions.match(/`node (\.\/scripts\/\S+\.mjs)`/)[1];
  assert.match(read('antigravity', skill + launcher), /openSnapshot/);
  for (const app of [false, true]) {
    const html = app ? pageFor('antigravity', panes) : trailPage(false);
    for (const source of ['antigravity', 'antigravity-cli', 'antigravity-ide']) {
      assert.ok(html.includes(`~/.gemini/${source}/brain/&lt;conversation-id&gt;/.system_generated/logs/`));
    }
    assert.match(html, /Go to Folder/);
    const {elements, choose, messages, post} = mount(html);
    await choose(file([agyPrompt('PRIVATE prompt')]));
    assert.match(elements['file-status'].textContent, /Snapshot only/);
    if (app) {
      assert.equal(elements.activity.dataset.compact, 'true');
      assert.doesNotMatch(elements.headline.textContent, /PRIVATE/);
      elements.layout.onclick();
    }
    assert.equal(elements.headline.textContent, 'PRIVATE prompt');
    assert.deepEqual(messages.map(m => m.method), app ? ['ui/initialize', 'ui/notifications/initialized'] : []);
    assert.doesNotMatch(JSON.stringify(messages), /PRIVATE|untrusted-title/);
    if (app) await post({method: 'ui/notifications/tool-input', params: {arguments: {}}});
    else elements['clear-file'].onclick();
    assert.equal(elements.activity.hidden, true);
    assert.equal(elements.headline.textContent, '');
  }
});

test('Codex pane rejects children and unbound forks, and projects only the selected fork without a session handoff', async () => {
  const {elements, choose, post, messages} = mount(pageFor('codex', apps));
  const meta = {type: 'session_meta', payload: {id: thread, forked_from_id: 'earlier'}};
  const prefix = [meta, codexPrompt('inherited')];
  await choose(file(prefix));
  assert.equal(elements.activity.hidden, true);
  await choose(file([{type: 'session_meta', payload: {id: thread, source: {subagent: {}}}}, codexPrompt('child')]));
  assert.equal(elements.activity.hidden, true);
  const usage = {input_tokens: 12, output_tokens: 2, total_tokens: 14};
  await choose(file([...prefix,
    {type: 'event_msg', payload: {type: 'thread_settings_applied', thread_id: thread}},
    codexPrompt('PRIVATE task'), {type: 'token_usage_record', payload: {response_id: 'r', thread_id: thread, usage}},
    {type: 'event_msg', payload: {type: 'token_count', info: {last_token_usage: usage}}},
    {type: 'response_item', payload: {role: 'assistant', type: 'message', phase: 'analysis', content: 'private analysis'}}
  ]));
  assert.equal(elements.totals.textContent, '1 prompt · 1 event');
  assert.match(elements.usage.textContent, /14 tokens/);
  assert.doesNotMatch(elements['last-event'].textContent, /PRIVATE|inherited/);
  assert.ok(elements.handoff.children.every(link => link.href === 'faros://dashboard'));
  elements.layout.onclick();
  assert.equal(elements.headline.textContent, 'PRIVATE task');
  await post({method: 'ui/notifications/host-context-changed', params: {toolInfo: {id: 'new'}}});
  assert.equal(elements.activity.hidden, true);
  assert.equal(elements.headline.textContent, '');
  assert.equal(elements.usage.textContent, '');
  assert.doesNotMatch(JSON.stringify(messages), /PRIVATE|inherited|untrusted-title/);
});

test('the selected handle refreshes only while visible, follows new prompts and stops on replacement', async () => {
  const rows = [agyPrompt('first')];
  let reads = 0;
  const {elements, choose, timers, tick, visibility, fire} = mount(pageFor('antigravity', panes),
    async () => [{getFile() { reads++; return file(rows); }}]);
  await elements.choose.onclick({isTrusted: false});
  assert.equal(reads, 0);
  await choose();
  assert.match(elements.timing.textContent, /Live/);
  assert.equal(reads, 1);
  await visibility(true);
  rows.push(agyPrompt('second'));
  await tick();
  assert.equal(reads, 1);
  assert.match(elements.timing.textContent, /Paused/);
  await visibility(false);
  elements.layout.onclick();
  assert.equal(elements.headline.textContent, 'second');
  elements.before.onclick();
  rows.push(agyPrompt('third'));
  await tick();
  assert.equal(elements.position.textContent, 'Prompt 1 of 3');
  assert.equal(elements.headline.textContent, 'first');
  elements.latest.onclick();
  assert.equal(elements.headline.textContent, 'third');
  rows[0] = agyPrompt('not this session');
  await tick();
  assert.equal(elements.activity.hidden, true);
  assert.match(elements['file-status'].textContent, /rewritten/);
  const last = reads;
  await tick();
  assert.equal(reads, last);
  await fire('pagehide');
  assert.equal(timers.size, 0);
});

test('a reused thread tab cannot be populated by a delayed file read; blocked live picker falls back to snapshot', async () => {
  const pending = Promise.withResolvers();
  let allowed = true;
  const {elements, choose, post, timers} = mount(pageFor('codex', apps), async () => {
    if (!allowed) throw new Error('PRIVATE policy refusal');
    return [{getFile: () => pending.promise}];
  });
  const rows = [{type: 'session_meta', payload: {id: thread}}, codexPrompt('PRIVATE prompt')];
  const first = choose();
  await new Promise(resolve => setImmediate(resolve));
  await post({method: 'ui/notifications/tool-input', params: {arguments: {threadId: thread}}});
  pending.resolve(file(rows));
  await first;
  assert.equal(elements.activity.hidden, true);
  allowed = false;
  await choose();
  assert.match(elements['file-status'].textContent, /Live access is unavailable/);
  await choose(file(rows));
  assert.equal(elements.activity.hidden, false);
  assert.match(elements['file-status'].textContent, /Snapshot only/);
  await post({method: 'ui/resource-teardown', id: 2});
  assert.equal(elements.activity.hidden, true);
  assert.equal(timers.size, 0);
});
