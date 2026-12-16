// Keep the newest folded runs in view, regardless of the expanded pane's cursor.
export function widgetSummary(trail, runs, columns = 36) {
  const {events} = trail;
  const status = trail.unavailable ? 'Unavailable' : trail.stale ? 'Stale' : 'Live';
  const count = (n, name) => `${n} ${name}${n === 1 ? '' : 's'}`;
  const activity = [];
  let room = columns;
  for (let i = runs.length - 1; i >= 0 && activity.length < 6; i--) {
    const {start, end} = runs[i];
    const {kind, test, outcome, retry} = events[end];
    const name = kind === 'prompt' ? 'You' : test ? 'Test' : kind[0].toUpperCase() + kind.slice(1);
    const label = (retry ? '↻ ' : '') + name + (end > start ? ` ×${end - start + 1}` : '')
      + (outcome === 'failed' ? ' ×' : outcome === 'passed' ? ' ✓' : '');
    if (activity.length && label.length > room) break;
    activity.unshift({label, kind, outcome});
    room -= label.length + 3;
  }
  const prompts = events.filter(event => event.kind === 'prompt').length;
  const failures = events.filter(event => event.outcome === 'failed').length;
  return {
    heading: [status, trail.partial && 'Partial', events.length && count(events.length, 'event')].filter(Boolean).join(' · '),
    activity,
    failures,
    detail: trail.unavailable ? 'Check local session access.' : events.length
      ? [failures && count(failures, 'failure'), prompts && count(prompts, 'prompt')].filter(Boolean).join(' · ')
      : 'No activity yet'
  };
}
