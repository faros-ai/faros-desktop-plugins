import {randomBytes, timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:http';
import {renderPage} from './shared/html.mjs';
import {copilotSource} from './source.mjs';

function allowed(expected, value) {
  const bytes = Buffer.from(value ?? '');
  return bytes.length === expected.length && timingSafeEqual(bytes, expected);
}

// One capability and one subscription per view, including the CLI fallback.
export function createViewer(session, stop, browser = false) {
  const clients = new Set();
  const cap = randomBytes(32).toString('base64url');
  const expected = Buffer.from(cap);
  const mac = process.platform === 'darwin';
  const source = copilotSource(session.sessionId, mac);
  let host;
  let closed = false;
  let unsubscribe;
  let pending;
  let idle;
  let deadline;
  let cancelWait;
  let binding;

  function expire() {
    if (browser && !clients.size && !closed) idle = setTimeout(stop, 5 * 60 * 1000).unref();
  }

  function message() {
    return `data: ${JSON.stringify(source.snapshot())}\n\n`;
  }

  function publish() {
    pending = null;
    if (!clients.size) return;
    const update = message();
    for (const client of clients) {
      if (client.writableNeedDrain) client.destroy();
      else client.write(update);
    }
  }

  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const origin = `http://${host}`;
    let url;
    try {
      url = new URL(req.url, origin);
    } catch {
      return res.writeHead(400).end();
    }
    if (closed || req.headers.host !== host || url.origin !== origin ||
        (req.headers.origin !== undefined && req.headers.origin !== origin) ||
        !allowed(expected, url.searchParams.get('cap'))) return res.writeHead(403).end();
    if (req.method !== 'GET') return res.writeHead(405).end();
    if (url.pathname === '/') {
      return res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}).end(renderPage(source.snapshot()));
    }
    if (url.pathname !== '/events') return res.writeHead(404).end();
    if (clients.size >= 4) return res.writeHead(429).end();
    res.writeHead(200, {'Content-Type': 'text/event-stream'});
    clearTimeout(idle);
    clients.add(res);
    res.on('close', () => {
      clients.delete(res);
      expire();
    });
    res.write(message());
  });

  async function start() {
    unsubscribe = session.on(event => {
      if (closed) return;
      if (event.type === 'session.shutdown') return void stop();
      if (source.add(event) && clients.size && !pending) pending = setTimeout(publish, 80);
    });
    // Subscribe first; then prepend history to the bounded events that raced it.
    const cancelled = new Promise(resolve => {
      cancelWait = resolve;
      deadline = setTimeout(resolve, 5000);
    });
    try {
      await source.replay(session.rpc?.eventLog, cancelled);
    } finally {
      clearTimeout(deadline);
    }
    if (closed) return;
    binding = new Promise(resolve => {
      server.once('error', resolve);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', resolve);
        resolve();
      });
    });
    const error = await binding;
    if (error) throw error;
    if (closed) return;
    host = `127.0.0.1:${server.address().port}`;
    server.unref();
    expire();
    return `http://${host}/?cap=${cap}`;
  }

  async function close() {
    if (closed) return;
    closed = true;
    unsubscribe?.();
    cancelWait?.();
    clearTimeout(deadline);
    clearTimeout(pending);
    clearTimeout(idle);
    for (const client of clients) client.end();
    clients.clear();
    // Don't interrupt a pending listen callback and leave canvas.open hanging.
    if (!binding || await binding) return;
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }

  return {ready: start(), close};
}
