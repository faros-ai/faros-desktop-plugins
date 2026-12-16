import {execFile} from 'node:child_process';
import {mkdtemp, rmdir, unlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';

const run = promisify(execFile);

async function launch(file, signal) {
  const url = pathToFileURL(file).href;
  const options = {timeout: 10000, windowsHide: true, signal};
  switch (process.platform) {
    case 'darwin': return run('/usr/bin/open', [url], options);
    case 'linux': return run('xdg-open', [url], options);
    case 'win32': return run('rundll32.exe', ['url.dll,FileProtocolHandler', url], options);
    default: throw new Error('No supported browser launcher');
  }
}

// The browser keeps the whole document in memory. No viewer process or retained
// file is needed after the browser has had a chance to read it.
export async function openSnapshot(html, open = launch, graceMs = 8000) {
  const dir = await mkdtemp(join(tmpdir(), 'faros-trail-'));
  const file = join(dir, 'trail.html');
  const controller = new AbortController();
  const stop = () => controller.abort();
  const signals = ['SIGHUP', 'SIGINT', 'SIGTERM'];
  for (const signal of signals) process.once(signal, stop);
  try {
    await writeFile(file, html, {flag: 'wx', mode: 0o600});
    controller.signal.throwIfAborted();
    await open(file, controller.signal);
    await wait(graceMs, null, {signal: controller.signal});
  } finally {
    for (const signal of signals) process.off(signal, stop);
    try {
      await unlink(file);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await rmdir(dir);
  }
}
