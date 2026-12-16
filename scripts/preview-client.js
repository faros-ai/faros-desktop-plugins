const modes = {
  copilot: 'Canvas · Simulated live events',
  claude: 'Activity panel · Browser illustration',
  codex: 'Thread panel · Sample rollout',
  antigravity: 'Side pane · Sample transcript'
};
const action = byId('sample-action');
let alternate = false;

function updateTime() {
  byId('timing').textContent = modes[state.provider];
}

// Use the native widget's projection without invoking a mod.
const paneEvents = samples.claude.events;
const panePrompts = paneEvents.flatMap((event, i) => event.kind === 'prompt' ? [i] : []);
let cursor;
let inspecting;
function minimizePane(minimized) {
  byId('rail').hidden = !minimized;
  document.querySelector('.terminal').hidden = minimized;
  action.hidden = minimized;
  inspecting = false;
  if (minimized) {
    const summary = widgetSummary(samples.claude, foldEvents(paneEvents), 36);
    byId('widget-heading').textContent = summary.heading;
    const steps = byId('widget-steps');
    steps.replaceChildren();
    summary.activity.forEach(({kind, label, outcome}, i) => {
      if (i) steps.append(' › ');
      steps.append(node('strong', label, outcome ?? kind));
    });
    byId('widget-status').textContent = summary.detail;
  } else {
    drawPane();
  }
}
byId('restore').onclick = () => minimizePane(false);
byId('minimize').onclick = () => minimizePane(true);

function drawPane() {
  const groups = alternate ? paneEvents.map((event, i) => ({start: i, end: i})) : foldEvents(paneEvents);
  const index = groups.findIndex(group => cursor <= group.end);
  const group = groups[index];
  const event = paneEvents[cursor];
  const {contextTokens, contextWindow} = samples.claude.usage;
  byId('context').textContent = `Context: ${number(contextTokens)} / ${number(contextWindow)}`;
  const lanes = byId('lanes');
  lanes.replaceChildren();
  for (const name of ['You', 'Agent']) {
    const lane = node('div', undefined, 'lane');
    lane.append(node('span', name));
    groups.forEach(({start, end}, i) => {
      const step = paneEvents[end];
      const you = step.kind === 'prompt';
      const status = isFailure(step) ? 'failed' : step.outcome === 'passed' ? 'passed' : step.kind;
      const cell = node('span', '', status);
      if ((name === 'You') === you) {
        cell.textContent = you ? '●' : eventLabel(step, end - start + 1);
        if (i === index) cell.setAttribute('aria-current', 'true');
      }
      lane.append(cell);
    });
    lanes.append(lane);
  }
  lanes.querySelector('[aria-current]').scrollIntoView({block: 'nearest', inline: 'center'});
  byId('step').textContent = [
    `${cursor + 1}/${paneEvents.length}`, eventLabel(event, group.end - group.start + 1),
    event.retry && 'retry', event.outcome
  ].filter(Boolean).join(' · ');
  byId('message').textContent = inspecting && event.text ? event.text : '';
  const inspect = document.querySelector('[data-key=i]');
  inspect.disabled = !event.text;
  inspect.textContent = inspecting ? 'Hide' : 'Inspect';
  byId('keys').onclick = e => {
    const key = e.target.dataset.key;
    if (!key) return;
    inspecting = key === 'i' && !inspecting;
    if (key === 'j' || key === 'k') cursor = groups[index + (key === 'j' ? 1 : -1)]?.end ?? cursor;
    if (key === 'p' || key === 'n') {
      cursor = key === 'p' ? panePrompts.findLast(i => i < cursor) ?? panePrompts.at(-1)
        : panePrompts.find(i => i > cursor) ?? panePrompts[0];
      inspecting = true;
    }
    if (key === 'x' || key === 'r') cursor = paneEvents.findIndex(key === 'x' ? isFailure : matches.retry);
    drawPane();
  };
}

function choose(provider) {
  alternate = false;
  compact = provider !== 'claude' && (provider !== 'copilot' || window.innerWidth <= 700);
  for (const tab of byId('hosts').children) tab.setAttribute('aria-pressed', String(tab.dataset.host === provider));
  const sample = samples[provider];
  const pane = provider === 'claude';
  byId('pane').hidden = !pane;
  document.querySelector('footer').hidden = pane;
  action.disabled = false;
  action.hidden = false;
  if (pane) {
    render({...sample, events: []}, true);
    byId('empty').hidden = true;
    cursor = panePrompts.at(-1);
    inspecting = false;
    action.textContent = 'Expand runs';
    action.onclick = () => {
      alternate = !alternate;
      action.textContent = alternate ? 'Fold runs' : 'Expand runs';
      drawPane();
    };
    minimizePane(true);
  } else if (provider === 'codex') {
    const redacted = {...sample, events: sample.events.map(({text, ...event}) => event)};
    render(redacted, true);
    action.textContent = 'Inspect sample messages';
    action.onclick = () => {
      alternate = !alternate;
      if (alternate) compact = false;
      render(alternate ? sample : redacted);
      byId('timing').textContent = alternate ? 'Thread panel · Sample text visible' : modes.codex;
      action.textContent = alternate ? 'Hide messages' : 'Inspect sample messages';
    };
  } else if (provider === 'antigravity') {
    render(sample, true);
    action.textContent = 'Choose search sample';
    action.onclick = () => {
      alternate = !alternate;
      compact = true;
      render(alternate ? samples.alternate : sample, true);
      action.textContent = alternate ? 'Choose menu sample' : 'Choose search sample';
    };
  } else {
    render(sample, true);
    action.textContent = 'Simulate live update';
    action.onclick = () => {
      render({...sample, events: [...sample.events, ...samples.update]});
      action.textContent = 'Update received';
      action.disabled = true;
    };
  }
}

byId('hosts').onclick = event => {
  if (event.target.dataset.host) choose(event.target.dataset.host);
};
byId('reset').onclick = () => choose(state.provider);
byId('theme').onclick = event => {
  const root = document.documentElement;
  const dark = root.dataset.colorMode === 'dark';
  root.dataset.colorMode = dark ? 'light' : 'dark';
  event.target.textContent = dark ? 'Dark theme' : 'Light theme';
};
document.addEventListener('keydown', event => {
  if (byId('pane').hidden || event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key.toLowerCase();
  const command = {arrowleft: 'k', arrowright: 'j', '[': 'p', ']': 'n', f: 'x'}[key] ?? key;
  if (!/^[kjipnxre]$/.test(command)) return;
  event.preventDefault();
  if (!byId('rail').hidden) minimizePane(false);
  if (key === 'e') return action.click();
  document.querySelector(`[data-key="${command}"]`).click();
});
choose('copilot');
