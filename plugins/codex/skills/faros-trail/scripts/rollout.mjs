import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {lstat, open, opendir} from 'node:fs/promises';
import {homedir} from 'node:os';
import {isAbsolute, join} from 'node:path';
import {buildTrail, classifyTool, testOutcome} from '../shared/trail.mjs';
import {codexTurn, codexWindow} from './messages.mjs';
import {codexMeta, projectCodex, uuid} from './projection.mjs';

const maxBytes = 8 * 1024 * 1024;

// Inspect directory entries only. Do not open neighbouring threads, even in
// the same worktree, or choose one by its modification time.
async function locate(root, id) {
  if (!(await lstat(root)).isDirectory()) return;
  const pending = [{dir: root, depth: 0}];
  let result;
  let inspected = 0;
  while (pending.length) {
    const {dir, depth} = pending.pop();
    for await (const entry of await opendir(dir)) {
      if (++inspected > 100000) return;
      if (entry.isDirectory() && depth < 3 && (depth === 0 ? /^\d{4}$/ : /^\d{2}$/).test(entry.name)) {
        pending.push({dir: join(dir, entry.name), depth: depth + 1});
      } else if (entry.isFile() && entry.name.startsWith('rollout-') && entry.name.endsWith(`-${id}.jsonl`)) {
        if (result) return;
        result = join(dir, entry.name);
      }
    }
  }
  return result;
}

async function chunk(file, offset, length) {
  const buffer = Buffer.alloc(length);
  const {bytesRead} = await file.read(buffer, 0, length, offset);
  if (bytesRead !== length) throw new Error('Incomplete rollout read');
  return buffer;
}

async function readRollout(path, id) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size) return;
    const head = await chunk(file, 0, Math.min(stat.size, 1024 * 1024));
    const newline = head.indexOf(10);
    if (newline < 0 && head.length < stat.size) return;
    const meta = codexMeta(head.subarray(0, newline < 0 ? head.length : newline).toString('utf8'));
    if (meta?.id !== id) return;
    const offset = Math.max(0, stat.size - maxBytes);
    const bytes = await chunk(file, offset, stat.size - offset);
    const {records, partial} = codexWindow(bytes.toString('utf8'));
    const after = await file.stat();
    if (after.size < stat.size || (after.size === stat.size && after.mtimeMs !== stat.mtimeMs)) return;
    // Bind optional inspection to the original header and snapshot window
    // without writing a message, transcript path or file name to the report.
    const header = offset ? newline + 1 : 0;
    const digest = createHash('sha256').update(head.subarray(0, header)).update(bytes).digest('hex');
    const inspection = {header, offset, end: stat.size, digest};
    return {records, meta, inspection, partial: partial || !!offset || after.size !== stat.size};
  } finally {
    await file.close();
  }
}

export async function readCurrent(env, mac) {
  const id = env.CODEX_THREAD_ID;
  const home = env.CODEX_HOME ?? join(homedir(), '.codex');
  const unavailable = () => buildTrail({provider: 'codex', events: [], mac, unavailable: true});
  if (!uuid.test(id) || !isAbsolute(home)) return unavailable();
  let rollout;
  try {
    const file = await locate(join(home, 'sessions'), id);
    if (file) rollout = await readRollout(file, id);
  } catch (error) {
    if (!(error instanceof SyntaxError) && !['ENOENT', 'ENOTDIR', 'EPERM', 'EACCES', 'ELOOP'].includes(error.code)) throw error;
  }
  if (!rollout) return unavailable();
  const parsed = projectCodex(rollout, {classifyTool, codexTurn, testOutcome});
  if (!parsed) return unavailable();
  const events = parsed.events.map(({text, ...event}) => event);
  const trail = buildTrail({provider: 'codex', externalId: id, mac, events, partial: parsed.partial, usage: parsed.usage});
  if (trail.events.some(row => row.kind === 'prompt' || row.kind === 'reply')) {
    trail.inspection = {...rollout.inspection, first: parsed.first};
  }
  return trail;
}
