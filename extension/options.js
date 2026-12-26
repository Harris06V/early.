import { conversation, SITE } from './privacy.js';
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
  const { settings } = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
  const s = { ...DEFAULTS, ...settings };
  $('url').value = s.conversationUrl;
  $('prefix').value = s.promptPrefix;
  $('notify').checked = s.notifications;
  $('previews').checked = Boolean(s.showPreviews);
  if (!s.conversationUrl) {
    $('url').focus();
    status('Paste the URL of the ChatGPT conversation that has your resume and instructions.');
  }

  const local = await chrome.storage.local.get(['siteUrl', 'lastPollAt', 'lastScanAt']);
  const ago = (ts) => (ts ? `${Math.max(0, Math.round((Date.now() - ts) / 60000))} min ago` : 'never');
  $('meta').textContent = local.siteUrl === SITE
    ? `Connected to ${SITE} · Last checked ${ago(local.lastPollAt)} · tracker data updated ${ago(local.lastScanAt)}`
    : 'Not connected yet: open your tracker page once and the extension will pick up its data location automatically.';
}

$('save').addEventListener('click', async () => {
  const url = $('url').value.trim();
  if (url && !conversation(url)) return status('Use a specific ChatGPT conversation URL containing /c/.');
  $('url').value = conversation(url);
  await chrome.storage.local.set({ settings: { conversationUrl: conversation(url), promptPrefix: $('prefix').value.trim() || DEFAULTS.promptPrefix, notifications: $('notify').checked, showPreviews: $('previews').checked } });
  status('Saved');
});

$('test').addEventListener('click', async () => {
  status('Opening ChatGPT…');
  const result = await chrome.runtime.sendMessage({ type: 'TEST_FILL' });
  status(result.ok ? `Filled via ${result.method}. Check the ChatGPT tab (nothing was sent).` : `Couldn’t fill (${result.reason})`);
});

$('poll').addEventListener('click', async () => {
  const result = await chrome.runtime.sendMessage({ type: 'POLL_NOW' });
  status(result.ok ? `${result.total} roles for you · ${result.fresh} new since last check` : result.reason);
  load();
});

load();
