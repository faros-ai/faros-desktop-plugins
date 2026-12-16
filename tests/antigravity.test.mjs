import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parseAntigravity} from '../dist/antigravity/faros-trail/parser.mjs';
import {buildTrail, classifyTool, testOutcome} from '../dist/antigravity/faros-trail/shared/trail.mjs';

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
