// Shared by the bounded Node reader and optional, in-tab inspection.
export function codexWindow(text) {
  const lines = text.split('\n');
  lines.shift(); // session_meta, or the possibly incomplete first line of a tail
  let partial = lines.length > 10000;
  const records = [];
  for (const line of lines.slice(-10000)) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line);
      if (value?.type && value.payload) records.push(value);
      else partial = true;
    } catch {
      partial = true;
    }
  }
  return {records, partial, windowed: lines.length > 10000};
}

function internal(item) {
  return item?.is_meta || item?.isMeta || item?.internal || item?.is_internal || item?.analysis_only ||
    item?.injected || item?.is_injected || item?.harness_injected || item?.hidden || item?.is_hidden ||
    (item?.phase && !['commentary', 'partial_answer', 'final_answer', 'final'].includes(item.phase)) ||
    (item?.channel && !['commentary', 'final'].includes(item.channel));
}

function injected(text) {
  return /^(?:# AGENTS\.md\b|\$faros-trail(?::faros-trail)?\s*$|\[Request interrupted)/i.test(text) ||
    /^<(?:system[-_]reminder|system|developer|analysis|thinking|reasoning|internal|codex_internal_context|goal_context|environment_context|additional_context|collaboration_mode|turn_aborted|subagent_notification|agent_message_board_notification|user_shell_command|permissions|skill|hook_prompt|task-notification|local-command-stdout|local-command-stderr|(?:\w+_)?instructions)\b/i.test(text);
}

export function codexTurn(record) {
  const {type, payload: p} = record;
  let role;
  if (type === 'response_item' && p.type === 'message') role = p.role;
  if (type === 'event_msg' && p.type === 'user_message') role = 'user';
  if (type === 'event_msg' && p.type === 'agent_message') role = 'assistant';
  if (!['user', 'assistant'].includes(role) || internal(record) || internal(p) || p.recipient ||
      ['harness', 'internal', 'system', 'developer', 'skill', 'tool', 'hook'].includes(p.source)) return;
  const content = p.content ?? p.message;
  const parts = typeof content === 'string' ? [{type: 'text', text: content}] : content;
  if (!Array.isArray(parts)) return;
  const metadata = p.internal_chat_message_metadata_passthrough;
  const text = [];
  for (const [index, part] of parts.entries()) {
    if (!['input_text', 'output_text', 'text'].includes(part?.type) || internal(part) || typeof part.text !== 'string') continue;
    const info = metadata?.content_item_metadata?.[index];
    const origin = info?.provenance?.type;
    const kind = metadata?.content_item_kinds?.[index];
    if (info?.harness_injected || info?.source_tool_namespace || (origin && !['unknown', role].includes(origin))) continue;
    if (role === 'user' && kind && kind !== 'unknown' && !/^user\./.test(kind)) continue;
    if (role === 'assistant' && /(^|\.)(analysis|thinking|reasoning|internal_context)$/.test(kind)) continue;
    const value = part.text.trimStart();
    if (!value || injected(value)) continue;
    text.push(part.text);
  }
  if (text.length) return {kind: role === 'user' ? 'prompt' : 'reply', text: text.join('\n')};
}

export async function inspectCodex(file, trail) {
  const {header, offset, end, digest, first} = trail.inspection;
  if (file.size < end) return;
  const window = file.slice(offset, end);
  const captured = new Blob([file.slice(0, header), window]);
  const hash = await crypto.subtle.digest('SHA-256', await captured.arrayBuffer());
  if (Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('') !== digest) return;

  // An appended tail is fine, but never attach a moved or rewritten message
  // to an old event, or inspect rows before the verified fork boundary.
  const {records} = codexWindow(await window.text());
  return trail.events.map(event => {
    if (event.kind !== 'prompt' && event.kind !== 'reply') return event;
    const turn = codexTurn(records[first + event.seq]);
    if (turn?.kind !== event.kind) throw new Error('Rollout changed');
    return {...event, text: turn.text};
  });
}
