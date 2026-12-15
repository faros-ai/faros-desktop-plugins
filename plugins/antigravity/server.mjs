import {createInterface} from 'node:readline';
import manifest from './plugin.json' with {type: 'json'};
import {trailPage} from './page.mjs';

const protocols = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const ui = 'io.modelcontextprotocol/ui';
const antigravity = 'com.google.antigravity/ui';
const resource = {
  uri: 'ui://faros-trail/trail.html',
  mimeType: 'text/html;profile=mcp-app',
  _meta: {ui: {csp: {connectDomains: [], resourceDomains: [], frameDomains: []}}}
};
const tool = {
  name: 'open_trail',
  title: manifest.displayName,
  description: 'Open a local transcript picker in the Faros Trail pane.',
  inputSchema: {type: 'object', properties: {}, additionalProperties: false},
  _meta: {
    ui: {resourceUri: resource.uri, visibility: ['app']},
    [antigravity]: {entrypoints: [{type: 'aux_pane', title: manifest.displayName}]}
  }
};

let pane;
function dispatch(method, params) {
  if (method === 'ping') return {result: {}};
  if (method === 'initialize' && pane === undefined) {
    const extensions = params?.capabilities?.extensions;
    const types = extensions?.[ui]?.mimeTypes;
    const surfaces = extensions?.[antigravity]?.entrypoints;
    // CLI and IDE ignore visibility. Don't even register the tool without a pane.
    pane = !!extensions?.[ui] && (types === undefined || (Array.isArray(types) && types.includes(resource.mimeType)))
      && Array.isArray(surfaces) && surfaces.includes('aux_pane');
    return {result: {
      protocolVersion: protocols.includes(params?.protocolVersion) ? params.protocolVersion : protocols[0],
      serverInfo: {name: manifest.name, version: manifest.version},
      capabilities: pane ? {tools: {}, resources: {}, extensions: {[ui]: {}}} : {tools: {}}
    }};
  }
  if (pane === undefined) return {error: {code: -32002, message: 'Not initialized'}};
  switch (method) {
    case 'tools/list':
      return {result: {tools: pane ? [tool] : []}};
    case 'tools/call': {
      const args = params?.arguments;
      if (!pane || params?.name !== tool.name || (args !== undefined &&
          (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length))) {
        return {error: {code: -32602, message: 'Invalid tool or arguments'}};
      }
      return {result: {content: [{type: 'text', text: 'Select a local transcript in the Faros Trail pane.'}]}};
    }
    case 'resources/list':
      return {result: {resources: pane ? [{...resource, name: manifest.displayName}] : []}};
    case 'resources/templates/list':
      return {result: {resourceTemplates: []}};
    case 'resources/read':
      if (!pane || params?.uri !== resource.uri) return {error: {code: -32002, message: 'Resource not found'}};
      return {result: {contents: [{...resource, text: trailPage(true)}]}};
    default:
      return {error: {code: -32601, message: 'Method not found'}};
  }
}

function send(id, response) {
  process.stdout.write(JSON.stringify({jsonrpc: '2.0', id, ...response}) + '\n');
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
    send(id, dispatch(method, params));
  } catch {
    send(id, {error: {code: -32603, message: 'Faros Trail unavailable'}});
  }
}
