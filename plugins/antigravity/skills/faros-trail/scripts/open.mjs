#!/usr/bin/env node

try {
  if (process.argv.length !== 2) throw new Error();
  const {openSnapshot} = await import('../../../shared/snapshot.mjs');
  const {trailPage} = await import('../../../page.mjs');
  await openSnapshot(trailPage(false));
  console.log('Faros Trail picker opened.');
} catch {
  console.error('Could not open the Faros Trail picker.');
  process.exitCode = 1;
}
