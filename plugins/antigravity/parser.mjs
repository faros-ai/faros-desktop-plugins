function antigravityExit(content) {
  if (typeof content !== 'string') return;
  // Only the run_command header is evidence, never a matching line in its output.
  for (const raw of content.slice(0, 1024).split('\n')) {
    const line = raw.trim();
    if (!line || /^(Created|Completed) At:/.test(line)) continue;
    const code = Number(/^The command exited with code (-?\d+)\.?$/.exec(line)?.[1]);
    if (Number.isSafeInteger(code)) return code;
    break;
  }
}

function antigravitySum(a, b) {
  if (Number.isSafeInteger(a) && a >= 0 && Number.isSafeInteger(b) && b >= 0 && Number.isSafeInteger(a + b)) {
    return a + b;
  }
}

export function parseAntigravity(records, classify = classifyTool,
  report = typeof testOutcome === 'function' ? testOutcome : undefined) {
  const events = [];
  let pending = [], next = 0, usage, partial = false, recognized = false;
  for (const step of records) {
    if (!step) {
      pending = [];
      partial = true;
      continue;
    }
    if (step?.type === 'GENERIC') {
      recognized = true;
      const call = pending[next++];
      if (!call) continue;
      const {event, command} = call;
      const code = command ? antigravityExit(step.content) : undefined;
      if (event.kind === 'check') event.endSeq = events.length - 1;
      if (code !== undefined) event.exitCode = code;
      if (code || step.status === 'FAILED' || step.status === 'ERROR') event.outcome = 'failed';
      else if (step.status === 'DONE' || (!step.status && code === 0)) {
        event.outcome = (event.test && report?.(step.content)) || 'completed';
      }
      continue;
    }
    if (step?.type !== 'USER_INPUT' && step?.type !== 'PLANNER_RESPONSE') continue;
    recognized = true;

    // There are no call IDs. Results are positional only until the next message.
    pending = [];
    next = 0;
    const at = typeof step.created_at === 'string' ? step.created_at : undefined;
    const text = typeof step.content === 'string' ? step.content.trim() : '';
    if (step.type === 'USER_INPUT') {
      if (step.source === 'USER_EXPLICIT' && text && text !== '/faros-trail') events.push({kind: 'prompt', text, at});
      continue;
    }
    if (text) events.push({kind: 'reply', text, at});

    // Request input excludes cache reads. Keep the latest context, but never sum incomplete counts.
    usage ??= {inputTokens: 0, outputTokens: 0};
    usage.contextTokens = antigravitySum(step.input_tokens, step.cache_read_tokens);
    usage.inputTokens = antigravitySum(usage.inputTokens, usage.contextTokens);
    usage.outputTokens = antigravitySum(usage.outputTokens, step.output_tokens);
    usage.totalTokens = antigravitySum(usage.inputTokens, usage.outputTokens);

    if (!Array.isArray(step.tool_calls)) continue;
    for (const call of step.tool_calls) {
      const name = typeof call?.name === 'string' ? call.name.trim() : '';
      if (!name) {
        pending.push(null);
        partial = true;
        continue;
      }
      // A request to spawn is not proof that a child did any work.
      const action = classify(name === 'search_web' ? 'web_search' : name, call.args);
      const event = {...action, at};
      events.push(event);
      pending.push({event, command: name === 'run_command'});
    }
  }
  return {events, usage, partial, unavailable: !recognized};
}
