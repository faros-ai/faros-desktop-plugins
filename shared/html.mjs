import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';

const asset = name => readFileSync(new URL(name, import.meta.url), 'utf8');
export const viewerCss = asset('./trail.css');
const mark = asset('./mark.svg');
const model = asset('./trail.mjs').replace(/^export /gm, '');
export const viewerJs = asset('./view.js');
const host = asset('./host.js');

function filePicker(provider) {
  const codex = provider === 'codex';
  const guide = codex ? `
    <summary>Find your Codex rollout</summary>
    <p>Choose the <code>rollout-…-&lt;thread-id&gt;.jsonl</code> for this thread under
    <code>~/.codex/sessions/YYYY/MM/DD/</code> or your custom Codex home’s sessions folder.
    Check the thread ID, not the modification time. The panel cannot identify the open thread for you.</p>` : `
    <summary>Find transcript_full.jsonl</summary>
    <p>Replace <code>&lt;conversation-id&gt;</code> with the ID of the conversation you want. Open its logs folder and select <code>transcript_full.jsonl</code>.</p>
    <dl>
      <dt>App</dt><dd>~/.gemini/antigravity/brain/&lt;conversation-id&gt;/.system_generated/logs/</dd>
      <dt>CLI</dt><dd>~/.gemini/antigravity-cli/brain/&lt;conversation-id&gt;/.system_generated/logs/</dd>
      <dt>IDE</dt><dd>~/.gemini/antigravity-ide/brain/&lt;conversation-id&gt;/.system_generated/logs/</dd>
    </dl>`;
  return `
    <div class="picker">
      <input id="file" type="file" accept=".jsonl,.ndjson" hidden>
      <button id="choose">Choose ${codex ? 'Codex rollout' : 'local transcript'}</button>
      <button id="once" hidden>Snapshot only</button>
      <button id="refresh" hidden>Refresh</button>
      <button id="clear-file" hidden>Clear</button>
    </div>
    <p id="file-status" role="status"></p>
    <details id="locations" class="file-help" open>
      ${guide}
      <p>On Mac, press <kbd>Command + Shift + G</kbd> in the file picker for <strong>Go to Folder</strong> and paste the folder path. <kbd>Command + Shift + .</kbd> toggles hidden files.</p>
    </details>`;
}

const messagePicker = `
  <div class="file-help">
    <input id="rollout" type="file" accept=".jsonl" hidden>
    <button id="inspect-messages">Inspect messages locally</button>
    <p id="inspection-status" role="status">Choose the original rollout under <code>~/.codex/sessions/YYYY/MM/DD/</code> to show its text only in this tab.</p>
  </div>`;

export function renderPage(trail, {pickerSource = '', app = false} = {}) {
  const nonce = randomBytes(18).toString('base64');
  const picker = pickerSource && (app || trail.provider === 'antigravity');
  const policy = `default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src ${trail.live ? "'self'" : "'none'"}`;
  const state = JSON.stringify(trail, (key, value) =>
    trail.provider === 'codex' && key === 'text' ? undefined : value).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${policy}">
  <meta name="referrer" content="no-referrer">
  <title>Faros Trail</title>
  <style>${viewerCss}</style>
</head>
<body>
  ${trailMarkup({
    header: picker ? filePicker(trail.provider) : '',
    inspector: pickerSource && trail.inspection ? messagePicker : ''
  })}
  <script nonce="${nonce}">
  'use strict';
  ${model}
  ${pickerSource}
  const initialTrail = ${state};
  const embeddedApp = ${!!app};
  ${viewerJs}
  ${picker ? asset('./files.js') : ''}
  ${host}
  </script>
</body>
</html>`;
}

// The offline demo shares the layout and navigation, not the host bridges.
export function trailMarkup({status = 'On this device', intro = '', header = '', inspector = ''}) {
  return `
  <main>
    <header>
      <div class="topline">
        <div class="brand">${mark} FAROS <span>/</span> SESSION TRAIL</div>
        <span class="device">${status}</span>
      </div>
      ${intro}
      <h1>What happened after my prompt?</h1>
      <div class="subtitle"><strong id="host"></strong><span id="totals"></span><span id="timing"></span></div>
      <div id="notices" role="status"></div>
      ${header}
    </header>
    <section id="empty" hidden><h2 id="emptyTitle"></h2><p id="emptyBody"></p></section>
    <div id="activity" hidden>
      <section class="card" aria-label="Session map">
        <div class="controls">
          <strong id="glance-title">Latest activity</strong>
          <div id="prompts">
            <button id="before" aria-label="Previous prompt" title="Previous prompt [">‹</button>
            <strong id="position"></strong>
            <button id="after" aria-label="Next prompt" title="Next prompt ]">›</button>
          </div>
          <button id="latest">Latest prompt</button>
          <button id="layout" aria-controls="glance chart">Compact view</button>
        </div>
        <div id="glance">
          <div id="recent" aria-label="Recent activity"></div>
          <strong id="last-event" role="status"></strong>
        </div>
        <div id="chart" class="chart">
          <div id="labels" aria-hidden="true"></div>
          <div id="viewport" role="group" aria-label="Events in order, not duration"><svg id="map" xmlns="http://www.w3.org/2000/svg"></svg></div>
        </div>
        <div class="moments">
          <button id="fail" title="Next failure (F)">Failures</button>
          <button id="retry" title="Next retry (R)">Retries</button>
          <button id="compact" title="Next compaction (C)">Compactions</button>
          <span>Event order</span>
        </div>
      </section>
      <section id="inspector" aria-label="Selected event" aria-live="polite">
        <div id="when"></div><h2 id="headline"></h2><p id="detail"></p>
        ${inspector}
      </section>
      <nav aria-label="Trail navigation">
        <button id="prev" aria-label="Previous event" title="Previous event (←)">← <span>Previous</span></button>
        <button id="next" aria-label="Next event" title="Next event (→)"><span>Next</span> →</button>
        <div id="handoff"></div>
      </nav>
      <div id="usage"></div>
      <section id="conversation">
        <div class="section-heading"><h2>Conversation</h2><button id="expand">Expand runs</button></div>
        <div id="rows"></div>
      </section>
    </div>
    <footer>
      <div id="manual"></div>
      <details><summary>Keyboard shortcuts</summary>
        <p>← / → Event · [ / ] Prompt · F Failure · R Retry · C Compaction · End Latest · Home First</p>
      </details>
    </footer>
  </main>`;
}
