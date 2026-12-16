import assert from 'node:assert/strict';
import test from 'node:test';
import hooks from '../dist/claude/faros-trail/hooks/hooks.json' with { type: 'json' };

const root = new URL('../dist/claude/faros-trail/hooks/', import.meta.url);
const { register } = await import(new URL(hooks.modules[0], root));
const pane = 'faros-trail';
const user = (uuid, text) => ({ uuid, role: 'user', text, toolUses: [] });
const assistant = (uuid, toolUses, text = '') => ({ uuid, role: 'assistant', text, toolUses });

function host(rows = []) {
  const state = {
    id: 'native/id ?', info: { platform: 'macos' }, rows, reads: [], timers: new Set(), renders: 0,
    surfaces: [], opens: [], usageReads: 0, toasts: []
  };
  const handlers = new Map();
  register((name, match, fn) => {
    // The 2.1.331 loader rejects the entire module for an unknown event.
    assert.notEqual(name, 'session.load');
    if (!fn) [match, fn] = [{}, match];
    handlers.set(name, { match, fn });
  });
  const emit = async (name, event = {}, next = async e => e) => {
    const hook = handlers.get(name);
    if (!hook || !Object.entries(hook.match).every(([key, value]) =>
      Array.isArray(value) ? value.includes(event[key]) : event[key] === value)) return event;
    return hook.fn(api, event, next);
  };
  const elements = Object.fromEntries(['Box', 'Text', 'Button', 'Link'].map(type =>
    [type, props => ({ type, ...props })]));
  const api = {
    command: { register: async command => { state.command = command; } },
    clock: {
      every(ms, fn) {
        state.timers.add(fn);
        return { cancel: () => state.timers.delete(fn) };
      }
    },
    session: {
      surfaces: async () => state.surfaces,
      id: async () => state.id,
      usage: async () => {
        state.usageReads++;
        return { context: { tokens: 10, window: 100, percent: 10 } };
      },
      info: async () => state.info,
      messages: async range => {
        state.reads.push(range);
        if (state.response) return state.response;
        return state.rows.slice(-range.last);
      }
    },
    ui: {
      open: async options => {
        state.opens.push(options);
        if (state.refuse) throw new Error('private failure detail');
        state.open = { ...options, isShown: true, isPlaced: true };
        if (state.opening) return state.opening;
        return { isPlaced: true };
      },
      close: async ({ id }) => emit('ui.close', { id, origin: {kind: 'plugin'} }),
      panes: async () => state.open ? [state.open] : [],
      toast: message => state.toasts.push(message),
      resolve: () => elements,
      invalidate: name => { assert.equal(name, 'ui.render'); state.renders++; }
    }
  };
  const draw = async (surface = 'terminal', props = {}) => {
    const tree = await emit('ui.render', { component: 'Pane', requestId: pane, props: { bodyColumns: 46, ...props }, surface });
    const controls = new Map();
    const links = [];
    function read(node) {
      if (typeof node === 'string') return node;
      if (node.type === 'Button') controls.set(node.hotkey, node.onPress);
      if (node.type === 'Link') links.push(node.href);
      return node.label ?? node.children.map(read).join(' ');
    }
    const text = read(tree);
    return { text, links, controls };
  };
  const press = async (key, surface = 'terminal') => {
    const action = (await draw(surface)).controls.get(key);
    assert.ok(action, `missing button ${key}`);
    await action({ surface });
    return draw(surface);
  };
  const tick = () => Promise.all([...state.timers].map(fn => fn()));
  const open = () => emit('command.run', { command: pane, origin: { kind: 'composer' } });
  const widget = () => draw('desktop', {placement: 'widget', anchoredEdges: [], bodyColumns: 32});
  const attach = () => emit('session.attach', { surface: 'desktop', clientId: 'local' }, e => {
    state.surfaces = ['desktop'];
    return {clientId: e.clientId};
  });
  return { state, emit, draw, open, press, tick, widget, attach };
}

test('a local Desktop opens once without focus; the widget follows new activity, never the inspector', async () => {
  const h = host([user('q', 'PRIVATE request'), assistant('a', [
    {tool: 'Read', tool_use_id: 'a'}, {tool: 'Read', tool_use_id: 'b'}
  ])]);
  await h.emit('session.start', {surface: 'desktop', isInteractive: false});
  await h.attach();
  assert.deepEqual(h.state.opens, [{id: pane, title: 'Faros Trail', placement: 'widget'}]);
  assert.equal(h.state.timers.size, 1);
  const compact = await h.widget();
  assert.match(compact.text, /Live · 3 events.*You.*Read ×2.*1 prompt/);
  assert.equal(compact.controls.size, 0);
  assert.deepEqual(compact.links, []);
  const expanded = await h.press('i', 'desktop');
  assert.match(expanded.text, /PRIVATE request/);
  assert.ok(expanded.controls.has('f') && expanded.controls.has('q'));
  h.state.rows.push(assistant('test', [
    {tool: 'Bash', tool_use_id: 'c', input: {command: 'npm test'}, isError: true, text: 'PRIVATE result'}
  ]));
  await h.tick();
  const latest = await h.widget();
  assert.match(latest.text, /4 events.*Test ×.*1 failure/);
  assert.doesNotMatch(latest.text, /PRIVATE|Inspect|Faros Desktop|npm test/);
  assert.doesNotMatch((await h.draw('desktop')).text, /PRIVATE/);
  assert.equal(h.state.opens.length, 1);
});

test('late Desktop attachment starts one watch; detaching suspends it and dismissal lasts until manual reopen', async () => {
  const h = host([user('q', 'PRIVATE')]);
  await h.emit('session.start', {surface: null, isInteractive: false});
  assert.equal(h.state.opens.length, 0);
  await Promise.all([h.attach(), h.attach()]);
  assert.equal(h.state.opens.length, 1);
  const reads = h.state.reads.length;
  h.state.surfaces = [];
  await h.emit('session.detach', {surface: 'desktop', reason: 'detach'});
  assert.equal(h.state.timers.size, 0);
  await h.tick();
  assert.equal(h.state.reads.length, reads);
  await h.attach();
  assert.equal(h.state.opens.length, 1);
  assert.equal(h.state.timers.size, 1);
  await h.emit('ui.close', {id: pane, origin: {kind: 'person'}});
  await h.attach();
  await h.emit('classic.SessionStart', {source: 'resume', session_id: h.state.id});
  await h.emit('turn.start', {turnId: 'after-close'});
  assert.equal(h.state.opens.length, 1);
  assert.equal(h.state.timers.size, 0);
  await h.open();
  assert.equal(h.state.open.focus, true);
  assert.equal(h.state.timers.size, 1);
  await h.press('q', 'desktop');
  await h.attach();
  assert.equal(h.state.timers.size, 0);
  assert.equal(h.state.opens.length, 2);
});

test('2.1.331 clear retires in-flight reads and binds the new Desktop session without another module start', async () => {
  const h = host([user('q', 'Previous')]);
  h.state.surfaces = ['terminal', 'desktop'];
  await h.emit('session.start', {surface: null, isInteractive: false});
  const pending = Promise.withResolvers();
  h.state.response = pending.promise;
  const tick = h.tick();
  await new Promise(resolve => setImmediate(resolve));
  await h.emit('session.end', {reason: 'clear', sessionId: h.state.id});
  assert.equal(h.state.timers.size, 0);
  assert.doesNotMatch((await h.widget()).text, /Previous|Live/);
  h.state.id = 'fresh';
  h.state.rows = [user('new', 'New')];
  h.state.response = undefined;
  const result = await h.emit('classic.SessionStart', {source: 'clear', session_id: h.state.id}, () => ({watchPaths: []}));
  assert.deepEqual(result, {watchPaths: []});
  pending.resolve([user('old', 'Old')]);
  await tick;
  assert.equal(h.state.opens.length, 2);
  assert.equal(h.state.timers.size, 1);
  assert.equal(h.state.open.placement, 'widget');
  assert.match((await h.press('i', 'desktop')).text, /New/);
  await h.press('q', 'desktop');
  h.state.id = 'third';
  h.state.rows = [];
  await h.emit('classic.SessionStart', {source: 'fork', session_id: h.state.id});
  assert.equal(h.state.opens.length, 3);
  assert.match((await h.widget()).text, /No activity yet/);
  await h.emit('session.end', {reason: 'unload'});
  assert.equal(h.state.timers.size, 0);
});

test('a resume without classic events waits for the new main thread, then never reads on ordinary turns', async () => {
  const h = host([user('q', 'Previous')]);
  await h.attach();
  await h.press('i', 'desktop');
  const first = h.state.id;
  await h.emit('session.end', {reason: 'resume', sessionId: first});
  await h.emit('turn.start', {turnId: 'before-bind'});
  assert.equal(h.state.timers.size, 0);
  h.state.id = 'resumed';
  h.state.rows = [user('p', 'Current')];
  await h.emit('turn.start', {agentId: 'child', turnId: 'side'});
  assert.equal(h.state.opens.length, 1);
  await h.emit('turn.start', {turnId: 'main'});
  const reads = h.state.reads.length;
  await h.emit('turn.start', {turnId: 'again'});
  await h.emit('classic.SessionStart', {source: 'compact', session_id: h.state.id});
  assert.equal(h.state.opens.length, 2);
  assert.equal(h.state.reads.length, reads);
  assert.equal(h.state.timers.size, 1);
  assert.doesNotMatch((await h.draw('desktop')).text, /Previous|Current/);
  assert.match((await h.press('i', 'desktop')).text, /Current/);
  await h.press('q', 'desktop');
  await h.emit('session.end', {reason: 'resume', sessionId: 'resumed'});
  h.state.id = first;
  await h.emit('classic.SessionStart', {source: 'resume', session_id: first});
  assert.equal(h.state.timers.size, 1);
  await h.emit('session.end', {reason: 'resume', sessionId: first});
  h.state.id = 'resumed';
  await h.emit('turn.start', {turnId: 'return'});
  assert.equal(h.state.timers.size, 0);
  assert.equal(h.state.opens.length, 3);
});

test('headless, non-Desktop, hosted and remote sessions never auto-open or read usage or messages', async () => {
  for (const [surface, info] of [
    [null, {}], ['terminal', {}], ['vscode', {}], ['mobile', {}],
    ['desktop', {isHosted: true}], ['desktop', {isWorkspaceRemote: true}], ['desktop', undefined]
  ]) {
    const h = host([user('p', 'PRIVATE')]);
    h.state.info = info;
    h.state.surfaces = surface ? [surface] : [];
    await h.emit('session.start', {surface, isInteractive: surface === 'terminal'});
    if (surface) await h.emit('session.attach', {surface, clientId: 'other'});
    await h.tick();
    assert.equal(h.state.opens.length, 0);
    assert.equal(h.state.timers.size, 0);
    assert.equal(h.state.usageReads, 0);
    assert.deepEqual(h.state.reads, []);
  }
});

test('refused or closed-in-flight desktop opens have no reader or timer', async () => {
  const h = host([user('p', 'PRIVATE')]);
  h.state.refuse = true;
  await h.attach();
  assert.equal(h.state.timers.size, 0);
  assert.doesNotMatch(h.state.toasts.join(''), /private/i);
  h.state.refuse = false;
  const pending = Promise.withResolvers();
  h.state.opening = pending.promise;
  const opening = h.attach();
  await new Promise(resolve => setImmediate(resolve));
  await h.emit('ui.close', {id: pane, origin: {kind: 'person'}});
  pending.resolve({isPlaced: true});
  await opening;
  await h.attach();
  assert.equal(h.state.timers.size, 0);
  assert.deepEqual(h.state.reads, []);
});

test('a change to remote access removes all previous widget rows and stops message and usage reads', async () => {
  const h = host([user('p', 'PRIVATE text'), assistant('a', [{tool: 'Read'}])]);
  await h.attach();
  assert.match((await h.widget()).text, /Read/);
  const reads = h.state.reads.length;
  const usage = h.state.usageReads;
  h.state.info = {isWorkspaceRemote: true};
  await h.tick();
  const card = await h.widget();
  assert.match(card.text, /Unavailable/);
  assert.doesNotMatch(card.text, /Read|PRIVATE/);
  assert.equal(h.state.reads.length, reads);
  assert.equal(h.state.usageReads, usage);
  assert.equal(card.controls.size, 0);
});

test('on-demand pane folds tools and preserves an inspected prompt while live rows arrive', async () => {
  const h = host([
    user('q1', 'Synthetic prompt\x1b'),
    assistant('a1', ['a', 'b'].map(id => ({
      tool: 'Read', input: { file_path: 'private-argument' }, tool_use_id: id, text: 'private-result'
    }))),
    { ...user('u2', 'not a prompt'), toolResults: [{ tool_use_id: 'b', text: 'private-result', isError: false }] }
  ]);
  await h.emit('session.start');
  assert.equal(h.state.command.name, pane);
  assert.equal(h.state.command.immediate, true);
  assert.equal(h.state.timers.size, 0);
  assert.deepEqual(h.state.reads, []);
  const other = { component: 'Pane', requestId: 'other' };
  assert.equal(await h.emit('ui.render', other), other);
  assert.deepEqual(await h.open(), {});
  assert.equal(h.state.open.focus, true);
  assert.equal(h.state.open.closeOnEscape, true);
  const { text, links } = await h.draw();
  assert.match(text, /Context: 10 \/ 100 \(10%\)/);
  assert.match(text, /1\/3 · Prompt · following/);
  assert.doesNotMatch(text, /private-|Synthetic|not a prompt/);
  assert.deepEqual(links, []);
  assert.match((await h.press('j')).text, /Read ×2/);
  assert.doesNotMatch((await h.press('e')).text, /Read ×2/);
  assert.match((await h.press('k')).text, /2\/3 · Read/);
  assert.match((await h.press('e')).text, /Read ×2/);
  assert.match((await h.press('p')).text, /Synthetic prompt/);
  assert.doesNotMatch((await h.draw('desktop')).text, /Synthetic/);
  h.state.rows.push(assistant('a2', [], 'Synthetic reply'));
  await h.tick();
  assert.match((await h.draw()).text, /Synthetic prompt/);
  assert.doesNotMatch((await h.draw()).text, /\x1b|Synthetic reply/);
  h.state.rows.push(user('q2', 'New prompt'), assistant('a3', [], 'Synthetic reply'));
  await h.tick();
  assert.match((await h.press('f')).text, /Prompt · following/);
  assert.match((await h.press('i')).text, /New prompt/);
  await h.press('j');
  assert.match((await h.press('i')).text, /Synthetic reply/);
  assert.doesNotMatch((await h.press('k')).text, /Synthetic/);
  assert.match((await h.press('j')).text, /Reply/);
});

test('only an Agent with evidence of running receives a subagent lane', async () => {
  const h = host([assistant('a', [{tool: 'Agent', tool_use_id: '1', isError: true}])]);
  await h.open();
  assert.doesNotMatch((await h.draw()).text, /Subagents/);
  h.state.rows.push(assistant('b', [{tool: 'Agent', tool_use_id: '2', agentId: 'private-child', durationMs: 100}]));
  await h.tick();
  const {text} = await h.draw();
  assert.match(text, /Subagents/);
  assert.doesNotMatch(text, /private-child/);
});

test('jump targets use tool evidence and observed main-session compaction, never result prose', async () => {
  const check = id => ({ tool: 'Bash', tool_use_id: id, input: { command: 'node --test private.mjs' } });
  const h = host([
    assistant('a', [check('1')]),
    { ...user('b', ''), toolResults: [{ tool_use_id: '1', isError: true, text: 'sensitive' }] },
    assistant('c', [{ ...check('2'), result: { exitCode: 0 }, text: 'tests passed!' }]),
    assistant('d', [{ ...check('3'), text: '# tests 2\n# suites 0\n# pass 2\n# fail 0' }])
  ]);
  await h.open();
  assert.match((await h.draw()).text, /Test · passed/);
  assert.match((await h.press('x')).text, /Test · failed/);
  const retry = await h.press('r');
  assert.match(retry.text, /Test · retry · completed · exit 0/);
  assert.doesNotMatch(retry.text, /sensitive|private|passed/);
  assert.ok(!retry.controls.has('c'));
  const compact = { door: 'compaction', uuid: 'summary', message: { type: 'user' } };
  assert.equal(await h.emit('session.append', compact), compact);
  h.state.rows = [user('summary', 'private summary'), user('next', 'Another request')];
  await h.tick();
  const result = await h.press('c');
  assert.match(result.text, /Partial.*Compact/);
  assert.doesNotMatch(result.text, /private/);
  assert.ok(!result.controls.has('x') && !result.controls.has('r'));
});

test('overlapping checks and subagent compactions do not create main-session milestones', async () => {
  const check = { tool: 'Bash', input: { command: 'npm test' } };
  const h = host([
    assistant('a', [{ ...check, tool_use_id: '1' }, { ...check, tool_use_id: '2' }]),
    { ...user('b', ''), toolResults: [{ tool_use_id: '1', isError: true, text: 'failure' }] }
  ]);
  await h.open();
  await h.emit('session.append', { door: 'compaction', agentId: 'child', uuid: 'c', message: { type: 'user' } });
  h.state.rows.push(user('c', 'Next'));
  await h.tick();
  const { controls } = await h.draw();
  assert.ok(controls.has('x') && !controls.has('r') && !controls.has('c'));
});

test('bounded reads only while visible; session swaps and closes retire pending work', async () => {
  const h = host(Array.from({ length: 500 }, (_, i) => user(`p${i}`, 'Previous')));
  await h.open();
  assert.match((await h.draw()).text, /Partial/);
  assert.ok(h.state.reads[0].last > 1 && h.state.reads[0].last < 500);
  await h.tick();
  assert.deepEqual(h.state.reads[1], { last: 1 });
  h.state.open.isShown = false;
  await h.tick();
  assert.equal(h.state.reads.length, 2);
  h.state.open.isShown = true;
  const pending = Promise.withResolvers();
  h.state.response = pending.promise;
  const refresh = h.tick();
  await new Promise(resolve => setImmediate(resolve));
  await h.emit('session.end', {reason: 'resume', sessionId: h.state.id});
  h.state.id = 'different';
  await h.emit('classic.SessionStart', {source: 'resume', session_id: h.state.id});
  const renders = h.state.renders;
  pending.resolve([user('old', 'Old')]);
  await refresh;
  assert.equal(h.state.renders, renders);
  assert.equal(h.state.timers.size, 0);
  assert.doesNotMatch((await h.draw()).text, /Live|Previous|Old/);
  h.state.response = null;
  await h.open();
  await h.open();
  assert.equal(h.state.timers.size, 1);
  await h.press('q');
  assert.equal(h.state.timers.size, 0);
});

test('failed reads are sanitized and stale data does not cross session IDs', async () => {
  const h = host([user('1', 'Old')]);
  await h.open();
  await h.press('p');
  h.state.response = { deny: 'private reason' };
  await h.tick();
  assert.match((await h.draw()).text, /Stale/);
  h.state.id = 'another';
  await h.tick();
  const { text } = await h.draw();
  assert.match(text, /Unavailable/);
  assert.doesNotMatch(text, /Old|private reason/);
  h.state.response = [];
  await h.tick();
  assert.match((await h.draw()).text, /No activity/);
});

test('Mac links require a gesture, bind only the session ID and have a manual fallback', async () => {
  const h = host([assistant('message', [{ tool: 'Agent', agentId: 'child', tool_use_id: 'tool' }])]);
  await h.open();
  const link = 'faros://dashboard?view=trail&provider=claude&external_id=native%2Fid%20%3F';
  const terminal = await h.press('d');
  assert.ok(terminal.links.includes(link));
  assert.ok(terminal.text.includes(link));
  const desktop = await h.press('d', 'desktop');
  assert.ok(desktop.text.includes(link));
  assert.deepEqual(desktop.links, ['https://www.faros.ai/platform/desktop-download']);
  h.state.id = undefined;
  await h.tick();
  assert.ok((await h.press('d')).links.includes('faros://dashboard'));
  h.state.info = { platform: 'linux' };
  await h.tick();
  assert.ok(!(await h.draw()).controls.has('d'));
  h.state.info = { platform: 'macos', isWorkspaceRemote: true };
  await h.tick();
  assert.ok(!(await h.draw()).controls.has('d'));
});
