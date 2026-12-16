import {expect, mock, test} from 'claude-code/testing';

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
