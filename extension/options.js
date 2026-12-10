const $ = (id) => document.getElementById(id);
const DEFAULTS = {
  conversationUrl: '',
  promptPrefix: 'Using my resume, experience, and the cover letter instructions already in this conversation, write a tailored cover letter for the job posting below.',
  notifications: true,
};

function status(text) {
  $('status').textContent = text;
  clearTimeout(status.timer);
  status.timer = setTimeout(() => ($('status').textContent = ''), 5000);
}

async function load() {
  const { settings } = await chrome.storage.sync.get('settings');
  const s = { ...DEFAULTS, ...settings };
  $('url').value = s.conversationUrl;
  $('prefix').value = s.promptPrefix;
  $('notify').checked = s.notifications;
  if (!s.conversationUrl) {
    $('url').focus();
    status('Paste the URL of the ChatGPT conversation that has your resume and instructions.');
  }

  const local = await chrome.storage.local.get(['siteUrl', 'dataBase', 'lastPollAt', 'lastScanAt']);
  const ago = (ts) => (ts ? `${Math.max(0, Math.round((Date.now() - ts) / 60000))} min ago` : 'never');
  $('meta').innerHTML = local.siteUrl
    ? `Connected to <b>${local.siteUrl}</b><br>Last checked ${ago(local.lastPollAt)} · tracker data updated ${ago(local.lastScanAt)}`
    : 'Not connected yet: open your tracker page once and the extension will pick up its data location automatically.';
}

$('save').addEventListener('click', async () => {
  const url = $('url').value.trim();
  if (url && !/^https:\/\/(chatgpt\.com|chat\.openai\.com)\//.test(url)) return status('That doesn’t look like a ChatGPT URL.');
  await chrome.storage.sync.set({ settings: { conversationUrl: url, promptPrefix: $('prefix').value.trim() || DEFAULTS.promptPrefix, notifications: $('notify').checked } });
  status('Saved');
});

$('test').addEventListener('click', async () => {
  status('Opening ChatGPT…');
  const result = await chrome.runtime.sendMessage({ type: 'TEST_FILL' });
  status(result.ok ? `Filled via ${result.method}. Check the ChatGPT tab (nothing was sent).` : `Couldn’t fill (${result.reason})${result.copied ? '. Prompt copied to clipboard.' : ''}`);
});

$('poll').addEventListener('click', async () => {
  const result = await chrome.runtime.sendMessage({ type: 'POLL_NOW' });
  status(result.ok ? `${result.total} roles for you · ${result.fresh} new since last check` : result.reason);
  load();
});

load();
