if (process.argv.length !== 3 || process.argv[2] !== '--current') {
  console.error('Explicit permission to read the current local thread is required.');
  process.exitCode = 2;
} else {
  try {
    const {readFile} = await import('node:fs/promises');
    const {readCurrent} = await import('./rollout.mjs');
    const {renderPage} = await import('../shared/html.mjs');
    const {openSnapshot} = await import('../shared/snapshot.mjs');
    const trail = await readCurrent(process.env, process.platform === 'darwin');
    const pickerSource = (await readFile(new URL('./messages.mjs', import.meta.url), 'utf8')).replace(/^export /gm, '');
    await openSnapshot(renderPage(trail, {pickerSource}));
    if (trail.unavailable) {
      console.error('The current local thread could not be verified or read.');
      process.exitCode = 1;
    } else {
      console.log('Opened a private Faros Trail snapshot.');
    }
  } catch {
    console.error('Faros Trail could not open or clean up its local snapshot.');
    process.exitCode = 1;
  }
}
