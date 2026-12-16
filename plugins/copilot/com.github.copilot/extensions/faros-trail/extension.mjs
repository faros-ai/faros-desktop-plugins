import {CanvasError, createCanvas, joinSession} from '@microsoft/copilot-sdk/extension';
import {canvasStartup} from './startup.mjs';
import {createViewer} from './viewer.mjs';

const canvasId = 'faros-trail';
const startup = canvasStartup(canvasId);
const views = new Map();
const cli = Symbol('browser');

async function close(id, sessionId) {
  const entry = views.get(id);
  if (sessionId && entry?.sessionId !== sessionId) return;
  views.delete(id);
  await entry?.viewer.close();
}

async function open(id, session) {
  if (!session?.sessionId) throw new CanvasError('session_unavailable', 'No current Copilot session.');
  let entry = views.get(id);
  let retiring;
  if (entry && entry.sessionId !== session.sessionId) {
    retiring = close(id);
    entry = undefined;
  }
  if (!entry) {
    const viewer = createViewer(session, () => close(id, session.sessionId), id === cli);
    entry = {sessionId: session.sessionId, viewer};
    views.set(id, entry);
  }
  let url;
  try {
    [url] = await Promise.all([entry.viewer.ready, retiring]);
  } catch {
    if (views.get(id) === entry) await close(id);
    throw new CanvasError('viewer_unavailable', 'The local trail viewer could not start.');
  }
  if (!url || views.get(id) !== entry) throw new CanvasError('canvas_closed', 'Faros Trail was closed.');
  return url;
}

const canvas = createCanvas({
  id: canvasId,
  displayName: 'Faros Trail',
  description: "Show this session's activity privately on this device.",
  inputSchema: {type: ['object', 'null'], properties: {}, additionalProperties: false},
  async open(ctx) {
    if (ctx.sessionId && ctx.sessionId !== ctx.session?.sessionId) throw new CanvasError('session_unavailable', 'No current Copilot session.');
    // A retained panel can rehydrate before joinSession resolves.
    startup.stop();
    const url = await open(ctx.instanceId, ctx.session);
    return {title: 'Faros Trail', url};
  },
  onClose(ctx) {
    if (!ctx.session?.sessionId || (ctx.sessionId && ctx.sessionId !== ctx.session.sessionId)) return;
    startup.stop();
    return close(ctx.instanceId, ctx.session.sessionId);
  }
});

let cliOperation = Promise.resolve();
const command = {
  name: 'faros-trail',
  description: "Show this session's private browser link; /faros-trail close stops sharing it locally.",
  handler(ctx) {
    if (ctx.sessionId && ctx.sessionId !== session.sessionId) throw new CanvasError('session_unavailable', 'No current Copilot session.');
    const run = async () => {
      const args = ctx.args?.trim();
      if (args === 'close') {
        await close(cli);
        await session.log('Faros Trail browser view stopped.', {ephemeral: true});
      } else if (args) {
        await session.log('Use /faros-trail or /faros-trail close.', {ephemeral: true});
      } else {
        const url = await open(cli, session);
        await session.log(`Open Faros Trail privately in your browser: ${url}`, {ephemeral: true});
      }
    };
    cliOperation = cliOperation.then(run, run);
    return cliOperation;
  }
};

const session = await joinSession({
  canvases: {definitions: [canvas]},
  interaction: {commands: [command]}
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    startup.stop();
    await Promise.all([...views.keys()].map(id => close(id)));
    process.exit(0);
  });
}
void startup.start(session);
