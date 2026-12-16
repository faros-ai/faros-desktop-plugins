import {execFileSync} from 'node:child_process';
import {chmodSync, cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const shared = join(root, 'shared');
const out = join(root, 'dist');
const component = {copilot: 'com.github.copilot/extensions/faros-trail', codex: 'skills/faros-trail'};
const readme = readFileSync(join(root, 'README.md'), 'utf8')
  .replace(/<!-- repository-only -->[\s\S]*?<!-- \/repository-only -->\s*/g, '');

function archivePlugin(folder, archive, contents) {
  // Normalize only the staged copies. Identical inputs should not churn the
  // review ZIPs because of checkout times, directory order or the user's umask.
  const files = contents.sort().filter(name => {
    const path = join(folder, name);
    const stat = lstatSync(path);
    if (stat.isDirectory() || name.endsWith('/.DS_Store')) return false;
    if (!stat.isFile()) throw new Error(`Unexpected plugin entry: ${name}`);
    chmodSync(path, stat.mode & 0o111 ? 0o755 : 0o644);
    utimesSync(path, 946684800, 946684800);
    return true;
  });
  execFileSync('zip', ['-q', '-X', archive, ...files], {
    cwd: folder, env: {PATH: process.env.PATH, TZ: 'UTC', COPYFILE_DISABLE: '1'}
  });
}

for (const host of ['copilot', 'claude', 'codex', 'antigravity']) {
  const folder = join(out, host);
  const plugin = join(folder, 'faros-trail');
  const filename = `faros-trail-${host}.zip`;
  const archive = join(out, filename);
  mkdirSync(folder, {recursive: true});
  rmSync(plugin, {force: true, recursive: true});
  rmSync(archive, {force: true});
  cpSync(join(root, 'plugins', host), plugin, {recursive: true});
  writeFileSync(join(plugin, 'README.md'), readme);
  cpSync(join(root, 'assets/faros.png'), join(plugin, host === 'claude' ? '.claude-plugin/icon.png' : 'assets/faros.png'));
  if (host === 'claude') {
    cpSync(join(shared, 'trail.mjs'), join(plugin, 'shared/trail.mjs'));
  } else {
    const dest = join(plugin, component[host] ?? '', 'shared');
    cpSync(shared, dest, {recursive: true, filter: path => host !== 'copilot' || !/\/(snapshot\.mjs|panel\.mjs|files\.js)$/.test(path)});
  }
  const contents = readdirSync(plugin, {recursive: true}).map(name => `faros-trail/${name}`);
  if (host === 'codex') {
    const catalog = '.agents/plugins/marketplace.json';
    mkdirSync(join(folder, '.agents/plugins'), {recursive: true});
    writeFileSync(join(folder, catalog), JSON.stringify({
      name: 'faros-trail-local',
      plugins: [{
        name: 'faros-trail', source: {source: 'local', path: './faros-trail'},
        policy: {installation: 'AVAILABLE', authentication: 'ON_INSTALL'}, category: 'Productivity'
      }]
    }, null, 2) + '\n');
    contents.push(catalog);
  }
  archivePlugin(folder, archive, contents);
  if (process.argv.includes('--review')) cpSync(archive, join(root, 'downloads', filename));
}
