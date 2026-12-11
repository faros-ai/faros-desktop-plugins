import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createCanvas, CanvasError, joinSession } from "@github/copilot-sdk/extension";
import { listCopilotSessions, openSessionInFaros } from "./faros.mjs";

const INDEX_HTML = readFileSync(fileURLToPath(new URL("./index.html", import.meta.url)), "utf8");
const CLIENT_JS = readFileSync(fileURLToPath(new URL("./client.js", import.meta.url)), "utf8");
const STYLES_CSS = readFileSync(fileURLToPath(new URL("./styles.css", import.meta.url)), "utf8");
const FAROS_MARK_SVG = readFileSync(fileURLToPath(new URL("./faros-mark.svg", import.meta.url)), "utf8");
const LUMI_PNG = readFileSync(fileURLToPath(new URL("./lumi.png", import.meta.url)));
const instances = new Map();
let selectedSessionId = null;
let lastOpenedInstanceId = null;
const CLI_INSTANCE = Symbol('faros-cli');
let cliOperation = Promise.resolve();

function safeEqual(expected, candidate) {
  if (typeof candidate !== "string") return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(candidate);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64_000) throw new Error("request body too large");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("invalid JSON");
  }
}

function sendJSON(res, status, value) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  });
  res.end(JSON.stringify(value));
}

function sendAsset(res, contentType, value) {
  res.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'",
  });
  res.end(value);
}

function publicState(entry) {
  return {
    sessions: entry.sessions,
    selectedSessionId,
    fetchedAt: entry.fetchedAt,
    error: entry.error,
  };
}

function broadcast(entry) {
  const message = `event: state\ndata: ${JSON.stringify(publicState(entry))}\n\n`;
  for (const client of entry.clients) {
    try { client.write(message); } catch { /* close handler removes stale clients */ }
  }
}

function broadcastAll() {
  for (const entry of instances.values()) broadcast(entry);
}

async function refresh(entry) {
  if (entry.refreshPromise) return entry.refreshPromise;
  entry.refreshPromise = refreshNow(entry).finally(() => { entry.refreshPromise = null; });
  return entry.refreshPromise;
}

async function refreshNow(entry) {
  try {
    entry.sessions = await listCopilotSessions();
    entry.error = null;
    entry.fetchedAt = new Date().toISOString();
    if (selectedSessionId && !entry.sessions.some((item) => item.id === selectedSessionId)) {
      selectedSessionId = null;
    }
  } catch (error) {
    entry.error = String(error?.stderr || error?.message || error).trim();
    entry.fetchedAt = new Date().toISOString();
  }
  broadcastAll();
  return publicState(entry);
}

function currentEntry() {
  return instances.get(lastOpenedInstanceId) || instances.values().next().value || null;
}

function selectSession(entry, id) {
  if (!entry) throw new CanvasError("canvas_closed", "Open Faros Session Lens first.");
  const session = entry.sessions.find((item) => item.id === id);
  if (!session) throw new CanvasError("session_not_found", "That Copilot session is not in the current Faros result set.");
  selectedSessionId = session.id;
  broadcastAll();
  return session;
}

function makeHandler(entry) {
  return async (req, res) => {
    let url;
    try {
      url = new URL(req.url, entry.origin || "http://127.0.0.1");
    } catch {
      sendJSON(res, 400, { ok: false, error: "bad URL" });
      return;
    }

    const origin = req.headers.origin;
    if (req.headers.host !== entry.host || (origin && origin !== entry.origin)) {
      sendJSON(res, 403, { ok: false, error: "forbidden" });
      return;
    }
    // These immutable assets contain no session data. Browsers do not carry the
    // document's query string into relative stylesheet/script requests, so the
    // capability gate begins at the document and covers every data endpoint.
    if (url.pathname === "/client.js") return sendAsset(res, "text/javascript; charset=utf-8", CLIENT_JS);
    if (url.pathname === "/styles.css") return sendAsset(res, "text/css; charset=utf-8", STYLES_CSS);
    if (url.pathname === "/faros-mark.svg") return sendAsset(res, "image/svg+xml", FAROS_MARK_SVG);
    if (url.pathname === "/lumi.png") return sendAsset(res, "image/png", LUMI_PNG);
    if (!safeEqual(entry.capability, url.searchParams.get("cap"))) {
      sendJSON(res, 403, { ok: false, error: "forbidden" });
      return;
    }
    if (req.method === "POST" && !/^application\/json(?:;|$)/i.test(String(req.headers["content-type"] || ""))) {
      sendJSON(res, 415, { ok: false, error: "application/json required" });
      return;
    }

    try {
      if (url.pathname === "/" || url.pathname === "/index.html") return sendAsset(res, "text/html; charset=utf-8", INDEX_HTML);
      if (url.pathname === "/api/state") return sendJSON(res, 200, publicState(entry));
      if (url.pathname === "/api/refresh" && req.method === "POST") return sendJSON(res, 200, await refresh(entry));
      if (url.pathname === "/api/select" && req.method === "POST") {
        const body = await readBody(req);
        return sendJSON(res, 200, { ok: true, session: selectSession(entry, String(body.id || "")) });
      }
      if (url.pathname === "/api/open" && req.method === "POST") {
        const body = await readBody(req);
        const session = selectSession(entry, String(body.id || selectedSessionId || ""));
        const opened = await openSessionInFaros(session.id);
        return sendJSON(res, 200, { ok: true, url: opened });
      }
      if (url.pathname === "/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        res.write(`event: state\ndata: ${JSON.stringify(publicState(entry))}\n\n`);
        entry.clients.add(res);
        req.on("close", () => entry.clients.delete(res));
        return;
      }
      sendJSON(res, 404, { ok: false, error: "not found" });
    } catch (error) {
      sendJSON(res, 400, { ok: false, error: String(error?.message || error) });
    }
  };
}

async function startServer(instanceId) {
  const entry = {
    instanceId,
    capability: randomBytes(32).toString("base64url"),
    clients: new Set(),
    sessions: [],
    fetchedAt: null,
    error: null,
    host: "",
    origin: "",
    url: "",
    server: null,
    timer: null,
    refreshPromise: null,
  };
  const server = createServer(makeHandler(entry));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  entry.server = server;
  entry.host = `127.0.0.1:${port}`;
  entry.origin = `http://${entry.host}`;
  entry.url = `${entry.origin}/?cap=${encodeURIComponent(entry.capability)}`;
  instances.set(instanceId, entry);
  await refresh(entry);
  if (instances.get(instanceId) !== entry) {
    throw new CanvasError("canvas_closed", "Faros Session Lens closed while opening.");
  }
  entry.timer = setInterval(() => refresh(entry), 10_000);
  return entry;
}

async function closeServer(instanceId) {
  const entry = instances.get(instanceId);
  if (!entry) return;
  instances.delete(instanceId);
  if (lastOpenedInstanceId === instanceId) lastOpenedInstanceId = instances.keys().next().value || null;
  if (entry.timer) clearInterval(entry.timer);
  for (const client of entry.clients) client.end();
  await new Promise((resolve) => {
    entry.server.close(resolve);
    entry.server.closeAllConnections();
  });
}

const canvas = createCanvas({
  id: "faros-session-lens",
  displayName: "Faros Session Lens",
  description: "Inspect Copilot sessions collected by the local faros-agent, share a selection with the agent, and open a session in Faros Desktop.",
  actions: [
    {
      name: "list_copilot_sessions",
      description: "Refresh and list recent GitHub Copilot sessions collected locally by faros-agent, including token totals and project paths.",
      handler: async () => {
        const entry = currentEntry();
        if (!entry) throw new CanvasError("canvas_closed", "Open Faros Session Lens first.");
        const state = await refresh(entry);
        if (state.error) throw new CanvasError("faros_unavailable", state.error);
        return { sessions: state.sessions, selectedSessionId };
      },
    },
    {
      name: "select_session",
      description: "Select one Faros Copilot session so the person and agent are focused on the same row in the canvas.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", description: "Faros session ID returned by list_copilot_sessions." } },
        required: ["id"],
      },
      handler: async (ctx) => ({ selected: selectSession(currentEntry(), String(ctx.input?.id || "")) }),
    },
    {
      name: "get_selected_session",
      description: "Return the session currently selected by either the person in the canvas or the agent.",
      handler: async () => {
        const entry = currentEntry();
        const selected = entry?.sessions.find((item) => item.id === selectedSessionId) || null;
        return { selected };
      },
    },
    {
      name: "open_selected_in_faros",
      description: "Open the currently selected session in Faros Desktop for full local analysis. Only call when the user asks to open it.",
      handler: async () => {
        const entry = currentEntry();
        const selected = entry?.sessions.find((item) => item.id === selectedSessionId);
        if (!selected) throw new CanvasError("no_selection", "Select a session first.");
        return { opened: await openSessionInFaros(selected.id), selected };
      },
    },
  ],
  open: async (ctx) => {
    lastOpenedInstanceId = ctx.instanceId;
    const entry = instances.get(ctx.instanceId) || await startServer(ctx.instanceId);
    return { title: "Faros Session Lens", status: entry.error ? "faros-agent unavailable" : "Local Copilot sessions", url: entry.url };
  },
  onClose: async (ctx) => {
    await closeServer(ctx.instanceId);
  },
});

const session = await joinSession({
  canvases: [canvas],
  commands: [{
    name: 'faros',
    description: 'Show the Faros Session Lens browser link; /faros close stops it.',
    handler: async (ctx) => {
      // CLI hosts may load the extension without offering open_canvas. Reuse
      // the same protected page and actions, without starting a model turn.
      const args = (ctx.args || '').trim();
      if (args && args !== 'close') {
        await session.log('Use /faros to show the browser link, or /faros close.', { ephemeral: true });
        return;
      }
      // Serialize open/close so repeated commands cannot leak loopback servers.
      const operation = cliOperation.then(async () => {
        if (args === 'close') {
          await closeServer(CLI_INSTANCE);
          await session.log('Faros browser view stopped.', { ephemeral: true });
          return;
        }
        const entry = instances.get(CLI_INSTANCE) || await startServer(CLI_INSTANCE);
        lastOpenedInstanceId = CLI_INSTANCE;
        await session.log('Open Faros Session Lens in your browser: ' + entry.url, { ephemeral: true });
      });
      cliOperation = operation.catch(() => {});
      await operation;
    },
  }],
  hooks: {
    onSessionEnd: async () => {
      await cliOperation;
      await Promise.all([...instances.keys()].map(closeServer));
    },
  },
});
await session.log("Faros Session Lens is ready. Open it to inspect locally collected Copilot sessions.", { ephemeral: true });
