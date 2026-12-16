let appReady = false;
let appId = 1;
let generation = 0;
let invocation;
let snapshotTimer;
const resetPicker = byId('file') ? bindPicker() : null;

function updateTime() {
  const old = !state.live && Date.now() - state.capturedAt > 15 * 60 * 1000;
  const mode = state.paused ? 'Paused' : state.live && !state.stale ? 'Live' : 'Snapshot';
  byId('timing').textContent = resetPicker && !state.captured ? 'Choose a file' : `${mode} · ${clock(state.capturedAt)}`;
  byId('timing').title = new Date(state.capturedAt).toLocaleString();
  const notices = [];
  if (state.partial) notices.push('Partial history · Showing available events only.');
  if (state.stale || old && (!resetPicker || state.captured)) {
    notices.push(state.live ? 'Disconnected · Reopen for live updates.' : resetPicker
      ? 'This snapshot may be out of date. Reselect the file to refresh.' : 'This snapshot may be out of date. Reopen to refresh.');
  }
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
    const context = message.result?.hostContext ?? message.params;
    const theme = context?.theme;
    if (theme === 'light' || theme === 'dark') document.documentElement.dataset.colorMode = theme;
    // Some hosts keep the tab mounted across invocations. A new invocation
    // can only clear a selection, never supply a file or bind a session.
    const next = context?.toolInfo?.id;
    if (message.method === 'ui/notifications/tool-input' ||
        (next !== undefined && invocation !== undefined && next !== invocation)) resetPicker?.();
    if (next !== undefined) invocation = next;
    if (message.method === 'ui/resource-teardown') {
      resetPicker?.();
      clearInterval(snapshotTimer);
      sendApp({id: message.id, result: {}});
    }
  });
  sendApp({id: 1, method: 'ui/initialize', params: {
    protocolVersion: '2026-01-26', appInfo: {name: 'faros-trail', version: '1.1.0'},
    appCapabilities: {availableDisplayModes: ['inline', 'fullscreen']}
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

compact = embeddedApp || (initialTrail.live && window.innerWidth <= 700);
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
  snapshotTimer = setInterval(updateTime, 60000);
  window.addEventListener('pagehide', () => clearInterval(snapshotTimer), {once: true});
}
