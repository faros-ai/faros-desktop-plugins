import {createInterface} from 'node:readline';

const protocols = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const modern = '2026-07-28';
const ui = 'io.modelcontextprotocol/ui';
const antigravity = 'com.google.antigravity/ui';
const mimeType = 'text/html;profile=mcp-app';

// Some CLI clients ignore app visibility. No renderer means no tools or resources.
function panelTool(provider, resource, capabilities) {
  const extensions = capabilities?.extensions ?? capabilities?.experimental;
  const formats = extensions?.[ui]?.mimeTypes;
  if (!extensions?.[ui] || (formats !== undefined && (!Array.isArray(formats) || !formats.includes(mimeType)))) return;
  const meta = {ui: {resourceUri: resource.uri, visibility: ['app']}};
  if (provider === 'codex') {
    meta['openai/ui'] = {entrypoints: [{type: 'thread'}]};
  } else {
    const available = extensions[antigravity]?.entrypoints;
    if (!Array.isArray(available)) return;
    const entrypoints = ['aux_pane', 'global'].filter(type => available.includes(type))
      .map(type => ({type, title: resource.name}));
    if (!entrypoints.length) return;
    meta[antigravity] = {entrypoints};
  }
  return {
    name: 'open_trail', title: resource.name,
    description: 'Open a local file picker in the Faros Trail pane.',
    inputSchema: {type: 'object', properties: {}, additionalProperties: false},
    _meta: meta
  };
}

function dispatch(method, params, tool, resource, render) {
  switch (method) {
    case 'tools/list':
      return {result: {tools: tool ? [tool] : []}};
    case 'tools/call': {
      const args = params?.arguments;
      if (!tool || params?.name !== tool.name || (args !== undefined &&
          (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length))) {
        return {error: {code: -32602, message: 'Invalid tool or arguments'}};
      }
      return {result: {content: [{type: 'text', text: 'Choose a file privately in the Faros Trail pane.'}]}};
    }
    case 'resources/list':
      return {result: {resources: tool ? [resource] : []}};
    case 'resources/templates/list':
      return {result: {resourceTemplates: []}};
    case 'resources/read':
      if (!tool || params?.uri !== resource.uri) return {error: {code: -32002, message: 'Resource not found'}};
      return {result: {contents: [{...resource, text: render()}]}};
    default:
      return {error: {code: -32601, message: 'Method not found'}};
  }
}

function send(id, response) {
  process.stdout.write(JSON.stringify({jsonrpc: '2.0', id, ...response}) + '\n');
}

export async function servePanel(provider, {name, version}, render) {
  const resource = {
    name: 'Faros Trail', mimeType,
    uri: provider === 'codex' ? 'ui://faros-trail/codex.html' : 'ui://faros-trail/trail.html',
    _meta: {ui: {csp: {connectDomains: [], resourceDomains: [], frameDomains: []}}}
  };
  if (provider === 'codex') resource._meta['openai/ui'] = {availableDisplayModes: ['fullscreen']};
  const serverInfo = {name, version};
  let legacy;

  function reply(method, params) {
    const protocol = params?._meta?.['io.modelcontextprotocol/protocolVersion'];
    if (protocol && protocol !== modern) return {error: {
      code: -32022, message: 'Unsupported protocol version', data: {supported: [modern, ...protocols], requested: protocol}
    }};
    if (method === 'ping') return {result: {}};
    const initializing = method === 'initialize' && legacy === undefined;
    if (initializing) legacy = params?.capabilities ?? {};
    if (!protocol && !legacy) return {error: {code: -32002, message: 'Not initialized'}};
    // Modern stdio negotiates capabilities per request, not per server process.
    const client = protocol ? params._meta['io.modelcontextprotocol/clientCapabilities'] : legacy;
    const tool = panelTool(provider, resource, client);
    const capabilities = tool ? {tools: {}, resources: {}, extensions: {[ui]: {}}} : {tools: {}};
    if (initializing) return {result: {
      protocolVersion: protocols.includes(params?.protocolVersion) ? params.protocolVersion : protocols[0],
      serverInfo, capabilities
    }};
    if (method === 'server/discover' && protocol) return {result: {
      supportedVersions: [modern, ...protocols], capabilities, _meta: {'io.modelcontextprotocol/serverInfo': serverInfo}
    }};
    return dispatch(method, params, tool, resource, render);
  }

  for await (const line of createInterface({input: process.stdin, crlfDelay: Infinity})) {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      send(null, {error: {code: -32700, message: 'Parse error'}});
      continue;
    }
    const {id, method, params, jsonrpc} = request ?? {};
    if (jsonrpc !== '2.0' || typeof method !== 'string' ||
        (id !== undefined && !Number.isSafeInteger(id) && typeof id !== 'string')) {
      send(null, {error: {code: -32600, message: 'Invalid request'}});
      continue;
    }
    if (id === undefined) continue;
    try {
      const response = reply(method, params);
      if (response.result && params?._meta?.['io.modelcontextprotocol/protocolVersion'] === modern) {
        response.result.resultType = 'complete';
      }
      send(id, response);
    } catch {
      send(id, {error: {code: -32603, message: 'Faros Trail unavailable'}});
    }
  }
}
