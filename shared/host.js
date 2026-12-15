let appReady = false;
let appId = 1;
let generation = 0;

function updateTime() {
  const old = !state.live && Date.now() - state.capturedAt > 15 * 60 * 1000;
  const mode = state.live && !state.stale ? 'Live' : 'Snapshot';
  byId('timing').textContent = `${mode} · ${clock(state.capturedAt)}`;
  byId('timing').title = new Date(state.capturedAt).toLocaleString();
  const notices = [];
  if (state.partial) notices.push('Partial history · Showing available events only.');
  if (state.stale || old) notices.push(state.live ? 'Disconnected · Reopen for live updates.' : 'This snapshot may be out of date. Reopen to refresh.');
  byId('notices').textContent = notices.join(' ');
}

function link(text, href) {
  const anchor = node('a', text);
  anchor.href = href;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  if (embeddedApp) anchor.onclick = event => {
    event.preventDefault();
    if (appReady && event.isTrusted) sendApp({id: ++appId, method: 'ui/open-link', params: {url: href}});
    byId('fallback').open = true;
  };
  return anchor;
}

function desktop(links) {
  if (!links) return;
  byId('handoff').append(link('Open in Faros Desktop ↗', links.primary));
  const fallback = node('details');
  fallback.id = 'fallback';
  fallback.append(node('summary', 'Can’t open Desktop?'), node('p', 'Open Faros Desktop and go to Sessions today. Only sessions already collected by Desktop are available there.'));
  fallback.append(link('Sessions today', links.sessions), link('For You', links.insight), link('Observe', links.observe), link('Download for Mac', links.download));
  byId('manual').append(fallback);
}

function sendApp(message) {
  window.parent.postMessage({jsonrpc: '2.0', ...message}, '*');
}

if (embeddedApp && window.parent !== window) {
  window.addEventListener('message', event => {
    const message = event.data;
    if (event.source !== window.parent || message?.jsonrpc !== '2.0') return;
    if (message.id === 1 && message.result && !appReady) {
      appReady = true;
      sendApp({method: 'ui/notifications/initialized', params: {}});
    }
    const theme = message.result?.hostContext?.theme ?? message.params?.theme;
    if (theme === 'light' || theme === 'dark') document.documentElement.dataset.colorMode = theme;
    // Antigravity can reuse a mounted tab for a different conversation.
    if (message.method === 'ui/notifications/tool-input' || message.method === 'ui/resource-teardown') {
      generation++;
      render(initialTrail, true);
    }
    if (message.method === 'ui/resource-teardown') sendApp({id: message.id, result: {}});
  });
  sendApp({id: 1, method: 'ui/initialize', params: {
    protocolVersion: '2026-01-26', appInfo: {name: 'faros-trail', version: '1.0.0'}, appCapabilities: {}
  }});
}

if (byId('rollout')) {
  const input = byId('rollout');
  const button = byId('inspect-messages');
  const status = byId('inspection-status');
  const hint = status.textContent;
  function hideMessages() {
    generation++;
    render(initialTrail);
    button.textContent = 'Inspect messages locally';
    button.disabled = false;
    status.textContent = hint;
  }
  button.onclick = () => state === initialTrail ? input.click() : hideMessages();
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    input.value = '';
    const current = ++generation;
    button.disabled = true;
    try {
      const events = await inspectCodex(file, initialTrail);
      if (current !== generation) return;
      if (!events) {
        status.textContent = 'This file does not match the snapshot. Choose the original rollout or reopen the trail.';
        return;
      }
      render({...initialTrail, events, partial: clipMessages(events) || initialTrail.partial});
      button.textContent = 'Hide messages';
      status.textContent = 'Message text is visible only in this tab.';
    } catch {
      if (current === generation) status.textContent = 'Cannot verify this local file. Message text remains hidden.';
    } finally {
      button.disabled = false;
    }
  };
  window.addEventListener('pagehide', hideMessages);
}

if (byId('file')) {
  byId('choose').onclick = () => byId('file').click();
  byId('file').onchange = async () => {
    const file = byId('file').files[0];
    if (!file) return;
    const current = ++generation;
    byId('file').value = '';
    render(initialTrail, true);
    try {
      const start = Math.max(0, file.size - 8 * 1024 * 1024);
      const lines = (await file.slice(start).text()).split('\n');
      if (current !== generation) return;
      if (start) lines.shift();
      let partial = start > 0 || lines.length > 5000;
      const records = [];
      for (const line of lines.slice(-5000)) {
        if (!line.trim()) continue;
        try {
          records.push(JSON.parse(line));
        } catch {
          records.push(null);
          partial = true;
        }
      }
      const parsed = parseAntigravity(records);
      const trail = buildTrail({
        provider: 'antigravity', mac: !!initialTrail.links, events: parsed.events, usage: parsed.usage,
        partial: partial || parsed.partial, unavailable: !records.length || !!parsed.unavailable
      });
      byId('locations').open = !trail.events.length;
      render({...trail, captured: true}, true);
    } catch {
      if (current === generation) render({...initialTrail, unavailable: true}, true);
    }
  };
}

desktop(initialTrail.links);
render(initialTrail, true);
if (state.live) {
  const stream = new EventSource(`/events${location.search}`);
  stream.onmessage = event => render(JSON.parse(event.data));
  stream.onerror = () => {
    stream.close();
    state.stale = true;
    updateTime();
  };
  window.addEventListener('pagehide', () => stream.close(), {once: true});
} else {
  setInterval(updateTime, 60000);
}
