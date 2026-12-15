import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {appendFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {readCurrent} from '../dist/codex/faros-trail/skills/faros-trail/scripts/rollout.mjs';
import {inspectCodex} from '../dist/codex/faros-trail/skills/faros-trail/scripts/messages.mjs';
import {renderPage} from '../dist/codex/faros-trail/skills/faros-trail/shared/html.mjs';
import {openSnapshot} from '../dist/codex/faros-trail/skills/faros-trail/shared/snapshot.mjs';

const id = '22222222-2222-4222-8222-222222222222';
const other = '11111111-1111-4111-8111-111111111111';
const msg = (type, fields = {}) => ({type: 'event_msg', payload: {type, ...fields}});
const item = (type, fields) => ({type: 'response_item', payload: {type, ...fields}});
const prompt = text => item('message', {role: 'user', content: [{type: 'input_text', text}]});
const meta = (id, extra = {}) => ({type: 'session_meta', payload: {id, cwd: '/private-project', ...extra}});
const usage = n => ({input_tokens: n, output_tokens: 0, total_tokens: n});
const receipt = (response_id, n) => ({type: 'token_usage_record', payload: {response_id, thread_id: id, usage: usage(n)}});

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'faros-codex-test-'));
  t.after(() => rm(home, {force: true, recursive: true}));
  const dir = join(home, 'sessions', '2026', '09', '07');
  await mkdir(dir, {recursive: true});
  const name = (id, time = '10-00-00') => join(dir, `rollout-2026-09-07T${time}-${id}.jsonl`);
  const write = (thread, records, time) => writeFile(name(thread, time), records.map(row => typeof row === 'string' ? row : JSON.stringify(row)).join('\n'));
  const file = async (thread = id) => new File([await readFile(name(thread))], 'selected.jsonl');
  return {home, name, write, file, read: (thread = id) => readCurrent({CODEX_HOME: home, CODEX_THREAD_ID: thread}, true)};
}

test('concurrent sessions in one project are bound by ID, not recency, and tool results by call_id', async t => {
  const f = await fixture(t);
  const call = call_id => item('function_call', {call_id, name: 'exec_command', arguments: '{"cmd":"node --test","workdir":"/private-project"}'});
  const output = (call_id, code, body) => item('function_call_output', {
    call_id, output: `Wall time: 1 seconds\nProcess exited with code ${code}\nOutput:\n${body}`
  });
  await f.write(id, [
    meta(id), prompt('<environment_context>hidden</environment_context>'), prompt('local prompt'),
    msg('user_message', {message: 'local prompt'}), call('a'), output('a', 1, 'private output'),
    item('custom_tool_call', {call_id: 'b', name: 'apply_patch', input: 'private diff'}),
    call('c'), output('c', 0, '# tests 4\n# suites 0\n# pass 4\n# fail 0\n'),
    call('d'), output('d', 0, 'private output'), {type: 'compacted', payload: {message: 'internal'}},
    msg('context_compacted'), msg('agent_message', {message: 'done'}), '{"type":'
  ]);
  await f.write(other, [meta(other), prompt('other prompt')]);
  const [one, two] = await Promise.all([f.read(), f.read(other)]);
  assert.deepEqual(one.events.map(event => event.kind), ['prompt', 'check', 'edit', 'check', 'check', 'compact', 'reply']);
  assert.equal(one.events[1].outcome, 'failed');
  assert.equal(one.events[3].outcome, 'passed');
  assert.equal(one.events[3].retryOf, one.events[1].seq);
  assert.equal(one.events[4].exitCode, 0);
  assert.equal(one.events[4].outcome, undefined);
  assert.equal((await inspectCodex(await f.file(other), two))[0].text, 'other prompt');
  assert.equal(await inspectCodex(await f.file(other), one), undefined);
  assert.equal(one.links.primary, `faros://dashboard?view=trail&provider=codex&external_id=${id}`);
  assert.ok(one.partial);
  assert.doesNotMatch(JSON.stringify(one), /hidden|private|other prompt|local prompt|internal|node --test/);
});

test('disk report holds only the event map, usage and handoff; private inspection verifies the captured bytes', async t => {
  const f = await fixture(t);
  await f.write(id, [
    meta(id), prompt('PROMPT_CANARY'), item('message', {role: 'assistant', phase: 'final_answer', content: 'REPLY_CANARY'}),
    item('function_call', {name: 'exec_command', call_id: 'a', arguments: '{"cmd":"npm test"}'}),
    item('function_call_output', {call_id: 'a', exit_code: 2, output: 'OUTPUT_CANARY'}),
    msg('token_count', {info: {last_token_usage: usage(30)}})
  ]);
  const trail = await f.read();
  const pickerSource = (await readFile('dist/codex/faros-trail/skills/faros-trail/scripts/messages.mjs', 'utf8')).replace(/^export /gm, '');
  await openSnapshot(renderPage(trail, {pickerSource}), async file => {
    const html = await readFile(file, 'utf8');
    assert.doesNotMatch(html, /CANARY|private-project|rollout-2026/);
    const saved = JSON.parse(html.match(/const initialTrail = (.*);/)[1]);
    assert.deepEqual(saved.events.map(e => e.kind), ['prompt', 'reply', 'check']);
    assert.equal(saved.events[2].outcome, 'failed');
    assert.equal(saved.usage.totalTokens, 30);
    assert.equal(saved.links.primary, `faros://dashboard?view=trail&provider=codex&external_id=${id}`);
    await appendFile(f.name(id), '\n' + JSON.stringify(prompt('LATER_CANARY')));
    const inspected = await inspectCodex(await f.file(), saved);
    assert.deepEqual(inspected.map(e => e.text), ['PROMPT_CANARY', 'REPLY_CANARY', undefined]);
    assert.doesNotMatch(renderPage({...saved, events: inspected}), /CANARY/);
    await f.write(id, [meta(id), prompt('X'.repeat(2000))]);
    assert.equal(await inspectCodex(await f.file(), saved), undefined);
  }, 0);
});

test('analysis, private context, injected user rows and non-user parts are not turns or inspectable text', async t => {
  const f = await fixture(t);
  await f.write(id, [
    meta(id), prompt('<system-reminder>INTERNAL</system-reminder>'), prompt('<codex_internal_context source="app">INTERNAL'),
    prompt('<goal_context>INTERNAL'), prompt('<user_shell_command>INTERNAL'), prompt('<skills_instructions>INTERNAL'),
    item('message', {role: 'user', content: 'INTERNAL', is_meta: true}),
    item('message', {role: 'user', content: [{type: 'input_text', text: 'INTERNAL'}, {type: 'input_text', text: 'My task'}],
      internal_chat_message_metadata_passthrough: {content_item_metadata: [{provenance: {type: 'harness'}}, {provenance: {type: 'user'}}]}}),
    item('message', {role: 'assistant', phase: 'analysis', content: 'INTERNAL'}),
    item('message', {role: 'assistant', channel: 'analysis', content: 'INTERNAL'}),
    item('message', {role: 'assistant', content: [{type: 'analysis_text', text: 'INTERNAL'}]}),
    msg('agent_message', {phase: 'thinking', message: 'INTERNAL'}),
    msg('agent_message', {phase: 'final_answer', message: 'My reply'})
  ]);
  const trail = await f.read();
  assert.deepEqual(trail.events.map(e => e.kind), ['prompt', 'reply']);
  const inspected = await inspectCodex(await f.file(), trail);
  assert.deepEqual(inspected.map(e => e.text), ['My task', 'My reply']);
});

test('wrong, ambiguous, child or symlink identities never expose a rollout', async t => {
  const f = await fixture(t);
  const blocked = async () => {
    const result = await f.read();
    assert.equal(result.unavailable, true);
    assert.deepEqual(result.events, []);
    assert.equal(result.links.primary, 'faros://dashboard');
  };
  await f.write(other, [meta(other), prompt('other')]);
  await symlink(f.name(other), f.name(id));
  await blocked();
  await rm(f.name(id));
  await f.write(id, [meta(other), prompt('wrong')]);
  await blocked();
  await f.write(id, [meta(id, {source: {subagent: {thread_spawn: {parent_thread_id: other}}}}), prompt('child')]);
  await blocked();
  await f.write(id, [meta(id), prompt('ambiguous')]);
  await f.write(id, [meta(id)], '10-00-01');
  await blocked();
  assert.ok((await f.read('../private')).unavailable);
});

test('fork settings gate inherited events and usage; token deltas and receipts never stack', async t => {
  const f = await fixture(t);
  const prefix = [
    meta(id, {forked_from_id: other}), meta(other), msg('thread_settings_applied', {thread_id: other}),
    prompt('parent'), msg('token_count', {info: {last_token_usage: usage(100)}})
  ];
  await f.write(id, prefix);
  assert.equal((await f.read()).unavailable, true);
  const report = msg('token_count', {info: {model_context_window: 12345, last_token_usage: usage(10), total_token_usage: usage(110)}});
  await f.write(id, [...prefix, msg('thread_settings_applied', {thread_id: id}), prompt('mine'), receipt('r1', 10), report, report]);
  const result = await f.read();
  assert.deepEqual((await inspectCodex(await f.file(), result)).map(e => e.text), ['mine']);
  assert.deepEqual(result.usage, {contextWindow: 12345, inputTokens: 10, outputTokens: 0, totalTokens: 10});
  await f.write(id, [meta(id), receipt('r', 25), receipt('r', 25), receipt('s', 5)]);
  assert.equal((await f.read()).usage.totalTokens, 30);
});

test('unconfirmed child launches and comments are not delegated work', async t => {
  const f = await fixture(t);
  const child = (kind, agent_thread_id) => msg('sub_agent_activity', {kind, agent_thread_id});
  await f.write(id, [
    meta(id), prompt('first'), child('started', other), child('completed', id),
    prompt('<subagent_notification>hidden'), child('started', 'not-an-id')
  ]);
  assert.deepEqual((await f.read()).events.map(e => e.kind), ['prompt']);
  await f.write(id, [meta(id), prompt('first'), child('started', other), child('completed', other)]);
  assert.deepEqual((await f.read()).events.map(e => e.kind), ['prompt', 'subagent']);
});

test('changed working directories, shell output text and the viewing skill do not fabricate events', async t => {
  const f = await fixture(t);
  const call = call_id => item('function_call', {name: 'exec_command', call_id, arguments: '{"cmd":"npm test"}'});
  await f.write(id, [
    meta(id), prompt('task'), call('a'),
    item('function_call_output', {call_id: 'a', output: '{"output":"failed","metadata":{"exit_code":2}}'}),
    {type: 'turn_context', payload: {cwd: '/different'}}, call('b'),
    item('function_call_output', {call_id: 'b', output: 'Output:\nProcess exited with code 1'}),
    prompt('$faros-trail:faros-trail')
  ]);
  const {events} = await f.read();
  assert.equal(events.length, 3);
  assert.equal(events[1].outcome, 'failed');
  assert.equal(events[2].retry, undefined);
  assert.equal(events[2].outcome, undefined);
});

test('local skill refuses an unrequested read and never emits a path or thread ID', async t => {
  const f = await fixture(t);
  assert.throws(() => execFileSync(process.execPath, ['dist/codex/faros-trail/skills/faros-trail/scripts/open.mjs'], {
    env: {HOME: f.home, CODEX_HOME: f.home, CODEX_THREAD_ID: id}, stdio: 'pipe'
  }), error => error.status === 2 && error.stderr.toString() === 'Explicit permission to read the current local thread is required.\n');
});
