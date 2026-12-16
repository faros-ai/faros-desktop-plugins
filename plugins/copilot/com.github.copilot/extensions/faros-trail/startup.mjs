// One opportunity per provider. Only a host canvas.open callback starts a viewer.
export function canvasStartup(canvasId) {
  const instanceId = `${canvasId}-live`;
  const occupied = panel => panel?.canvasId === canvasId || panel?.instanceId === instanceId;
  let stopped = false;
  let offCapabilities;
  let offShutdown;

  function stop() {
    stopped = true;
    offCapabilities?.();
    offShutdown?.();
    offCapabilities = offShutdown = undefined;
  }

  function start(session) {
    const {sessionId, rpc} = session;
    if (stopped || offShutdown || typeof sessionId !== 'string' || !sessionId.trim() ||
        typeof rpc?.metadata?.snapshot !== 'function' || typeof rpc?.canvas?.listOpen !== 'function' ||
        typeof rpc.canvas.open !== 'function') return;

    const ready = () => session.capabilities?.ui?.canvases === true;
    const cancelled = () => stopped || session.sessionId !== sessionId || session.openCanvases?.some(occupied);

    function wait() {
      offCapabilities?.();
      offCapabilities = session.on('capabilities.changed', event => {
        if (!event.agentId && !event.checkpoint && event.data?.ui?.canvases === true && ready()) void attempt();
      });
    }

    async function attempt() {
      try {
        if (cancelled()) return stop();
        if (!ready()) return wait();
        // Drop the readiness listener before yielding, including during a burst
        // of attach notifications. The SDK updates capabilities before dispatch.
        offCapabilities?.();
        offCapabilities = undefined;
        const info = await rpc.metadata.snapshot();
        if (cancelled() || info?.sessionId !== sessionId || info.isRemote !== false) return stop();
        if (!ready()) return wait();
        const {openCanvases} = await rpc.canvas.listOpen();
        if (cancelled() || !Array.isArray(openCanvases) || openCanvases.some(occupied)) return stop();
        if (!ready()) return wait();
        stop();
        await rpc.canvas.open({canvasId, instanceId});
      } catch {
        // Older or restricted hosts can still serve explicit canvas and CLI requests.
        stop();
      }
    }

    offShutdown = session.on('session.shutdown', stop);
    return attempt();
  }

  return {start, stop};
}
