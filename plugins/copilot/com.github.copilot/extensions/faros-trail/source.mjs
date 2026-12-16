import {createHash} from 'node:crypto';
import {buildTrail, classifyTool, testOutcome} from './shared/trail.mjs';

const limit = 4096;
const pageSize = 256;
const textLimit = 1024 * 1024;

// Project before buffering: never retain tool arguments, results or auxiliary
// model calls just because they arrived during the history request.
function record(event) {
  if (!event?.data || event.checkpoint) return;
  const {data, type} = event;
  if (type === 'session.start') return {
    type: 'identity', sessionId: data.sessionId,
    child: !!(event.agentId || data.parentSessionId || data.detachedFromSpawningParentSessionId)
  };
  const child = event.agentId ?? data.agentId;
  const common = {id: event.id, at: event.occurredAt ?? event.timestamp};
  if (child) {
    if (type === 'subagent.started' && !data.parentId && data.agentType !== 'approval_review' && data.agentName !== 'approval_review') {
      return {...common, type: 'start', child};
    }
    if (type === 'assistant.message' || type === 'tool.execution_start') return {...common, type: 'work', child};
    if (type === 'subagent.completed' || type === 'subagent.failed') return {...common, type: 'finish', child, failed: type === 'subagent.failed'};
    return;
  }
  switch (type) {
    case 'user.message':
      if (data.isAutopilotContinuation || data.agentAuthored || data.parentAgentTaskId || data.hasSubmittedTask === false ||
          data.source || /^\s*<system[_-]reminder>/.test(data.content)) return;
      break;
    case 'assistant.message':
      if (data.parentToolCallId || data.phase === 'thinking') return;
      break;
    case 'session.context_changed':
      if (typeof data.cwd === 'string') return {...common, type: 'directory'};
      return;
    case 'tool.execution_start': {
      if (data.parentToolCallId) return;
      const action = classifyTool(data.toolName, data.arguments);
      if (action.checkKey) action.checkKey = createHash('sha256').update(action.checkKey).digest('hex');
      return {...common, type: 'call', callId: data.toolCallId, ...action};
    }
    case 'tool.execution_complete': {
      if (data.parentToolCallId) return;
      const terminal = data.result?.contents?.find?.(part => Number.isSafeInteger(part?.exitCode));
      return {
        ...common, type: 'result', callId: data.toolCallId, success: data.success,
        exitCode: data.shellExecution?.exitCode ?? terminal?.exitCode,
        testResult: testOutcome(data.result?.content ?? terminal?.text)
      };
    }
    case 'session.compaction_complete':
      return {...common, kind: 'compact', outcome: data.success === false ? 'failed' : 'completed'};
    case 'session.error':
      return {...common, kind: 'error'};
    case 'session.usage_info':
      return {...common, type: 'context', contextTokens: data.currentTokens, contextWindow: data.tokenLimit};
    case 'assistant.usage':
    case 'session.usage_record': {
      const usage = data.usage ?? data;
      return {
        ...common, type: 'usage', receipt: type === 'session.usage_record',
        request: usage.apiCallId ?? usage.accounting?.usageId, source: usage.accounting?.sourceSessionId,
        inputTokens: usage.inputTokens, outputTokens: usage.outputTokens
      };
    }
    default: return;
  }
  if (typeof data.content !== 'string' || !data.content.trim()) return;
  return {
    ...common, kind: type === 'user.message' ? 'prompt' : 'reply',
    text: data.content.slice(0, 16384), clipped: data.content.length > 16384
  };
}

export function copilotSource(sessionId, mac) {
  const records = new Map();
  let sequence = 0;
  let textSize = 0;
  let partial = false;
  let child = false;
  let invalid = false;

  function append(row) {
    if (!row || records.has(row.id)) return false;
    if (row.type === 'identity') {
      if (row.sessionId && row.sessionId !== sessionId) invalid = true;
      child ||= row.child;
      return true;
    }
    row.seq = sequence++;
    records.set(row.id ?? row.seq, row);
    textSize += row.text?.length ?? 0;
    while (records.size > limit || textSize > textLimit) {
      const [key, first] = records.entries().next().value;
      records.delete(key);
      textSize -= first.text?.length ?? 0;
      partial = true;
    }
    return true;
  }

  function add(event) {
    return append(record(event));
  }

  function snapshot() {
    if (invalid) return buildTrail({provider: 'copilot', mac, events: [], unavailable: true, live: true});
    const events = [];
    const pending = new Map();
    const children = new Map();
    const receipts = new Map();
    const transient = new Map();
    let missingRequestId = false;
    let directory = 0;
    const usage = {};
    for (const row of records.values()) {
      switch (row.type) {
        case 'start':
          children.set(row.child, null);
          break;
        case 'work':
          if (children.get(row.child) === null) {
            const marker = {kind: 'subagent', seq: row.seq, at: row.at};
            events.push(marker);
            children.set(row.child, marker);
          }
          break;
        case 'finish': {
          const marker = children.get(row.child);
          if (marker) {
            marker.endSeq = row.seq;
            if (row.failed) marker.outcome = 'failed';
          }
          children.delete(row.child);
          break;
        }
        case 'directory':
          directory++;
          break;
        case 'call': {
          const event = {...row};
          if (event.checkKey) event.checkKey = `${directory}:${event.checkKey}`;
          events.push(event);
          if (row.callId) pending.set(row.callId, event);
          break;
        }
        case 'result': {
          const call = pending.get(row.callId);
          if (call) {
            call.endSeq = row.seq;
            call.exitCode = row.exitCode;
            if (row.success === false) call.outcome = 'failed';
            else if (call.test && row.testResult) call.outcome = row.testResult;
            else if (row.success) call.outcome = 'completed';
            pending.delete(row.callId);
          }
          break;
        }
        case 'usage':
          if (row.source && row.source !== sessionId) break;
          if (!row.request) missingRequestId = true;
          (row.receipt ? receipts : transient).set(row.request || row.id, row);
          break;
        case 'context':
          usage.contextTokens = row.contextTokens;
          usage.contextWindow = row.contextWindow;
          break;
        default: events.push(row);
      }
    }
    // With incomplete correlation IDs, prefer durable receipts rather than
    // charging a model call twice or guessing from its timestamp.
    const requests = missingRequestId && receipts.size ? receipts : new Map([...transient, ...receipts]);
    const rows = [...requests.values()];
    for (const field of ['inputTokens', 'outputTokens']) {
      if (rows.length && rows.every(row => Number.isSafeInteger(row[field]) && row[field] >= 0)) {
        usage[field] = rows.reduce((sum, row) => sum + row[field], 0);
      }
    }
    return buildTrail({
      provider: 'copilot', externalId: child ? undefined : sessionId, mac, events, usage, live: true,
      partial, unavailable: partial && !events.length
    });
  }

  async function replay(eventLog, cancelled) {
    const newestFirst = [];
    const cursors = new Set();
    let cursor;
    let complete = false;
    let size = 0;
    // A byte-limited page can be short or even empty while hasMore is true.
    // Bound requests independently of the number of events that survive projection.
    for (let i = 0; i < limit / pageSize && eventLog?.read; i++) {
      let page;
      try {
        const read = eventLog.read({direction: 'backward', max: pageSize, ...(cursor && {cursor})});
        page = await (cancelled ? Promise.race([read, cancelled]) : read);
      } catch {
        break; // Preserve the pages we have and report a partial or unavailable trail.
      }
      if (!Array.isArray(page?.events)) break;
      if (page.cursorStatus === 'expired') {
        // The host restarted at the newest boundary of a replacement journal.
        newestFirst.length = size = 0;
        partial = true;
      }
      if (page.partial) partial = true;
      // Backward pages arrive newest page first, but rows within each are chronological.
      for (const event of page.events.slice(-pageSize).reverse()) {
        const row = record(event);
        if (!row) continue;
        size += row.text?.length ?? 0;
        if (size > textLimit) break;
        newestFirst.push(row);
      }
      if (size > textLimit || page.events.length > pageSize) break;
      if (page.hasMore === false) {
        complete = true;
        break;
      }
      if (!page.hasMore || !page.cursor || cursors.has(page.cursor)) break;
      cursor = page.cursor;
      cursors.add(cursor);
    }
    partial ||= !complete;
    const buffered = new Map(records);
    records.clear();
    textSize = sequence = 0;
    for (const row of newestFirst.reverse()) {
      // Keep the persisted position but prefer the live event's richer payload.
      append(buffered.get(row.id) ?? row);
    }
    for (const row of buffered.values()) append(row);
  }

  return {add, replay, snapshot};
}
