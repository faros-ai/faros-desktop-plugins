import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {lstat, open, opendir} from 'node:fs/promises';
import {homedir} from 'node:os';
import {isAbsolute, join} from 'node:path';
import {buildTrail, classifyTool, testOutcome} from '../shared/trail.mjs';
import {codexTurn, codexWindow} from './messages.mjs';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const maxBytes = 8 * 1024 * 1024;

// Inspect directory entries only. Do not open neighbouring threads, even in
// the same worktree, or choose one by its modification time.
async function locate(root, id) {
  if (!(await lstat(root)).isDirectory()) return;
  const pending = [{dir: root, depth: 0}];
  let result;
  let inspected = 0;
  while (pending.length) {
    const {dir, depth} = pending.pop();
    for await (const entry of await opendir(dir)) {
      if (++inspected > 100000) return;
      if (entry.isDirectory() && depth < 3 && (depth === 0 ? /^\d{4}$/ : /^\d{2}$/).test(entry.name)) {
        pending.push({dir: join(dir, entry.name), depth: depth + 1});
      } else if (entry.isFile() && entry.name.startsWith('rollout-') && entry.name.endsWith(`-${id}.jsonl`)) {
        if (result) return;
        result = join(dir, entry.name);
      }
    }
  }
  return result;
}

async function chunk(file, offset, length) {
  const buffer = Buffer.alloc(length);
  const {bytesRead} = await file.read(buffer, 0, length, offset);
  if (bytesRead !== length) throw new Error('Incomplete rollout read');
  return buffer;
}

async function readRollout(path, id) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size) return;
    const head = await chunk(file, 0, Math.min(stat.size, 1024 * 1024));
    const newline = head.indexOf(10);
    if (newline < 0 && head.length < stat.size) return;
    const first = JSON.parse(head.subarray(0, newline < 0 ? head.length : newline).toString('utf8'));
    const meta = first?.payload;
    if (first?.type !== 'session_meta' || meta?.id !== id || meta.source?.subagent || meta.source === 'subagent' ||
        meta.parent_thread_id || meta.parentThreadId || meta.agent_role === 'approval_review') return;
    const offset = Math.max(0, stat.size - maxBytes);
    const bytes = await chunk(file, offset, stat.size - offset);
    const {records, partial} = codexWindow(bytes.toString('utf8'));
    const after = await file.stat();
    if (after.size < stat.size || (after.size === stat.size && after.mtimeMs !== stat.mtimeMs)) return;
    // Bind optional inspection to the original header and snapshot window
    // without writing a message, transcript path or file name to the report.
    const header = offset ? newline + 1 : 0;
    const digest = createHash('sha256').update(head.subarray(0, header)).update(bytes).digest('hex');
    const inspection = {header, offset, end: stat.size, digest};
    return {records, meta, inspection, partial: partial || !!offset || after.size !== stat.size};
  } finally {
    await file.close();
  }
}

function usageFrom(records, id) {
  const deltas = [];
  const receipts = new Map();
  let previous;
  const usage = {};
  for (const {type, payload} of records) {
    if (type === 'token_usage_record' && payload.thread_id === id && payload.response_id && payload.usage) {
      receipts.set(payload.response_id, payload.usage);
    }
    if (type !== 'event_msg' || payload.type !== 'token_count' || !payload.info) continue;
    const {model_context_window: window, last_token_usage: last, total_token_usage: totals} = payload.info;
    if (Number.isSafeInteger(window) && window > 0) usage.contextWindow = window;
    if (!last) continue;
    const cumulative = totals && [totals.input_tokens, totals.output_tokens].every(n => Number.isSafeInteger(n) && n >= 0)
      ? `${totals.input_tokens}:${totals.output_tokens}` : undefined;
    if (cumulative && cumulative === previous) continue;
    previous = cumulative;
    deltas.push(last);
  }
  // These two series report the same calls. token_count lacks response IDs,
  // so summing or timestamp-joining them would double-count some requests.
  const rows = deltas.length ? deltas : [...receipts.values()];
  for (const [field, key] of [['input_tokens', 'inputTokens'], ['output_tokens', 'outputTokens'], ['total_tokens', 'totalTokens']]) {
    if (rows.length && rows.every(row => Number.isSafeInteger(row[field]) && row[field] >= 0)) {
      usage[key] = rows.reduce((sum, row) => sum + row[field], 0);
    }
  }
  return usage;
}

function complete(call, item, seq) {
  if (!call) return;
  let output = item.output ?? item.aggregated_output;
  if (call.shell && typeof output === 'string' && output.startsWith('{')) {
    try {
      const result = JSON.parse(output);
      if (typeof result.output === 'string') output = result;
    } catch (error) {
      // A normal tool may print a non-JSON string starting with a brace.
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  const body = typeof output === 'string' ? output : output?.output;
  const header = call.shell && typeof body === 'string' ? body.slice(0, 512).split(/^Output:/m)[0] : '';
  const exit = header.match(/^(?:Chunk ID: [^\n]+\n)?(?:Wall time: [^\n]+\n)?Process exited with code (-?\d+)(?:\s|$)/);
  const code = item.exit_code ?? output?.exit_code ?? output?.metadata?.exit_code ?? (exit && Number(exit[1]));
  if (Number.isSafeInteger(code)) call.exitCode = code;
  call.endSeq = seq;
  if (['errored', 'failed'].includes(item.status) || item.success === false || output?.isError === true || call.exitCode) {
    call.outcome = 'failed';
  } else if (call.outcome !== 'failed') {
    const evidence = call.test && testOutcome(body);
    if (evidence) call.outcome = evidence;
    else if (!call.outcome && ['completed', 'success'].includes(item.status)) call.outcome = 'completed';
  }
}

function project({records, meta, partial, inspection}, mac) {
  let first = 0;
  if (meta.forked_from_id) {
    // A fork can contain its parent's entire rollout, including settings and
    // counters. Only settings naming this thread establish the new boundary.
    first = records.findIndex(({type, payload}) =>
      type === 'event_msg' && payload.type === 'thread_settings_applied' && payload.thread_id === meta.id);
    if (first < 0) return;
    records = records.slice(first);
  }
  const events = [];
  const pending = new Map();
  const children = new Map();
  let cwd = meta.cwd;
  const turns = records.map(record => codexTurn(record)?.kind);
  const canonical = new Set(turns.filter((kind, i) => kind && records[i].type === 'response_item'));
  for (const [seq, {type, payload: p, timestamp: at}] of records.entries()) {
    if (type === 'session_meta' && p.id !== meta.id) return;
    if (type === 'turn_context' && typeof p.cwd === 'string') cwd = p.cwd;
    if (type === 'compacted' || (type === 'event_msg' && p.type === 'context_compacted')) {
      if (p.replacement_history) partial = true;
      if (type !== 'event_msg' || records[seq - 1]?.type !== 'compacted') events.push({kind: 'compact', seq, at});
      continue;
    }
    if (type === 'event_msg' && p.type === 'error') events.push({kind: 'error', seq, at});
    if (type === 'event_msg' && p.type === 'sub_agent_activity') {
      const id = p.agent_thread_id;
      if (!uuid.test(id) || id === meta.id || id === meta.forked_from_id || p.agent_role === 'approval_review') continue;
      if (p.kind === 'started') children.set(id, {kind: 'subagent', seq, at});
      if (p.kind === 'completed' && children.has(id)) {
        events.push({...children.get(id), endSeq: seq});
        children.delete(id);
      }
    }
    if (type === 'event_msg' && p.type === 'exec_command_end') complete(pending.get(p.call_id), p, seq);
    if (type === 'event_msg' && p.type === 'item_completed' && p.item) {
      complete(pending.get(p.item.call_id ?? p.item.id), p.item, seq);
    }
    const kind = turns[seq];
    if (kind && (type === 'response_item' || !canonical.has(kind))) events.push({kind, seq, at});
    if (type !== 'response_item') continue;
    if (['function_call', 'custom_tool_call', 'tool_call', 'local_shell_call', 'web_search_call'].includes(p.type)) {
      let args = p.arguments ?? p.input ?? p.action;
      if (typeof args === 'string' && args.trimStart().startsWith('{')) {
        try {
          args = JSON.parse(args);
        } catch {
          partial = true;
        }
      }
      const name = p.type === 'web_search_call' ? 'web_search' : p.type === 'local_shell_call' ? 'shell' : p.name;
      const shell = ['exec_command', 'shell_command', 'shell'].includes(name);
      const input = shell && args && typeof args === 'object' ? {cwd, ...args} : args;
      const call = {...classifyTool(name, input), at, seq, shell};
      events.push(call);
      if (p.call_id) pending.set(p.call_id, call);
    } else if (['function_call_output', 'custom_tool_call_output', 'local_shell_call_output', 'tool_call_output'].includes(p.type)) {
      complete(pending.get(p.call_id), p, seq);
      pending.delete(p.call_id);
    }
  }
  events.sort((a, b) => a.seq - b.seq);
  const trail = buildTrail({provider: 'codex', externalId: meta.id, mac, events, partial, usage: usageFrom(records, meta.id)});
  if (trail.events.some(row => row.kind === 'prompt' || row.kind === 'reply')) trail.inspection = {...inspection, first};
  return trail;
}

export async function readCurrent(env, mac) {
  const id = env.CODEX_THREAD_ID;
  const home = env.CODEX_HOME ?? join(homedir(), '.codex');
  const unavailable = () => buildTrail({provider: 'codex', events: [], mac, unavailable: true});
  if (!uuid.test(id) || !isAbsolute(home)) return unavailable();
  let rollout;
  try {
    const file = await locate(join(home, 'sessions'), id);
    if (file) rollout = await readRollout(file, id);
  } catch (error) {
    if (!(error instanceof SyntaxError) && !['ENOENT', 'ENOTDIR', 'EPERM', 'EACCES', 'ELOOP'].includes(error.code)) throw error;
  }
  return rollout ? project(rollout, mac) ?? unavailable() : unavailable();
}
