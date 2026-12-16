// Same attribution, fork boundary and evidence rules in the tab and the skill.
export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function codexMeta(line) {
  const first = JSON.parse(line);
  const meta = first?.payload;
  if (first?.type !== 'session_meta' || typeof meta?.id !== 'string' || !uuid.test(meta.id) ||
      meta.source?.subagent || meta.source === 'subagent' || meta.parent_thread_id ||
      meta.parentThreadId || meta.agent_role === 'approval_review') return;
  return meta;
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

function complete(call, item, seq, testOutcome) {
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

export function projectCodex({records, meta, partial}, {classifyTool, codexTurn, testOutcome}) {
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
  const turns = records.map(codexTurn);
  const canonical = new Set(turns.filter((turn, i) => turn && records[i].type === 'response_item').map(turn => turn.kind));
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
    if (type === 'event_msg' && p.type === 'exec_command_end') complete(pending.get(p.call_id), p, seq, testOutcome);
    if (type === 'event_msg' && p.type === 'item_completed' && p.item) {
      complete(pending.get(p.item.call_id ?? p.item.id), p.item, seq, testOutcome);
    }
    const turn = turns[seq];
    if (turn && (type === 'response_item' || !canonical.has(turn.kind))) events.push({...turn, seq, at});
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
      complete(pending.get(p.call_id), p, seq, testOutcome);
      pending.delete(p.call_id);
    }
  }
  events.sort((a, b) => a.seq - b.seq);
  return {events, partial, usage: usageFrom(records, meta.id), first};
}
