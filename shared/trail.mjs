// Pure JS: also bundled into the Claude mod and the local file picker.
const trailKinds = new Set(['prompt', 'reply', 'read', 'search', 'edit', 'check', 'tool', 'compact', 'subagent', 'error']);
const trailProviders = new Set(['copilot', 'claude', 'codex', 'antigravity']);

export function classifyTool(name, input) {
  const tool = typeof name === 'string' ? name.toLowerCase().replace(/^functions\./, '') : '';
  if (/^(read|read_file|view|view_file|view_file_outline|list_dir|list_directory|ls)$/.test(tool)) return {kind: 'read'};
  if (/^(grep|glob|rg|search|search_files|grep_search|file_search|find_by_name|code_search|web_search)$/.test(tool)) return {kind: 'search'};
  if (/^(edit|multiedit|write|edit_file|write_file|create|apply_patch|write_to_file|replace_file_content|multi_replace_file_content|notebookedit)$/.test(tool)) return {kind: 'edit'};
  if (/^(run_tests|test)$/.test(tool)) return {kind: 'check', test: true};
  if (/^(lint|typecheck)$/.test(tool)) return {kind: 'check'};
  if (!/^(bash|shell|exec_command|shell_command|run_command|powershell)$/.test(tool)) return {kind: 'tool'};

  const command = input?.command ?? input?.cmd ?? input?.CommandLine;
  if (typeof command !== 'string' || command.length > 4096 || /[;&|`\n\r<>$]/.test(command)) return {kind: 'tool'};
  const line = command.trim();
  if (/^(cat|head|tail|ls|pwd|wc|stat|git (show|diff|status|log))(\s|$)/.test(line)) return {kind: 'read'};
  if (/^(rg|grep|find|fd|git grep)(\s|$)/.test(line)) return {kind: 'search'};
  const test = /^((npm|yarn|pnpm|bun)( run)? test(:[\w-]+)?|(go|cargo|swift|xcodebuild|make) test|node --test|python3? -m (pytest|unittest)|pytest|(npx )?(vitest|jest|playwright test))(\s|$)/.test(line);
  const check = /^((npm|yarn|pnpm|bun)( run)? (lint|typecheck|check|build)(:[\w-]+)?|go (vet|build)|cargo (check|clippy|build)|swift build|make check|(npx )?(eslint|tsc))(\s|$)/.test(line);
  if (!test && !check) return {kind: 'tool'};
  // Only compare exact invocations, never a tool name, category or output.
  const cwd = input.workdir ?? input.cwd ?? input.Cwd;
  if (cwd != null && (typeof cwd !== 'string' || cwd.length > 4096)) return {kind: 'check', test};
  return {kind: 'check', test, checkKey: JSON.stringify([tool, cwd, line])};
}

// A successful tool invocation or shell exit is not a test result.
export function testOutcome(output) {
  if (typeof output !== 'string') return;
  const tail = output.slice(-4096);
  const reports = [...tail.matchAll(/^(#|ℹ) tests (\d+)\r?\n\1 suites \d+\r?\n\1 pass (\d+)\r?\n\1 fail (\d+)\s*$/gm)];
  if (reports.length) {
    if (reports.some(([, , , , failures]) => Number(failures) > 0)) return 'failed';
    if (reports.every(([, , tests, passed]) => Number(tests) > 0 && tests === passed)) return 'passed';
    return;
  }
  if (/^=+ [1-9]\d* passed in [\d.]+s =+\s*$/m.test(tail)) return 'passed';
}

function trailLinks(provider, id) {
  const sessions = 'faros://dashboard';
  const bound = typeof id === 'string' && id.length <= 256 && id.trim() && !/[\u0000-\u001f\u007f]/.test(id) && !/[\ud800-\udfff]/u.test(id);
  return {
    primary: bound ? `${sessions}?view=trail&provider=${provider}&external_id=${encodeURIComponent(id)}` : sessions,
    sessions,
    insight: 'faros://insight',
    observe: 'faros://power-ups?section=observe',
    download: 'https://www.faros.ai/platform/desktop-download'
  };
}

export function buildTrail({provider, events, externalId, mac, usage, partial, stale, unavailable, live, capturedAt = Date.now()}) {
  if (!trailProviders.has(provider) || !Array.isArray(events)) throw new TypeError('Invalid trail source');
  const counts = {};
  for (const name of ['inputTokens', 'outputTokens', 'totalTokens', 'contextTokens', 'contextWindow', 'contextPercent']) {
    const value = usage?.[name];
    if (name === 'contextPercent' ? Number.isFinite(value) && value >= 0 && value <= 100 :
      Number.isSafeInteger(value) && value >= (name === 'contextWindow' ? 1 : 0)) counts[name] = value;
  }
  const start = Math.max(0, events.length - 1200);
  const failed = new Map();
  const timeline = [];
  let clipped = start > 0;
  for (let i = start; i < events.length; i++) {
    const item = events[i];
    if (!trailKinds.has(item?.kind)) {
      clipped = true;
      continue;
    }
    const event = {kind: item.kind, seq: Number.isSafeInteger(item.seq) ? item.seq : i};
    const time = typeof item.at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(item.at) ? Date.parse(item.at) : item.at;
    if (Number.isFinite(time) && Math.abs(time) <= 8640000000000000) event.at = time;
    if (item.kind === 'prompt' || item.kind === 'reply') {
      if (typeof item.text === 'string') event.text = item.text;
    }
    if (item.kind === 'subagent' && Number.isSafeInteger(item.endSeq) && item.endSeq >= event.seq) event.endSeq = item.endSeq;
    if (item.kind === 'check' && item.test) event.test = true;
    if (item.clipped) event.clipped = clipped = true;
    if (Number.isSafeInteger(item.exitCode)) event.exitCode = item.exitCode;
    if (item.kind === 'error' || item.outcome === 'failed' || event.exitCode) event.outcome = 'failed';
    else if (item.outcome === 'passed' || item.outcome === 'completed') event.outcome = item.outcome;
    if (item.kind === 'check' && typeof item.checkKey === 'string' && item.checkKey) {
      const prior = failed.get(item.checkKey);
      if (prior && prior.end < event.seq) {
        event.retry = true;
        event.retryOf = prior.seq;
      }
      failed.delete(item.checkKey);
      if (event.outcome === 'failed') failed.set(item.checkKey, {seq: event.seq, end: item.endSeq ?? event.seq});
    }
    timeline.push(event);
  }

  return {
    provider, events: timeline, usage: counts, partial: clipMessages(timeline) || !!partial || clipped,
    stale: !!stale, unavailable: !!unavailable, live: !!live, capturedAt,
    links: mac === true ? trailLinks(provider, externalId) : null
  };
}

// Prefer recent messages when bounding the amount of private text in a view.
export function clipMessages(timeline) {
  let clipped = false;
  let remaining = 384 * 1024;
  for (let i = timeline.length - 1; i >= 0; i--) {
    const event = timeline[i];
    if (!event.text) continue;
    const limit = Math.min(remaining, 16384);
    if (event.text.length > limit) {
      event.text = event.text.slice(0, limit);
      event.clipped = clipped = true;
    }
    remaining -= event.text.length;
  }
  return clipped;
}

export function foldEvents(events) {
  const runs = [];
  for (const [index, event] of events.entries()) {
    const previous = runs[runs.length - 1];
    if (previous && previous.kind === event.kind && !['prompt', 'compact', 'subagent', 'error'].includes(event.kind)
        && event.test === events[previous.end].test && event.outcome === events[previous.end].outcome
        && !event.retry && !events[previous.end].retry
        && event.outcome !== 'failed' && events[previous.end].outcome !== 'failed') {
      previous.end = index;
    } else {
      runs.push({kind: event.kind, start: index, end: index});
    }
  }
  return runs;
}
