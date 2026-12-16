import { buildTrail, classifyTool, foldEvents, testOutcome } from '../shared/trail.mjs';
import { widgetSummary } from './widget.js';

const PANE = 'faros-trail';
const ROWS = 160;
const palette = {
  prompt: 'text', read: 'cyan', search: 'cyan', edit: 'suggestion',
  check: 'warning', subagent: 'merged', compact: 'merged', error: 'error'
};

function applyResult(event, result) {
  if (Number.isSafeInteger(result.result?.exitCode)) event.exitCode = result.result.exitCode;
  const verdict = event.test && testOutcome(result.text ?? result.result?.stdout);
  if (result.isError === true || verdict === 'failed') event.outcome = 'failed';
  else if (event.outcome !== 'failed') {
    if (verdict) event.outcome = verdict;
    else if (event.kind === 'subagent' && result.durationMs === undefined) return;
    else if (result.text !== undefined || result.result !== undefined) event.outcome ??= 'completed';
  }
}

function project(rows, compactions) {
  const events = [];
  const anchors = [];
  const calls = new Map();
  let partial = rows.length > ROWS;
  for (const row of rows.slice(-ROWS)) {
    const add = (event, suffix) => {
      events.push(event);
      anchors.push(row.uuid && `${row.uuid}:${suffix}`);
    };
    if (compactions.has(row.uuid)) {
      add({ kind: 'compact' }, 'compact');
      partial = true;
    } else if (row.role === 'user' && row.toolResults?.length) {
      for (const result of row.toolResults) {
        const call = calls.get(result.tool_use_id);
        if (call) {
          applyResult(call, result);
          // A second call already in flight was not a retry of this failure.
          if (call.kind === 'check') call.endSeq = events.length - 1;
        } else if (result.isError) {
          add({ kind: 'error' }, result.tool_use_id);
        }
      }
    } else if (row.role === 'user' || row.role === 'assistant') {
      if (typeof row.text === 'string' && row.text.trim()) {
        add({ kind: row.role === 'user' ? 'prompt' : 'reply', text: row.text }, 'text');
      }
      if (row.role !== 'assistant') continue;
      const tools = row.toolUses ?? [];
      const endSeq = events.length + tools.length - 1;
      for (const use of tools) {
        const tool = use.tool === 'WebSearch' ? 'web_search' : use.tool;
        const call = use.tool === 'Agent' && use.agentId && use.durationMs > 0
          ? { kind: 'subagent' } : classifyTool(tool, use.input);
        if (call.kind === 'check') call.endSeq = endSeq;
        applyResult(call, use);
        add(call, use.tool_use_id);
        if (use.tool_use_id) calls.set(use.tool_use_id, call);
      }
    }
  }
  return { events, anchors, partial };
}

function local(info) {
  return info && !info.deny && !info.isHosted && !info.isWorkspaceRemote;
}

function clearView(view) {
  view.trail = view.tail = undefined;
  view.runs = [];
  view.anchors = [];
  view.follow = true;
  view.inspect = view.desktop = view.expanded = false;
  view.compactions.clear();
}

async function refresh($, view) {
  if (view.closed || view.reading) return;
  view.reading = true;
  try {
    const panes = await $.ui.panes();
    if (view.closed) return;
    const slot = panes.find(p => p.id === PANE);
    view.shown = slot?.isShown && slot.isPlaced;
    if (!view.shown) {
      if (!slot) {
        view.timer?.cancel();
        clearView(view);
      }
      view.inspect = view.desktop = false;
      view.tail = undefined;
      return;
    }

    const [id, info] = await Promise.all([
      $.session.id().catch(() => undefined),
      $.session.info().catch(() => undefined)
    ]);
    if (view.closed) return;
    if (view.id !== id) {
      view.id = id;
      clearView(view);
    }
    if (!local(info) || (view.automatic && !id)) {
      clearView(view);
      throw new Error('No local session');
    }
    const usage = await $.session.usage().catch(() => undefined);
    if (view.closed) return;
    const mac = info?.platform === 'macos';
    const { tokens, window, percent } = usage?.context ?? {};
    const stamp = JSON.stringify([tokens, window, percent, mac]);
    // Avoid repeatedly transferring a whole window while the session is idle.
    if (view.trail?.live && view.tail && view.stamp === stamp) {
      const newest = await $.session.messages({ last: 1 });
      if (view.closed) return;
      if (!Array.isArray(newest)) throw new Error();
      if (newest[0]?.uuid === view.tail) return;
    }
    const rows = await $.session.messages({ last: ROWS + 1 });
    if (view.closed) return;
    if (!Array.isArray(rows)) throw new Error();

    const { events, anchors, partial } = project(rows, view.compactions);
    const trail = buildTrail({
      provider: 'claude', externalId: id, mac, events, partial, live: true,
      usage: { contextTokens: tokens, contextWindow: window, contextPercent: percent }
    });
    const selected = !view.follow && view.anchors?.[view.cursor];
    view.trail = trail;
    view.anchors = anchors.slice(anchors.length - trail.events.length);
    view.runs = foldEvents(trail.events);
    const position = selected ? view.anchors.indexOf(selected) : -1;
    const latest = trail.events.findLastIndex(item => item.kind === 'prompt');
    view.cursor = view.follow || position < 0 ? (latest < 0 ? trail.events.length - 1 : latest) : position;
    if (position < 0) view.inspect = false;
    view.tail = rows.at(-1)?.uuid;
    view.stamp = stamp;
  } catch {
    if (view.closed) return;
    view.trail = view.trail && !view.trail.unavailable
      ? { ...view.trail, stale: true, live: false, links: null }
      : buildTrail({ provider: 'claude', events: [], unavailable: true });
  } finally {
    view.reading = false;
  }
  $.ui.invalidate('ui.render');
}

function contextLabel({ contextTokens, contextWindow, contextPercent }) {
  const count = contextTokens === undefined ? '' : String(contextTokens);
  const window = contextWindow ? `${count ? ' / ' : 'window '}${contextWindow}` : '';
  const percent = contextPercent === undefined ? '' : ` (${contextPercent}%)`;
  return `Context: ${(count + window + percent).trim() || 'unavailable'}`;
}

function mapRows({ Box, Text }, columns, runs, index, events) {
  const lanes = events.some(item => item.kind === 'subagent') ? ['You', 'Subagents', 'Agent'] : ['You', 'Agent'];
  const labelWidth = lanes.length === 3 ? 9 : 5;
  const cell = columns < 35 ? 3 : 6;
  const width = Math.max(1, Math.min(32, Math.floor((columns - labelWidth) / (cell + 1))));
  const start = Math.max(0, Math.min(index - Math.floor(width / 2), runs.length - width));
  const visible = runs.slice(start, start + width).map(run => events[run.end]);
  const lane = item => item.kind === 'prompt' ? 'You' : item.kind === 'subagent' ? 'Subagents' : 'Agent';
  return lanes.map(label => Box({
    flexDirection: 'row', columnGap: 1,
    children: [
      Box({ width: labelWidth, children: [Text({ children: [label], dimColor: true })] }),
      ...visible.map((item, offset) => {
        if (lane(item) !== label) return Text({ children: [' '.repeat(cell)], mono: true });
        const failed = item.outcome === 'failed';
        const passed = item.outcome === 'passed';
        const name = item.test ? 'Test' : item.kind === 'prompt' ? '●' : item.kind === 'subagent' ? '◆' : item.kind;
        const suffix = failed ? '×' : passed ? '✓' : item.retry ? '↻' : '';
        return Text({
          children: [(name.slice(0, cell - suffix.length) + suffix).padEnd(cell)], mono: true,
          inverse: start + offset === index, bold: true,
          color: failed ? 'error' : passed ? 'success' : palette[item.kind] ?? 'text'
        });
      })
    ]
  }));
}

function draw(ui, event, view, redraw, close) {
  const { Box, Text, Button, Link } = ui;
  const surface = event.surface ?? 'unknown';
  const text = (value, style) => Text({ children: [value], ...style });
  if (!view) return text('Run /faros-trail to view this session.');
  const { trail, cursor } = view;
  if (!trail) return text('Loading Faros Trail…');
  if (event.props?.placement === 'widget') {
    view.inspect = view.desktop = false;
    const {heading, activity, detail, failures} = widgetSummary(trail, view.runs ?? [], event.props.bodyColumns);
    const children = [text(heading, {size: 'caption', dimColor: true})];
    if (activity.length) children.push(Box({
      flexDirection: 'row',
      children: activity.flatMap(({label, kind, outcome}, i) => {
        const color = outcome === 'failed' ? 'error' : outcome === 'passed' ? 'success' : palette[kind] ?? 'text';
        const item = text(label, {color, mono: true, bold: i === activity.length - 1, wrap: 'truncate'});
        return i ? [text(' › ', {dimColor: true, mono: true}), item] : [item];
      })
    }));
    if (detail) children.push(text(detail, {size: 'caption', color: failures ? 'error' : 'text'}));
    return Box({flexDirection: 'column', children});
  }
  const row = children => Box({ flexDirection: 'row', flexWrap: 'wrap', columnGap: 2, children });
  const button = (hotkey, label, action) => Button({
    key: hotkey, hotkey, plain: true, label,
    onPress: () => {
      if (view.closed || view.trail !== trail) return;
      action();
      redraw();
    }
  });
  const status = trail.unavailable ? 'Unavailable' : trail.stale ? 'Stale' : 'Live';
  const children = [
    text(`Faros · Session trail · ${status}${trail.partial ? ' · Partial' : ''}`, { bold: true, color: 'claude' })
  ];
  if (trail.unavailable) children.push(text('No local session available. Check host access.'));
  else {
    children.push(text(contextLabel(trail.usage), { dimColor: true }));
    if (!trail.events.length) children.push(text('No activity in this window yet.'));
  }

  if (trail.events.length) {
    const runs = view.expanded ? trail.events.map((_, i) => ({ start: i, end: i })) : view.runs;
    const index = runs.findIndex(run => run.end >= cursor);
    const step = run => trail.events[run.end];
    const select = (position, inspect = false) => {
      view.cursor = runs[Math.max(0, Math.min(runs.length - 1, position))].end;
      view.follow = false;
      view.inspect = inspect && surface;
    };
    children.push(...mapRows(ui, event.props?.bodyColumns ?? 48, runs, index, trail.events));
    const run = runs[index];
    const item = trail.events[cursor];
    const count = run.end - run.start + 1;
    const title = item.test ? 'Test' : item.kind[0].toUpperCase() + item.kind.slice(1);
    const detail = [
      `${cursor + 1}/${trail.events.length}`, title + (count > 1 ? ` ×${count}` : ''),
      item.retry && 'retry', item.outcome, count === 1 && item.exitCode !== undefined && `exit ${item.exitCode}`,
      view.follow && 'following'
    ].filter(Boolean);
    children.push(text(detail.join(' · '), { bold: true }));
    const inspecting = view.inspect === surface;
    if (inspecting && item.text) {
      children.push(text(item.text.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')
        + (item.clipped ? '…' : '')));
    }
    const controls = [
      button('k', 'Prev', () => select(index - 1)),
      button('j', 'Next', () => select(index + 1)),
      button('f', view.follow ? 'Pause' : 'Follow', () => {
        view.follow = !view.follow;
        if (view.follow) {
          const latest = trail.events.findLastIndex(item => item.kind === 'prompt');
          view.cursor = latest < 0 ? trail.events.length - 1 : latest;
        }
        view.inspect = false;
      })
    ];
    if (view.runs.length < trail.events.length) {
      controls.push(button('e', view.expanded ? 'Fold' : 'Expand', () => { view.expanded = !view.expanded; }));
    }
    if (item.text) controls.push(button('i', inspecting ? 'Hide' : 'Inspect', () => {
      view.follow = false;
      view.inspect = !inspecting && surface;
    }));
    children.push(row(controls));
    const jumps = [];
    const jump = (key, label, match, direction = 1) => {
      if (!runs.some(run => match(step(run)))) return;
      jumps.push(button(key, label, () => {
        for (let n = 1; n <= runs.length; n++) {
          const target = (index + runs.length + direction * n) % runs.length;
          if (match(step(runs[target]))) return select(target, step(runs[target]).kind === 'prompt');
        }
      }));
    };
    jump('p', '‹ Prompt', item => item.kind === 'prompt', -1);
    jump('n', 'Prompt ›', item => item.kind === 'prompt');
    jump('x', 'Failures', item => item.outcome === 'failed');
    jump('r', 'Retries', item => item.retry);
    jump('c', 'Compactions', item => item.kind === 'compact');
    if (jumps.length) children.push(row(jumps));
  }

  const footer = [];
  if (trail.links) {
    const showing = view.desktop === surface;
    footer.push(button('d', 'Faros Desktop', () => { view.desktop = !showing && surface; }));
    if (showing) {
      const { primary, download, sessions, insight, observe } = trail.links;
      // Only terminals support custom schemes. Other surfaces need a manual URL.
      if (surface === 'terminal') {
        children.push(Link({ href: primary, label: 'Open in Faros Desktop' }), row([
          Link({ href: sessions, label: 'Sessions today' }),
          Link({ href: insight, label: 'For You' }),
          Link({ href: observe, label: 'Observe' })
        ]));
      }
      children.push(text('Paste into Safari, or open Sessions today in Desktop:'), text(primary),
        text('Only sessions already collected by Desktop can appear there.', { dimColor: true }),
        Link({ href: download, label: 'Download for Mac' }));
    }
  }
  footer.push(Button({ key: 'q', hotkey: 'q', plain: true, label: 'Close', onPress: () => {
    if (!view.closed) return close();
  } }));
  children.push(row(footer));
  return Box({ flexDirection: 'column', children });
}

function stop(state) {
  state.revision++;
  const {pane} = state;
  if (!pane) return;
  pane.closed = true;
  pane.timer?.cancel();
  clearView(pane);
  state.pane = undefined;
}

// Claude Code 2.1.331 only permits passing $ to top-level helpers.
async function show($, state, automatic, id, reuse = false) {
  stop(state);
  state.parked = undefined;
  const view = { id, automatic, follow: true, compactions: new Set() };
  state.pane = view;
  if (!reuse) {
    try {
      await $.ui.open(automatic
        ? { id: PANE, title: 'Faros Trail', placement: 'widget' }
        : { id: PANE, title: 'Faros Trail', focus: true, closeOnEscape: true, rows: 12, columns: 48 });
    } catch {
      if (view.closed) return;
      stop(state);
      $.ui.toast('Faros Trail could not open. Check pane access or use /faros-trail.');
      return;
    }
  }
  if (view.closed) return;
  view.timer = $.clock.every(2500, () => refresh($, view));
  await refresh($, view);
  if (!automatic && !view.closed) state.dismissed.delete(view.id);
}

async function offerWidget($, state, surface) {
  if (state.pane) return;
  const token = state.revision;
  if (surface !== 'desktop' && !(await $.session.surfaces()).includes('desktop')) return;
  const [id, info] = await Promise.all([
    $.session.id().catch(() => undefined),
    $.session.info().catch(() => undefined)
  ]);
  if (state.revision !== token || typeof id !== 'string' || !id || id === state.endedId) return;
  state.endedId = undefined;
  if (state.dismissed.has(id) || !local(info)) return;
  // A detached surface keeps its pane. Resume its watch, not its placement.
  await show($, state, true, id, state.parked === id);
}

export function register(on) {
  const state = {revision: 0, dismissed: new Set()};
  on('session.start', async ($, e, next) => {
    stop(state);
    state.endedId = undefined;
    await $.command.register({
      name: PANE, description: 'Inspect recent activity in this session', immediate: true
    });
    const result = await next(e);
    await offerWidget($, state, e.surface);
    return result;
  });
  on('session.attach', { surface: 'desktop' }, async ($, e, next) => {
    const result = await next(e);
    await offerWidget($, state, e.surface);
    return result;
  });
  on('session.detach', { surface: 'desktop' }, async ($, e, next) => {
    const result = await next(e);
    if (e.reason === 'end') return result;
    const surfaces = await $.session.surfaces();
    if (!surfaces.length || (!surfaces.includes('desktop') && (!state.pane || state.pane.automatic))) {
      state.parked = state.pane?.id ?? state.parked;
      stop(state);
    }
    return result;
  });
  on('command.run', { command: 'faros-trail' }, async ($) => {
    await show($, state, false, state.pane?.id ?? state.parked);
    return {};
  });
  on('session.append', { door: 'compaction' }, async ($, e, next) => {
    // A ranged read has no compaction flag. Remember only observed summary IDs.
    const {pane} = state;
    if (pane?.shown && !e.agentId && e.message.type === 'user' && e.uuid) {
      pane.compactions.add(e.uuid);
      if (pane.compactions.size > ROWS) pane.compactions.delete(pane.compactions.values().next().value);
      pane.tail = undefined;
    }
    return next(e);
  });
  on('session.end', ($, e, next) => {
    const switching = e.reason === 'clear' || e.reason === 'resume';
    state.endedId = switching ? e.sessionId : undefined;
    const visible = !!state.pane;
    stop(state);
    state.parked = undefined;
    if (switching && visible) $.ui.invalidate('ui.render');
    return next(e);
  });
  // The module stays loaded across /clear, /resume and /branch. Only the
  // classic start event is available after the switch on Claude Code 2.1.331.
  on('classic.SessionStart', { source: ['clear', 'resume', 'fork'] }, async ($, e, next) => {
    if (state.pane && state.pane.id !== e.session_id) {
      stop(state);
      $.ui.invalidate('ui.render');
    }
    const result = await next(e);
    await offerWidget($, state);
    return result;
  });
  // Some hosts omit classic callbacks. Only reconcile after a known switch.
  on('turn.start', async ($, e, next) => {
    const result = await next(e);
    if (state.endedId && e.agentId === undefined) await offerWidget($, state);
    return result;
  });
  on('ui.close', ($, e, next) => {
    if (e.id === PANE) {
      const id = state.pane?.id ?? state.parked;
      if (id && e.origin?.kind !== 'unload') {
        const {dismissed} = state;
        dismissed.add(id);
        if (dismissed.size > ROWS) dismissed.delete(dismissed.values().next().value);
      }
      state.parked = undefined;
      stop(state);
    }
    return next(e);
  });
  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== PANE) return next(e);
    const {pane} = state;
    if (pane?.automatic && e.surface !== 'desktop') return next(e);
    return draw($.ui.resolve(e), e, pane,
      () => $.ui.invalidate('ui.render'), () => $.ui.close({ id: PANE }));
  });
}
