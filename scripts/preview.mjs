import {createHash} from 'node:crypto';
import {cpSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {buildTrail, classifyTool, foldEvents} from '../shared/trail.mjs';
import {trailMarkup, viewerCss, viewerJs} from '../shared/html.mjs';
import {widgetSummary} from '../plugins/claude/hooks/widget.js';

const check = classifyTool('bash', {command: 'node --test'});
const start = Date.UTC(2026, 10, 10, 10, 23, 41);
const edit = {kind: 'edit', outcome: 'completed'};
const prompt = text => ({kind: 'prompt', text});
const reply = text => ({kind: 'reply', text});
const sequence = [
  edit, {...check, outcome: 'failed', exitCode: 1}, edit,
  {...check, outcome: 'passed', exitCode: 0}
];

function sample(provider, entries, usage) {
  const events = entries.map((event, i) => provider === 'claude' ? event : {...event, at: start + i * 7000});
  return buildTrail({provider, events, usage, live: provider === 'copilot', capturedAt: null});
}

const header = prompt('Keep the navigation visible when the header wraps.');
const fixed = reply('The navigation now stays visible at narrow widths.');
const samples = {
  copilot: sample('copilot', [
    header, {kind: 'subagent', endSeq: 8}, ...Array(6).fill({kind: 'read'}), ...sequence, fixed
  ], {contextTokens: 18420, contextWindow: 128000}),
  claude: sample('claude', [
    prompt('Find where the menu wraps.'), {kind: 'search'}, reply('The menu wraps below the logo.'),
    header, {kind: 'read'}, {kind: 'read'}, ...sequence, fixed
  ], {contextTokens: 24000, contextWindow: 200000}),
  codex: sample('codex', [
    prompt('Check keyboard navigation.'), {kind: 'read'}, reply('Tab skips the first item.'), {kind: 'compact'},
    prompt('Restore focus when the menu opens.'), {kind: 'search'}, ...sequence,
    reply('Keyboard focus now starts on the first item.')
  ], {inputTokens: 8430, outputTokens: 920, totalTokens: 9350}),
  antigravity: sample('antigravity', [
    header, {kind: 'search'}, {kind: 'read'}, ...sequence, fixed
  ], {inputTokens: 2700, outputTokens: 312}),
  alternate: sample('antigravity', [
    prompt('Keep the search query when returning to results.'),
    {kind: 'search'}, {kind: 'search'}, {kind: 'read'}, ...sequence,
    reply('Going back restores the query and results.')
  ], {inputTokens: 3570, outputTokens: 418})
};
const extra = [prompt('Check the compact menu, too.'), {kind: 'read'}, reply('It uses the same navigation component.')];
samples.update = extra.map((event, i) => {
  const seq = samples.copilot.events.length + i;
  return {...event, seq, at: start + seq * 7000};
});

const content = trailMarkup({
  status: 'Synthetic demo',
  intro: `<div class="demo-bar">
    <div role="group" aria-label="Choose a host" id="hosts">
      <button data-host="copilot">GitHub Copilot</button>
      <button data-host="claude">Claude Code</button>
      <button data-host="codex">Codex</button>
      <button data-host="antigravity">Antigravity</button>
    </div>
    <button id="theme">Light theme</button>
  </div>`,
  header: `<div class="try">
    <p>Press <kbd>F</kbd> for the failure, then <kbd>R</kbd> for the retry.</p>
    <button id="sample-action"></button><button id="reset">Reset</button>
  </div>
  <section id="pane" hidden aria-label="Claude Code pane illustration">
    <div id="rail">
      <div class="topline"><strong>Activity panel</strong><span>Illustration</span></div>
      <div class="widget">
        <div class="topline"><strong>Faros Trail</strong><button id="restore">Expand</button></div>
        <p id="widget-heading"></p><div id="widget-steps"></div><p id="widget-status"></p>
      </div>
    </div>
    <div class="terminal" hidden>
      <button id="minimize">Minimize</button>
      <strong>Faros · Session trail</strong>
      <p id="context"></p>
      <div id="lanes"></div>
      <strong id="step" aria-live="polite"></strong>
      <p id="message"></p>
      <div id="keys">
        <button data-key="k">Prev</button><button data-key="j">Next</button>
        <button data-key="i">Inspect</button><button data-key="p">‹ Prompt</button>
        <button data-key="n">Prompt ›</button><button data-key="x">Failures</button>
        <button data-key="r">Retries</button>
      </div>
    </div>
    <p>Browser illustration, not a running Claude Code session. Expand for details. In the native pane, X jumps to failures and F toggles follow.</p>
  </section>`
});

const asset = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const script = `'use strict';
const samples = ${JSON.stringify(samples).replaceAll('<', '\\u003c')};
const initialTrail = samples.copilot;
${foldEvents.toString()}
${widgetSummary.toString()}
${viewerJs}
${asset('./preview-client.js')}`;
const digest = createHash('sha256').update(script).digest('base64');
const html = `<!doctype html>
<html lang="en" data-color-mode="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'">
  <title>Faros Trail · Offline demo</title>
  <style>${viewerCss}
${asset('./preview.css')}</style>
</head>
<body>
${content.replace(/^[ \t]+$/gm, '')}
  <script>${script}</script>
</body>
</html>
`;
mkdirSync('dist', {recursive: true});
writeFileSync('dist/preview.html', html);
if (process.argv.includes('--review')) cpSync('dist/preview.html', 'previews/faros-trail.html');
