const byId = id => document.getElementById(id);
const names = {copilot: 'GitHub Copilot', claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity'};
const labels = {
  prompt: 'You', reply: 'Reply', read: 'Read', search: 'Search', edit: 'Edit',
  check: 'Check', tool: 'Tool', compact: 'Compaction', subagent: 'Subagent', error: 'Error'
};
const icons = {
  read: 'M2 3h4q2 0 2 2v9q0-2-2-2H2ZM14 3h-4q-2 0-2 2v9q0-2 2-2h4Z',
  search: 'M11 7a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0ZM10 10l4 4',
  edit: 'M2 14l1-4 8-8 3 3-8 8ZM9 4l3 3',
  reply: 'M6 3 1 8l5 5M2 8h7q5 0 5 5',
  check: 'M5 2h6M6 2v5l-4 6q0 1 1 1h10q1 0 1-1l-4-6V2M4 10h8',
  compact: 'M1 4h5V1M15 4h-5V1M1 12h5v3M15 12h-5v3',
  tool: 'M5 3 1 8l4 5M11 3l4 5-4 5',
  error: 'M4 4l8 8M4 12l8-8'
};
const clocks = new Intl.DateTimeFormat(undefined, {hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'});
const clock = at => at === undefined ? '' : clocks.format(at);
const number = n => n.toLocaleString();
const count = (n, noun) => `${number(n)} ${noun}${n === 1 ? '' : 's'}`;
const label = event => event.test ? 'Test' : labels[event.kind];
const isFailure = event => event.outcome === 'failed';
const matches = {fail: isFailure, retry: event => event.retry, compact: event => event.kind === 'compact'};
const momentNames = {fail: 'Failures', retry: 'Retries', compact: 'Compactions'};

let state = initialTrail;
let compact = false;
let selected = 0;
let following = true;
let promptIndexes = [];
let runs = [];
let expanded = new Set();

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function svg(parent, tag, attrs, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  if (text !== undefined) el.textContent = text;
  parent.append(el);
  return el;
}

function eventLabel(event, size = 1) {
  const symbol = isFailure(event) && event.kind !== 'error' ? ' ×' : event.outcome === 'passed' ? ' ✓' : '';
  return label(event) + (size > 1 ? ` ×${size}` : '') + symbol;
}

function describe(event) {
  const facts = [label(event)];
  if (event.retry) facts.push('Retry');
  if (event.outcome) facts.push(event.outcome);
  if (event.exitCode !== undefined) facts.push(`exit ${event.exitCode}`);
  if (event.at !== undefined) facts.push(clock(event.at));
  return facts.join(' · ');
}

function restoreFocus(key) {
  if (!key) return;
  const target = document.querySelector(`[data-focus="${key}"]`) ??
    document.querySelector(`#map [data-event="${selected}"]`);
  (target || byId('latest')).focus({preventScroll: true});
}

function drawMap(reveal) {
  const map = byId('map');
  const viewport = byId('viewport');
  const hasChild = state.events.some(event => event.kind === 'subagent');
  const agentY = hasChild ? 104 : 68;
  const timed = state.events.some(event => event.at !== undefined);
  const height = agentY + (timed ? 64 : 33);
  const key = document.activeElement?.dataset.focus;
  byId('labels').replaceChildren(...(hasChild ? ['You', 'Subagents', 'Agent'] : ['You', 'Agent']).map((name, i) => {
    const element = node('span', name);
    element.style.top = `${name === 'Agent' ? agentY : 23 + i * 37}px`;
    return element;
  }));

  const segments = runs.map(run => {
    const event = state.events[run.start];
    const text = eventLabel(event, run.end - run.start + 1);
    const marker = event.kind === 'prompt' || event.kind === 'subagent';
    const width = marker ? 32 : 39 + text.length * 7.5;
    return {...run, event, text, width};
  });
  const base = segments.reduce((sum, segment) => sum + segment.width, 0);
  const width = Math.max(viewport.clientWidth, base + 32);
  const scale = Math.min(1.7, (width - 32) / base);
  let x = 16;
  for (const segment of segments) {
    segment.x = x;
    segment.width *= scale;
    segment.center = x + segment.width / 2;
    x += segment.width;
  }
  const active = segments.find(segment => selected >= segment.start && selected <= segment.end);
  map.setAttribute('width', width);
  map.setAttribute('height', height);
  map.replaceChildren();
  svg(map, 'path', {d: `M12 23H${width - 12}M12 ${agentY}H${width - 12}`, class: 'track'});
  if (hasChild) svg(map, 'path', {d: `M12 60H${width - 12}`, class: 'track dashed'});

  function target(index, prefix, description) {
    const group = svg(map, 'g', {
      role: 'button', tabindex: index === selected || prefix === 'tick' ? 0 : -1,
      'aria-label': description, 'data-focus': `${prefix}-${state.events[index].seq}`,
      'data-event': index, class: 'target'
    });
    svg(group, 'title', {}, description);
    return group;
  }

  for (const segment of segments) {
    const {event, start, center} = segment;
    if (event.kind !== 'subagent') continue;
    const finish = event.endSeq === undefined ? null : segments.findLast(s => state.events[s.end].seq <= event.endSeq);
    const right = finish ? Math.max(center + 14, finish.x + finish.width - 4) : center;
    const group = target(start, 'map', describe(event));
    const path = `M${center - 13} ${agentY}V77Q${center - 13} 60 ${center} 60H${right - (finish ? 10 : 0)}`;
    svg(group, 'path', {d: path + (finish ? `Q${right} 60 ${right} 71V${agentY}` : ''), class: 'branch'});
    svg(group, 'circle', {cx: center, cy: 60, r: 5, class: 'child'});
    svg(group, 'rect', {x: center - 15, y: 45, width: 30, height: 30, fill: 'transparent'});
  }
  const currentPrompt = promptIndexes.findLast(i => i <= selected);
  for (const segment of segments) {
    const {event, start, end, text, center, x, width} = segment;
    if (event.kind === 'subagent') continue;
    const index = segment === active ? selected : start;
    const group = target(index, 'map', (end > start ? `${end - start + 1} events · ` : '') + describe(state.events[index]));
    if (event.kind === 'prompt') {
      svg(group, 'rect', {x: center - 16, y: 7, width: 32, height: 32, fill: 'transparent'});
      if (start === currentPrompt) svg(group, 'circle', {cx: center, cy: 23, r: 10, class: 'ring'});
      svg(group, 'circle', {cx: center, cy: 23, r: 5, class: 'dot'});
      continue;
    }
    const color = isFailure(event) ? 'failed' : event.outcome === 'passed' ? 'passed' : event.kind;
    svg(group, 'rect', {x: x + 2, y: agentY - 16, width: width - 4, height: 32, rx: 6, class: `block ${color}`});
    const icon = event.kind === 'check' && !event.test ? 'tool' : event.kind;
    const offset = center - text.length * 3.4 - 10;
    svg(group, 'path', {d: icons[icon], transform: `translate(${offset},${agentY - 7}) scale(.87)`, class: 'icon'});
    svg(group, 'text', {x: center + 10, y: agentY + 4, class: 'block-label'}, text);
  }

  const selectedEvent = state.events[selected];
  const tint = isFailure(selectedEvent) ? 'failure' : 'active';
  svg(map, 'rect', {
    x: active.x, y: 4, width: active.width, height: agentY + 19, rx: 10, class: `selection ${tint}`
  });
  if (timed) {
    const ticks = [];
    const addTick = segment => {
      const i = segment === active ? selected : segment.start;
      const time = clock(state.events[i].at);
      const cx = Math.min(width - 35, Math.max(35, segment.center));
      if (!time || ticks.some(tick => Math.abs(tick.cx - cx) < 72 || tick.time === time)) return;
      ticks.push({i, time, cx, segment});
    };
    addTick(active);
    for (const segment of segments) addTick(segment);
    for (const {i, time, cx, segment} of ticks.sort((a, b) => a.i - b.i)) {
      const group = target(i, 'tick', `Jump to ${time}`);
      svg(group, 'path', {d: `M${segment.center} ${agentY + 24}v9`, class: 'tick-line'});
      svg(group, 'text', {x: cx, y: agentY + 50, class: `tick ${i === selected ? tint : ''}`}, time);
    }
  }
  if (reveal && (active.x < viewport.scrollLeft + 8 || active.x + active.width > viewport.scrollLeft + viewport.clientWidth - 8)) {
    viewport.scrollLeft = active.center - viewport.clientWidth / 2;
  }
  viewport.dataset.scroll = width > viewport.clientWidth ? 'true' : 'false';
  if (key?.startsWith('map-') || key?.startsWith('tick-')) restoreFocus(key);
}

function inspect(start, end) {
  const event = state.events[selected];
  const run = runs.find(run => selected >= run.start && selected <= run.end);
  const step = run.end > run.start ? `${selected - run.start + 1} of ${run.end - run.start + 1}` : '';
  byId('when').textContent = [clock(event.at), label(event), step, event.retry ? 'Retry' : ''].filter(Boolean).join('   ·   ');
  byId('when').className = isFailure(event) ? 'failure' : '';
  let title = describe({...event, at: undefined});
  let detail = '';
  if (event.kind === 'prompt' || event.kind === 'reply') {
    title = event.text || (event.kind === 'prompt' ? `Prompt ${promptIndexes.indexOf(selected) + 1}` : 'Reply');
    if (event.clipped) detail = 'Some text is outside this view’s limit.';
  } else if (event.kind === 'compact') {
    title = isFailure(event) ? 'Context compaction failed.' : 'Context compacted.';
  } else if (event.kind === 'error') {
    title = 'The host reported an error.';
  } else if (event.kind === 'subagent') {
    title = isFailure(event) ? 'The subagent reported a failure.' : 'Subagent activity recorded.';
  } else if (event.kind === 'check') {
    const noun = event.test ? 'test run' : 'check';
    if (isFailure(event)) {
      const first = !state.partial && !state.events.slice(start, selected).some(item => item.kind === 'check' && !!item.test === !!event.test);
      title = `The ${first ? 'first ' : ''}${noun} failed.`;
      const again = state.events.findIndex((other, i) => i > selected && i < end && other.retryOf === event.seq);
      if (again > selected) {
        const between = state.events.slice(selected + 1, again);
        const edits = between.filter(other => other.kind === 'edit' && other.outcome === 'completed').length;
        if (edits) detail = `${edits === 1 ? 'One edit' : count(edits, 'edit')} followed. `;
        const outcome = state.events[again].outcome;
        detail += outcome === 'passed' ? 'The same check passed on the next run.' :
          outcome === 'failed' ? 'The same check failed again.' : 'The same check ran again.';
      }
    } else if (event.outcome === 'passed') {
      title = `The ${noun} passed.`;
    } else if (event.exitCode === 0) {
      title = 'The command exited with code 0.';
      detail = 'No test result was reported.';
    } else if (event.outcome === 'completed') {
      title = 'The tool completed.';
      detail = 'No test result was reported.';
    } else {
      title = event.test ? 'Test invocation' : 'Check invocation';
      detail = 'No outcome recorded.';
    }
  }
  byId('headline').textContent = title;
  byId('detail').textContent = detail;
}

function showConversation(start, end) {
  const rows = byId('rows');
  const key = document.activeElement?.dataset.focus;
  const visible = runs.filter(run => run.start >= start && run.start < end);
  const groups = visible.filter(run => run.end > run.start);
  const allOpen = groups.every(run => expanded.has(state.events[run.start].seq));
  byId('expand').hidden = !groups.length;
  byId('expand').textContent = allOpen ? 'Collapse runs' : 'Expand runs';
  byId('expand').onclick = () => {
    for (const run of groups) {
      const seq = state.events[run.start].seq;
      if (allOpen) expanded.delete(seq);
      else expanded.add(seq);
    }
    showConversation(start, end);
  };
  function row(index, size = 1) {
    const event = state.events[index];
    const active = index <= selected && selected < index + size;
    const button = node('button', undefined, 'row');
    button.dataset.event = index;
    button.dataset.focus = `row-${event.seq}-${size === 1 ? 'event' : 'run'}`;
    if (active) button.setAttribute('aria-current', 'true');
    const text = size === 1 && event.text ? event.text : '';
    const title = node('strong', eventLabel(event, size), isFailure(event) ? 'failure' : '');
    if (event.retry) title.append(node('span', 'Retry', 'badge'));
    button.append(title, node('span', text, 'snippet'), node('time', clock(event.at)));
    button.title = describe(event);
    return button;
  }
  rows.replaceChildren();
  for (const {start: i, end: last} of visible) {
    if (i === last) {
      rows.append(row(i));
      continue;
    }
    const group = node('div', undefined, 'run');
    const seq = state.events[i].seq;
    const open = expanded.has(seq);
    const toggle = node('button', open ? '−' : '+', 'toggle');
    toggle.dataset.focus = `toggle-${seq}`;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', `${open ? 'Collapse' : 'Expand'} ${label(state.events[i])} run`);
    toggle.onclick = () => {
      if (open) expanded.delete(seq);
      else expanded.add(seq);
      showConversation(start, end);
    };
    group.append(row(i, last - i + 1), toggle);
    rows.append(group);
    if (open) {
      const items = node('div', undefined, 'items');
      for (let j = i; j <= last; j++) items.append(row(j));
      rows.append(items);
    }
  }
  if (key?.startsWith('row-') || key?.startsWith('toggle-')) restoreFocus(key);
}

function drawGlance() {
  const recent = byId('recent');
  const key = document.activeElement?.dataset.focus;
  recent.replaceChildren();
  for (const {start, end} of runs.slice(-6)) {
    const event = state.events[end];
    const color = isFailure(event) ? 'failed' : event.outcome === 'passed' ? 'passed' : event.kind;
    const chip = node('button', eventLabel(event, end - start + 1), `block ${color}`);
    chip.dataset.event = end;
    chip.dataset.focus = `recent-${event.seq}`;
    chip.title = describe(event);
    recent.append(chip);
  }
  if (key?.startsWith('recent-')) {
    (recent.querySelector(`[data-focus="${key}"]`) ?? byId('layout')).focus({preventScroll: true});
  }
  const last = state.events.at(-1);
  const latest = byId('last-event');
  latest.className = isFailure(last) ? 'failure' : '';
  latest.textContent = describe(last) === label(last) ? '' : describe(last);
}

function select(index, follow = false) {
  if (index < 0 || index >= state.events.length) return;
  selected = index;
  following = follow;
  if (!following) compact = false;
  byId('activity').dataset.compact = String(compact);
  byId('layout').textContent = compact ? 'Full trail' : 'Compact view';
  if (compact) {
    byId('rows').replaceChildren();
    byId('map').replaceChildren();
    byId('headline').textContent = byId('detail').textContent = '';
    drawGlance();
    return;
  }
  const pos = promptIndexes.findLastIndex(i => i <= selected);
  const start = promptIndexes[pos] ?? 0;
  const end = promptIndexes[pos + 1] ?? state.events.length;
  byId('position').textContent = pos < 0 ? 'Activity' : `Prompt ${pos + 1} of ${promptIndexes.length}`;
  byId('before').disabled = pos <= 0;
  byId('after').disabled = pos >= promptIndexes.length - 1;
  byId('latest').textContent = state.live ? following ? 'Following latest' : 'Follow latest' : 'Latest prompt';
  byId('latest').hidden = !state.live && !promptIndexes.length;
  if (state.live) byId('latest').setAttribute('aria-pressed', String(following));
  else byId('latest').removeAttribute('aria-pressed');
  byId('prev').disabled = index === 0;
  byId('next').disabled = index === state.events.length - 1;
  drawMap(true);
  inspect(start, end);
  showConversation(start, end);
}

function nextMoment(key) {
  const match = matches[key];
  let i = state.events.findIndex((event, i) => i > selected && match(event));
  if (i < 0) i = state.events.findIndex(match);
  if (i >= 0) select(i);
}

function latest() {
  select(promptIndexes.at(-1) ?? state.events.length - 1, true);
}

function render(next, reset = false) {
  const seq = !reset && state.events[selected]?.seq;
  state = next;
  if (reset) {
    expanded.clear();
    following = true;
    byId('viewport').scrollLeft = 0;
  }
  promptIndexes = [];
  state.events.forEach((event, i) => { if (event.kind === 'prompt') promptIndexes.push(i); });
  runs = foldEvents(state.events);
  byId('host').textContent = names[state.provider];
  const empty = !state.events.length;
  byId('totals').textContent = empty ? '' : [promptIndexes.length && count(promptIndexes.length, 'prompt'), count(state.events.length, 'event')].filter(Boolean).join(' · ');
  byId('activity').hidden = empty;
  byId('empty').hidden = !empty;
  updateTime();
  if (empty) {
    const picking = byId('file') && !state.unavailable && !state.captured;
    byId('emptyTitle').textContent = picking ? 'Only this view reads the file' : state.unavailable ? 'Trail unavailable' : 'No activity yet';
    byId('emptyBody').textContent = picking ? 'Choose one file yourself. Its contents stay in this view and are not sent to the model.' :
      state.unavailable ? 'No verified session history is available. Check local host access.' :
        state.live ? 'This view will update when the host reports activity.' : 'No supported events in this snapshot.';
    byId('recent').replaceChildren();
    byId('last-event').textContent = byId('usage').textContent = byId('when').textContent = '';
    byId('position').textContent = '';
    byId('expand').onclick = null;
    for (const key of Object.keys(matches)) byId(key).textContent = '';
    byId('rows').replaceChildren();
    byId('map').replaceChildren();
    byId('headline').textContent = byId('detail').textContent = '';
    return;
  }
  for (const [key, match] of Object.entries(matches)) {
    const size = state.events.filter(match).length;
    byId(key).hidden = !size;
    byId(key).textContent = `${momentNames[key]}  ${size}`;
  }
  const usage = state.usage;
  const stats = [];
  for (const [key, name] of [['totalTokens', 'tokens'], ['inputTokens', 'input'], ['outputTokens', 'output']]) {
    if (usage[key] !== undefined) stats.push(`${number(usage[key])} ${name}`);
  }
  if (usage.contextTokens !== undefined) {
    stats.push(`${number(usage.contextTokens)}${usage.contextWindow ? ` / ${number(usage.contextWindow)}` : ''} context`);
  } else if (usage.contextPercent !== undefined) stats.push(`${number(usage.contextPercent)}% context`);
  else if (usage.contextWindow) stats.push(`${number(usage.contextWindow)} context window`);
  byId('usage').textContent = stats.length ? `Reported · ${stats.join(' · ')}` : '';
  const kept = state.events.findIndex(event => event.seq === seq);
  if (following || kept === -1) latest();
  else select(kept);
}

byId('prev').onclick = () => select(selected - 1);
byId('next').onclick = () => select(selected + 1);
byId('before').onclick = () => select(promptIndexes[promptIndexes.findLastIndex(i => i <= selected) - 1] ?? -1);
byId('after').onclick = () => select(promptIndexes.find(i => i > selected) ?? -1);
byId('latest').onclick = () => state.live && following ? select(selected) : latest();
byId('layout').onclick = () => {
  compact = !compact;
  if (compact) latest();
  else select(selected, following);
};
for (const key of Object.keys(matches)) byId(key).onclick = () => nextMoment(key);
document.addEventListener('click', event => {
  const button = event.target.closest('[data-event]');
  if (button) {
    const fromCompact = compact;
    select(Number(button.dataset.event));
    if (fromCompact) byId('layout').focus({preventScroll: true});
  }
});
document.addEventListener('keydown', event => {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || !state.events.length) return;
  const key = event.key.toLowerCase();
  const index = event.target.closest?.('[data-event]')?.dataset.event;
  if (index && (key === 'enter' || key === ' ') && byId('map').contains(event.target)) select(Number(index));
  else if (key === 'arrowleft') select(selected - 1);
  else if (key === 'arrowright') select(selected + 1);
  else if (key === '[' || key === ']') byId(key === '[' ? 'before' : 'after').click();
  else if (key === 'home') select(0);
  else if (key === 'end') latest();
  else if (key === 'f' || key === 'r' || key === 'c') nextMoment({f: 'fail', r: 'retry', c: 'compact'}[key]);
  else return;
  event.preventDefault();
});

new ResizeObserver(() => { if (state.events.length && !compact) drawMap(true); }).observe(byId('viewport'));
