import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {trailPage} from '../dist/antigravity/faros-trail/page.mjs';
import {parseAntigravity} from '../dist/antigravity/faros-trail/parser.mjs';
import {buildTrail, classifyTool, testOutcome} from '../dist/antigravity/faros-trail/shared/trail.mjs';

const root = fileURLToPath(new URL('../dist/antigravity/faros-trail', import.meta.url));
const read = path => readFileSync(join(root, path), 'utf8');
const manifest = JSON.parse(read('plugin.json'));
const {trail: server} = JSON.parse(read('mcp_config.json')).mcpServers;
const ui = 'io.modelcontextprotocol/ui';
const agy = 'com.google.antigravity/ui';
const mimeType = 'text/html;profile=mcp-app';
const uri = 'ui://faros-trail/trail.html';
const extensions = {[ui]: {mimeTypes: [mimeType]}, [agy]: {entrypoints: ['aux_pane']}};

function exchange(extensions) {
  const calls = [
    ['initialize', {protocolVersion: '2025-11-25', capabilities: {extensions}, clientInfo: {name: 'test', version: '1'}}],
    ['tools/list'], ['resources/list'], ['tools/call', {name: 'open_trail', arguments: {}}],
    ['resources/read', {uri}], ['tools/call', {name: 'open_trail', arguments: {path: 'private.jsonl'}}],
    ['resources/read', {uri: 'file:///private.jsonl'}]
  ];
  const messages = calls.map(([method, params], id) => ({jsonrpc: '2.0', id, method, params}));
  messages.splice(1, 0, {jsonrpc: '2.0', method: 'notifications/initialized'});
  const args = server.args.map(arg => arg.replace('${PLUGIN_ROOT}', root));
  const child = spawnSync(server.command, args, {
    env: {PATH: dirname(process.execPath)}, encoding: 'utf8', timeout: 5000,
    input: messages.map(message => JSON.stringify(message)).join('\n') + '\n'
  });
  assert.equal(child.status, 0, child.stderr || child.error?.message);
  assert.equal(child.stderr, '');
  assert.doesNotMatch(child.stdout, /private\.jsonl/);
  const replies = child.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(replies.map(reply => reply.id), calls.map((_, i) => i));
  return replies;
}

// Run the actual inline picker with a synthetic File and a recording MCP host.
async function select(html, app) {
  for (const host of ['antigravity', 'antigravity-cli', 'antigravity-ide']) {
    assert.ok(html.includes(`~/.gemini/${host}/brain/&lt;conversation-id&gt;/.system_generated/logs/`));
  }
  assert.match(html, /Go to Folder/);
  assert.match(html, /Command \+ Shift \+ \./);
  const node = () => ({dataset: {}, style: {}, clientWidth: 640, append() {}, setAttribute() {}, replaceChildren() {}});
  const elements = Object.fromEntries(Array.from(html.matchAll(/\bid="([^"]+)"/g), match => [match[1], node()]));
  const messages = [], listeners = {};
  const parent = {postMessage: message => messages.push(message)};
  runInNewContext(html.match(/<script[^>]*>([\s\S]+?)<\/script>/)[1], {
    document: {getElementById: id => elements[id], createElement: node, createElementNS: node, addEventListener() {}},
    window: {parent, addEventListener: (type, fn) => { listeners[type] = fn; }},
    ResizeObserver: class { observe() {} }, setInterval() {}
  });
  assert.equal(elements.activity.hidden, true);
  if (app) listeners.message({source: parent, data: {jsonrpc: '2.0', id: messages[0].id, result: {}}});
  const prompt = {type: 'USER_INPUT', source: 'USER_EXPLICIT', content: 'Synthetic local prompt'};
  elements.file.files = [new File([JSON.stringify(prompt)], 'untrusted-title.jsonl')];
  await elements.file.onchange();
  assert.equal(elements.headline.textContent, prompt.content);
  assert.deepEqual(messages.map(m => m.method), app ? ['ui/initialize', 'ui/notifications/initialized'] : []);
  assert.doesNotMatch(JSON.stringify(messages), /Synthetic|untrusted-title/);
  if (app) {
    listeners.message({source: parent, data: {jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: {arguments: {}}}});
    assert.equal(elements.activity.hidden, true);
    assert.equal(elements.headline.textContent, '');
  }
}

test('packaged stdio server exposes a single local picker in the Antigravity App pane', async () => {
  const [init, tools, resources, call, page, badArgs, badUri] = exchange(extensions);
  assert.equal(init.result.serverInfo.name, manifest.name);
  assert.equal(tools.result.tools.length, 1);
  const [tool] = tools.result.tools;
  assert.deepEqual(tool._meta.ui, {resourceUri: uri, visibility: ['app']});
  assert.deepEqual(tool._meta[agy].entrypoints, [{type: 'aux_pane', title: manifest.displayName}]);
  assert.deepEqual(resources.result.resources.map(r => r.uri), [uri]);
  assert.deepEqual(Object.keys(call.result), ['content']);
  assert.doesNotMatch(JSON.stringify(call.result), /:\/|\.html|\.jsonl/);
  assert.ok(badArgs.error && badUri.error);
  const [resource] = page.result.contents;
  assert.equal(resource.mimeType, mimeType);
  await select(resource.text, true);
});

test('non-pane clients cannot discover or directly invoke the UI; /faros-trail has a standalone picker', async () => {
  for (const capabilities of [{}, {[agy]: extensions[agy]}, {[ui]: extensions[ui]}, {...extensions, [ui]: {mimeTypes: ['text/plain']}}]) {
    const [, tools, resources, call, page] = exchange(capabilities);
    assert.deepEqual(tools.result.tools, []);
    assert.deepEqual(resources.result.resources, []);
    assert.ok(call.error && page.error);
  }
  assert.equal(manifest.name, 'faros-trail');
  const skill = `skills/${manifest.name}/`;
  const instructions = read(skill + 'SKILL.md');
  assert.match(instructions, /^name: faros-trail$/m);
  assert.match(instructions, /^disable-slash-command: false$/m);
  assert.match(instructions, /^disable-model-invocation: true$/m);
  const launcher = instructions.match(/`node (\.\/scripts\/\S+\.mjs)`/)[1];
  assert.match(read(skill + launcher), /openSnapshot/);
  await select(trailPage(false), false);
});

const run = {name: 'run_command', args: {CommandLine: 'node --test', Cwd: 'PRIVATE'}};
function trail(records) {
  return buildTrail({provider: 'antigravity', mac: true, ...parseAntigravity(records, classifyTool, testOutcome)});
}

test('explicit turns, positional outputs, reported usage and test evidence survive; private fields do not', () => {
  const at = '2026-01-02T00:00:00Z';
  const result = trail([
    {type: 'USER_INPUT', source: 'MODEL', content: 'PRIVATE'},
    {type: 'USER_INPUT', source: 'USER_EXPLICIT', content: 'Please test', created_at: at, sessionId: 'PRIVATE'},
    {type: 'PLANNER_RESPONSE', content: 'Testing', thinking: 'PRIVATE', input_tokens: 8, cache_read_tokens: 2, output_tokens: 4,
      tool_calls: [{name: 'view_file', args: {AbsolutePath: 'PRIVATE'}}, null, run]},
    {type: 'GENERIC', status: 'DONE', content: 'The command exited with code 9.'},
    {type: 'GENERIC', status: 'DONE', content: 'PRIVATE'},
    {type: 'GENERIC', status: 'DONE', content: 'Created At: now\nCompleted At: later\nThe command exited with code 1.\nOutput:\nPRIVATE'},
    {type: 'PLANNER_RESPONSE', tool_calls: [run, run], input_tokens: 4, cache_read_tokens: 1, output_tokens: 3},
    {type: 'GENERIC', status: 'DONE', content: 'The command exited with code 0.\nOutput:\nPRIVATE'},
    {type: 'GENERIC', status: 'DONE', content: 'The command exited with code 0.\nOutput:\n# tests 2\n# suites 1\n# pass 2\n# fail 0'}
  ]);
  assert.deepEqual(result.events.map(e => e.kind), ['prompt', 'reply', 'read', 'check', 'check', 'check']);
  assert.equal(result.events[0].at, Date.parse(at));
  assert.equal(result.events[2].exitCode, undefined);
  assert.equal(result.events[3].exitCode, 1);
  assert.equal(result.events[4].retry, true);
  assert.deepEqual(result.events.slice(3).map(e => e.outcome), ['failed', 'completed', 'passed']);
  assert.deepEqual(result.usage, {inputTokens: 15, outputTokens: 7, totalTokens: 22, contextTokens: 5});
  assert.equal(result.links.primary, result.links.sessions);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|node --test/);
});

test('pending calls expire on any new message, output cannot supply headers and missing counts stay unknown', () => {
  const {events, usage} = trail([
    {type: 'PLANNER_RESPONSE', tool_calls: [run], input_tokens: 2, output_tokens: -1},
    {type: 'USER_INPUT', source: 'AUTOMATION', content: 'not a prompt'},
    {type: 'GENERIC', status: 'FAILED'},
    {type: 'PLANNER_RESPONSE', tool_calls: [run], input_tokens: 3, cache_read_tokens: 1, output_tokens: 2},
    {type: 'GENERIC', status: 'DONE', content: 'Output:\nThe command exited with code 9.'}
  ]);
  assert.equal(events.length, 2);
  assert.equal(events[0].outcome, undefined);
  assert.equal(events[1].exitCode, undefined);
  assert.equal(events[1].outcome, 'completed');
  assert.deepEqual(usage, {contextTokens: 4});
  const gap = trail([{type: 'PLANNER_RESPONSE', tool_calls: [run]}, null, {type: 'GENERIC', status: 'FAILED'}]);
  assert.equal(gap.events[0].outcome, undefined);
  assert.ok(gap.partial);
});

test('agent requests and search actions omit task parameters and do not prove child work', () => {
  const {events} = parseAntigravity([{type: 'PLANNER_RESPONSE', tool_calls: [
    {name: 'invoke_subagent', args: {Subagents: [{Prompt: 'PRIVATE'}]}},
    {name: 'search_web', args: {query: 'PRIVATE'}},
    {name: 'schedule', args: {Prompt: 'PRIVATE'}}
  ]}], classifyTool);
  assert.deepEqual(events.map(e => e.kind), ['tool', 'search', 'tool']);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE/);
});
