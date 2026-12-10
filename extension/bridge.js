// Content script on the tracker page. Relays window.postMessage <-> extension service worker.
// Only activates on pages that identify as the early. tracker.
(() => {
  if (!document.querySelector('meta[name="early-tracker"]')) return;
  const PAGE = 'early-tracker';
  const EXT = 'early-extension';
  const version = chrome.runtime.getManifest().version;

  const reply = (message) => window.postMessage({ source: EXT, ...message }, location.origin);

  async function send(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (error) {
      // Happens after the extension is reloaded while this tab stays open.
      return { ok: false, reason: /context invalidated/i.test(String(error)) ? 'extension-reloaded' : String(error?.message || error) };
    }
  }

  async function hello() {
    const settings = await send({ type: 'GET_SETTINGS' });
    if (!settings || settings.ok === false) return;
    reply({ type: 'HELLO', version, settings: { conversationUrl: settings.conversationUrl, promptPrefix: settings.promptPrefix } });
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window || event.origin !== location.origin || event.data?.source !== PAGE) return;
    const msg = event.data;
    switch (msg.type) {
      case 'PING':
        return hello();
      case 'GENERATE': {
        const result = await send({ type: 'GENERATE', job: msg.job, description: msg.description });
        return reply({ type: 'RESULT', requestId: msg.requestId, ...(result || { ok: false, reason: 'no-response' }) });
      }
      case 'SYNC':
        return send({ type: 'SYNC', watch: msg.watch, hidden: msg.hidden, dataBase: msg.dataBase, siteUrl: msg.siteUrl });
      case 'OPEN_OPTIONS':
        return send({ type: 'OPEN_OPTIONS' });
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes.settings) hello();
  });

  hello();
})();
