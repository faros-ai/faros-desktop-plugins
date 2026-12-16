// File objects and read-only handles stay inside this page. Never accept a
// file, path or session ID from a tool call, host message or server environment.
function bindPicker() {
  const input = byId('file');
  const choose = byId('choose');
  const once = byId('once');
  const refresh = byId('refresh');
  const clear = byId('clear-file');
  const status = byId('file-status');
  const label = choose.textContent;
  const limit = 8 * 1024 * 1024;
  let canFollow = typeof window.showOpenFilePicker === 'function' && !!window.crypto?.subtle;
  let current;
  let timer;
  let inView = true;

  function choiceHint() {
    return canFollow ? 'Follow one file while visible, or choose a one-time snapshot.' : 'One-time snapshot. Reselect the file for updates.';
  }

  function reset(message = choiceHint()) {
    clearInterval(timer);
    current = undefined;
    input.value = '';
    input.onchange = null;
    clear.hidden = refresh.hidden = true;
    choose.textContent = label;
    once.hidden = !canFollow;
    byId('locations').open = true;
    status.textContent = message;
    compact = embeddedApp;
    render(initialTrail, true);
  }

  // Re-read only the bounded bytes we saw before. A replacement, truncation
  // or rewrite must not silently turn into a different conversation.
  async function fingerprint(file, end) {
    const offset = Math.max(0, end - limit);
    const header = initialTrail.provider === 'codex' ? Math.min(offset, 1024 * 1024) : 0;
    const block = new Blob([file.slice(0, header), file.slice(offset, end)]);
    const digest = await window.crypto.subtle.digest('SHA-256', await block.arrayBuffer());
    return new Uint8Array(digest).join('.');
  }

  async function projectFile(file) {
    const offset = Math.max(0, file.size - limit);
    const text = await file.slice(offset).text();
    if (initialTrail.provider === 'codex') {
      const head = offset ? await file.slice(0, 1024 * 1024).text() : text.slice(0, 1024 * 1024);
      const meta = codexMeta(head.split('\n', 1)[0]);
      if (!meta) return;
      const batch = codexWindow(text);
      const parsed = projectCodex({meta, records: batch.records, partial: !!offset || batch.partial},
        {classifyTool, codexTurn, testOutcome});
      if (parsed) parsed.windowed = !!offset || batch.windowed;
      return parsed;
    }
    const lines = text.split('\n');
    if (offset) lines.shift();
    const records = [];
    for (const line of lines.slice(-5000)) {
      if (!line.trim()) continue;
      try {
        records.push(JSON.parse(line));
      } catch {
        records.push(null); // Break positional tool pairing at a damaged row.
      }
    }
    const parsed = parseAntigravity(records);
    parsed.windowed = !!offset || lines.length > 5000;
    parsed.partial ||= parsed.windowed;
    return parsed;
  }

  const visible = () => !document.hidden && inView;
  async function read(selection, snapshot, force = false) {
    if (selection !== current || selection.busy || !visible()) return;
    selection.busy = true;
    try {
      const file = snapshot ?? await selection.handle.getFile();
      if (selection !== current || !visible()) return;
      const previous = selection.previous;
      if (previous) {
        if (!force && previous.size === file.size && previous.modified === file.lastModified) {
          state.capturedAt = Date.now();
          state.paused = false;
          updateTime();
          return;
        }
        if (file.size < previous.size || await fingerprint(file, previous.size) !== previous.digest) {
          if (selection === current) reset('The file was replaced or rewritten. Choose it again to continue.');
          return;
        }
      }
      if (selection !== current || !visible()) return;
      const parsed = await projectFile(file);
      if (selection !== current || !visible()) return;
      if (!parsed || parsed.unavailable || !file.size) {
        reset('No supported session in this file. Check the file and choose again.');
        return;
      }
      const live = !!selection.handle;
      if (live) {
        const digest = await fingerprint(file, file.size);
        if (selection !== current || !visible()) return;
        selection.previous = {size: file.size, modified: file.lastModified, digest};
      }
      const next = buildTrail({
        provider: initialTrail.provider, mac: !!initialTrail.links, live,
        events: parsed.events, usage: parsed.usage, partial: parsed.partial
      });
      // When the tail window slides, row numbers may no longer name the same events.
      const resetPosition = !previous || parsed.windowed;
      render({...next, captured: true}, resetPosition);
      byId('locations').open = false;
      clear.hidden = false;
      refresh.hidden = !live;
      choose.textContent = live ? 'Change file' : 'Reselect to refresh';
      once.hidden = !canFollow || !live;
      status.textContent = live ? 'Following the selected file while visible.' : 'Snapshot only. Reselect the file for updates.';
    } catch {
      if (selection === current) reset('File access ended. Choose a local file again.');
    } finally {
      selection.busy = false;
    }
  }

  function resume() {
    clearInterval(timer);
    const selection = current;
    if (!selection?.handle) return;
    if (!visible()) {
      if (state.captured) state.paused = true;
      updateTime();
      return;
    }
    timer = setInterval(() => read(selection), 3000);
    return read(selection, undefined, true);
  }

  function selectOnce(event) {
    if (!event.isTrusted) return;
    reset();
    const selection = current = {};
    input.onchange = change => {
      if (!change.isTrusted || current !== selection) return;
      const file = input.files[0];
      input.value = '';
      if (file) return read(selection, file);
    };
    input.click();
  }

  choose.onclick = async event => {
    if (!event.isTrusted) return;
    if (!canFollow || state.captured && !state.live) return selectOnce(event);
    reset();
    const selection = current = {};
    try {
      const [handle] = await window.showOpenFilePicker({multiple: false, types: [
        {description: 'Session log', accept: {'application/json': ['.jsonl', '.ndjson']}}
      ]});
      if (current !== selection) return;
      selection.handle = handle;
      return resume();
    } catch (error) {
      if (current !== selection || error.name === 'AbortError') return;
      canFollow = false;
      reset('Live access is unavailable here. Choose a file again for a snapshot.');
    }
  };
  once.hidden = !canFollow;
  status.textContent = choiceHint();
  once.onclick = selectOnce;
  refresh.onclick = event => {
    if (event.isTrusted && current?.handle) return read(current, undefined, true);
  };
  clear.onclick = () => reset();
  document.addEventListener('visibilitychange', resume);
  if (typeof IntersectionObserver === 'function') {
    const observer = new IntersectionObserver(([entry]) => {
      if (inView === entry.isIntersecting) return;
      inView = entry.isIntersecting;
      resume();
    });
    observer.observe(document.documentElement);
    window.addEventListener('pagehide', () => observer.disconnect(), {once: true});
  }
  window.addEventListener('pagehide', () => reset());
  return reset;
}
