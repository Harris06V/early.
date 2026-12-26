// Content script on the tracker page. Relays window.postMessage <-> extension service worker.
// Only activates on pages that identify as the early. tracker.
(() => {
  if (window.top !== window || !['/early./', '/early./index.html'].includes(location.pathname) ||
      !document.querySelector('meta[name="early-tracker"]')) return;
  const PAGE = 'early-tracker';
  const EXT = 'early-extension';
  const version = chrome.runtime.getManifest().version;

  const reply = (message) => window.postMessage({ source: EXT, ...message }, location.origin);

  async function send(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch {
      // Happens after the extension is reloaded while this tab stays open.
      return { ok: false, reason: 'extension-unavailable' };
    }
  }

  const hello = () => reply({ type: 'HELLO', version });
  // Allow time to fetch a public description after a real button click.
  let coverUntil = 0, optionsUntil = 0;
  document.addEventListener('click', event => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    if (event.target.closest('[data-action="cover"]')) coverUntil = performance.now() + 30000;
    if (event.target.closest('#s-ext-options')) optionsUntil = performance.now() + 2000;
  }, true);

  window.addEventListener('message', async (event) => {
    if (event.source !== window || event.origin !== location.origin || event.data?.source !== PAGE) return;
    const msg = event.data;
    switch (msg.type) {
      case 'PING':
        return hello();
      case 'GENERATE': {
        if (performance.now() >= coverUntil) return reply({ type: 'RESULT', requestId: msg.requestId, ok: false, reason: 'click-required' });
        coverUntil = 0;
        const result = await send({ type: 'GENERATE', job: msg.job, description: msg.description });
        return reply({ type: 'RESULT', requestId: msg.requestId, ...(result || { ok: false, reason: 'no-response' }) });
      }
      case 'SYNC':
        return send({ type: 'SYNC', watch: msg.watch, hidden: msg.hidden });
      case 'OPEN_OPTIONS':
        if (performance.now() >= optionsUntil) return;
        optionsUntil = 0;
        return send({ type: 'OPEN_OPTIONS' });
    }
  });

  hello();
})();
