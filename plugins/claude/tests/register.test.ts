import {expect, mock, test} from 'claude-code/testing';

test('Desktop mounts a private activity widget on late attach and rebinds after clear', async ($, on) => {
  mock.clock(on);
  const opens: string[] = [];
  let sessionId = 'synthetic';
  let attached = false;
  on('session.start', () => ({cwd: '/fixture'}));
  on('session.surfaces', () => ({value: attached ? ['desktop'] : []}));
  on('session.attach', ($, e) => {
    attached = true;
    return {clientId: e.clientId};
  });
  on('session.end', ($, e) => ({sessionId: e.sessionId}));
  on('classic.SessionStart', () => ({}));
  on('command.register', ($, e) => ({value: {command: e.name}}));
  on('session.id', () => ({value: sessionId}));
  on('session.info', () => ({value: {platform: 'macos', isHosted: false, transcriptPath: ''}}));
  on('session.usage', () => ({value: {startedAt: 0, context: {window: 200}, rateLimits: []}}));
  on('session.messages', () => ({value: sessionId === 'synthetic' ? [
    {role: 'user', uuid: 'p', text: 'Private fixture', toolUses: []},
    {role: 'assistant', uuid: 'a', text: '', toolUses: [{tool: 'Read', tool_use_id: 'call', input: {}}]}
  ] : []}));
  on('ui.open', ($, e) => {
    expect(e.placement).toBe('widget');
    expect(e.focus).toBeUndefined();
    opens.push(e.id);
    return {value: {isPlaced: true}};
  });
  on('ui.panes', () => ({value: [
    {id: 'faros-trail', title: 'Faros Trail', isShown: true, isFocused: false, isPlaced: true}
  ]}));
  await $.session.start({surface: null, isInteractive: false, cwd: '/fixture'});
  expect(opens).toEqual([]);
  await $.session.attach({surface: 'desktop', clientId: 'local'});
  expect(opens).toEqual(['faros-trail']);
  const ui = await $.ui.mount({
    surface: 'desktop', plugin: 'faros-trail', component: 'Pane', requestId: 'faros-trail',
    viewport: {columns: 40, rows: 12},
    props: {title: 'Faros Trail', isFocused: false, bodyColumns: 32, placement: 'widget',
      anchoredEdges: [], scroll: {offset: 0, bodyRows: 4}, view: {}}
  });
  expect(await ui.find({type: 'Text', text: /Live · 2 events/})).toBeDefined();
  expect(await ui.find({type: 'Text', text: 'Read'})).toBeDefined();
  expect(await ui.find({type: 'Text', text: 'Private fixture'})).toBeUndefined();
  await $.session.end({reason: 'clear', sessionId, resume: {id: sessionId}});
  sessionId = 'fresh';
  await $.classic.SessionStart({source: 'clear', session_id: sessionId});
  expect(opens).toEqual(['faros-trail', 'faros-trail']);
  expect(await ui.find({type: 'Text', text: 'No activity yet'})).toBeDefined();
  expect(await ui.find({type: 'Text', text: 'Read'})).toBeUndefined();
  await ui.unmount();
});

test('the local command opens an inspectable pane without returning messages', async ($, on) => {
  mock.clock(on);
  on('session.start', () => ({cwd: '/fixture'}));
  on('session.surfaces', () => ({value: ['terminal']}));
  on('command.register', ($, e) => ({value: {command: e.name}}));
  on('ui.open', () => ({value: {isPlaced: true}}));
  on('ui.panes', () => ({value: [
    {id: 'faros-trail', title: 'Faros Trail', isShown: true, isFocused: true, isPlaced: true}
  ]}));
  on('session.id', () => ({value: 'synthetic'}));
  on('session.info', () => ({value: {platform: 'macos', transcriptPath: ''}}));
  on('session.usage', () => ({value: {startedAt: 0, context: {tokens: 50, window: 200}, rateLimits: []}}));
  on('session.messages', () => ({value: [
    {role: 'user', uuid: 'p', text: 'Synthetic prompt', toolUses: []},
    {role: 'assistant', uuid: 'a', text: 'Synthetic reply', toolUses: []}
  ]}));
  await $.session.start({surface: 'terminal', isInteractive: true, cwd: '/fixture'});
  const response = await $.command.run({command: 'faros-trail', args: '', origin: {kind: 'composer'}});
  expect(response.text).toBeUndefined();
  for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
    const ui = await $.ui.mount({
      surface, plugin: 'faros-trail', component: 'Pane', requestId: 'faros-trail',
      viewport: {columns: 100, rows: 32},
      props: {title: 'Faros Trail', isFocused: true, bodyColumns: 48, placement: 'inline',
        scroll: {offset: 0, bodyRows: 12}, view: {}}
    });
    expect(await ui.find({type: 'Text', text: /Prompt/})).toBeDefined();
    await ui.press({key: 'i'});
    expect(await ui.find({type: 'Text', text: 'Synthetic prompt'})).toBeDefined();
    await ui.press({key: 'j'});
    expect(await ui.find({type: 'Text', text: /Reply/})).toBeDefined();
    await ui.press({key: 'k'});
    await ui.unmount();
  }
});
