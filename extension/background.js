import { fillComposer, extractPostingText, copyText } from './inject.js';

const DEFAULT_PREFIX =
  'Using my resume, experience, and the cover letter instructions already in this conversation, write a tailored cover letter for the job posting below.';
const DEFAULTS = {
  conversationUrl: '',
  promptPrefix: DEFAULT_PREFIX,
  notifications: true,
};
const MAX_DESCRIPTION = 14000;
const POLL_MINUTES = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getSettings() {
  const { settings } = await chrome.storage.sync.get('settings');
  return { ...DEFAULTS, ...settings };
}

function buildPrompt(prefix, job, description) {
  return [
    (prefix || DEFAULT_PREFIX).trim(),
    '',
    '---',
    job.company ? `Company: ${job.company}` : null,
    job.title ? `Role: ${job.title}` : null,
    job.locations?.length ? `Location: ${job.locations.join(' / ')}` : null,
    job.terms?.length ? `Term: ${job.terms.join(', ')}` : null,
    job.url ? `Posting: ${job.url}` : null,
    '',
    'Job description:',
    description || '(The description could not be captured automatically. Please open and read the posting at the link above.)',
  ]
    .filter((l) => l !== null)
    .join('\n');
}

/* ---------- Tabs ---------- */

function waitForComplete(tabId, timeoutMs = 30000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => t.status === 'complete' && finish(), finish);
  });
}

/** Focuses the configured conversation if it's already open anywhere, otherwise opens it. */
async function focusConversation(conversationUrl) {
  const url = conversationUrl || 'https://chatgpt.com/';
  const convId = url.match(/\/c\/([\w-]+)/)?.[1];
  const tabs = await chrome.tabs.query({ url: ['https://chatgpt.com/*', 'https://chat.openai.com/*'] });
  let tab = convId ? tabs.find((t) => t.url?.includes(`/c/${convId}`)) : null;
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
  } else {
    tab = await chrome.tabs.create({ url, active: true });
  }
  await chrome.windows.update(tab.windowId, { focused: true });
  await waitForComplete(tab.id);
  return tab;
}

/** Opens a posting in a background tab long enough to read its text. */
async function captureFromUrl(url) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await waitForComplete(tab.id, 30000);
    await sleep(1500);
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractPostingText, args: [MAX_DESCRIPTION] });
    return result?.text || null;
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function deliver(prompt) {
  const settings = await getSettings();
  if (!settings.conversationUrl) {
    await chrome.runtime.openOptionsPage();
    return { ok: false, reason: 'Set your ChatGPT conversation URL in the extension settings first.' };
  }
  const tab = await focusConversation(settings.conversationUrl);
  let result;
  try {
    [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: fillComposer, args: [prompt] });
  } catch (error) {
    result = { ok: false, reason: String(error?.message || error) };
  }
  if (result?.ok) return { ok: true, method: result.method };
  let copied = false;
  try {
    [{ result: copied }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: copyText, args: [prompt] });
  } catch {}
  return { ok: false, reason: result?.reason || 'insert-failed', chatgptOpened: true, copied };
}

async function generate(job, description) {
  const settings = await getSettings();
  let captured = false;
  if (!description && job.url) {
    description = await captureFromUrl(job.url).catch(() => null);
    captured = Boolean(description);
  }
  const outcome = await deliver(buildPrompt(settings.promptPrefix, job, description));
  return { ...outcome, captured };
}

/** Toolbar button / context menu: build the prompt from whatever job page you're on. */
async function generateFromTab(tab, selectionText) {
  let description = selectionText?.trim() || null;
  let title = tab.title;
  if (!description) {
    try {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractPostingText, args: [MAX_DESCRIPTION] });
      description = result?.text || null;
      title = result?.title || title;
    } catch {}
  }
  const settings = await getSettings();
  const prompt = buildPrompt(settings.promptPrefix, { title: title?.replace(/\s+[|\-–]\s+.*$/, ''), url: tab.url }, description);
  const outcome = await deliver(prompt);
  if (!outcome.ok) {
    notify('cover-fallback', 'Couldn’t fill ChatGPT automatically', outcome.copied ? 'The prompt is on your clipboard. Paste it into the conversation.' : `Reason: ${outcome.reason}`);
  }
}

/* ---------- Messages ---------- */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg?.type) {
      case 'GET_SETTINGS':
        return getSettings();
      case 'GENERATE':
        return generate(msg.job || {}, msg.description || null);
      case 'SYNC':
        await chrome.storage.local.set({ watch: msg.watch || [], hidden: msg.hidden || [], dataBase: msg.dataBase, siteUrl: msg.siteUrl });
        await ensureAlarm();
        return { ok: true };
      case 'OPEN_OPTIONS':
        await chrome.runtime.openOptionsPage();
        return { ok: true };
      case 'TEST_FILL':
        return deliver(buildPrompt((await getSettings()).promptPrefix, { company: 'Example Co', title: 'Software Engineer Intern', url: 'https://example.com/job' }, 'This is a test from the early. extension. Nothing will be sent.'));
      case 'POLL_NOW':
        return poll({ manual: true });
      default:
        return { ok: false, reason: 'unknown-message' };
    }
  })().then(sendResponse, (error) => sendResponse({ ok: false, reason: String(error?.message || error) }));
  return true;
});

chrome.action.onClicked.addListener((tab) => generateFromTab(tab));

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'early-cover-selection') generateFromTab(tab, info.selectionText);
  if (info.menuItemId === 'early-cover-page') generateFromTab(tab);
});

/* ---------- New-job notifications ---------- */

function notify(id, title, message, extra = {}) {
  chrome.notifications.create(id, { type: 'basic', iconUrl: 'icons/128.png', title, message, priority: 2, ...extra });
}

async function ensureAlarm() {
  const existing = await chrome.alarms.get('poll');
  if (!existing) await chrome.alarms.create('poll', { periodInMinutes: POLL_MINUTES, delayInMinutes: 0.2 });
}

async function poll({ manual = false } = {}) {
  const settings = await getSettings();
  const local = await chrome.storage.local.get(['dataBase', 'siteUrl', 'watch', 'hidden', 'seenIds', 'initialized']);
  if (!local.dataBase) return { ok: false, reason: 'Open your tracker once so the extension knows where its data lives.' };
  if (!settings.notifications && !manual) return { ok: true, skipped: true };

  const bucket = Math.floor(Date.now() / 60000);
  const res = await fetch(`${local.dataBase.replace(/\/$/, '')}/jobs.json?t=${bucket}`, { cache: 'no-store' });
  if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
  const data = await res.json();

  const watch = new Set(local.watch || []);
  const hidden = new Set(local.hidden || []);
  const candidates = data.jobs.filter((j) => j.status === 'open' && !j.baseline && (j.relevant || watch.has(j.company)) && !hidden.has(j.id));
  const seen = new Set(local.seenIds || []);
  const fresh = local.initialized ? candidates.filter((j) => !seen.has(j.id) && Date.now() - (j.discoveredAt ?? j.firstSeenAt) < 86400000) : [];
  fresh.sort((a, b) => Number(b.regions.includes('gta')) - Number(a.regions.includes('gta')));

  await chrome.storage.local.set({ seenIds: candidates.map((j) => j.id).slice(0, 8000), initialized: true, lastPollAt: Date.now(), lastScanAt: data.generatedAt });

  if (settings.notifications && fresh.length) {
    if (fresh.length <= 3) {
      for (const j of fresh) {
        notify(`job|${j.id}`, `${j.company}${watch.has(j.company) ? ' ★' : ''}`, j.title, { contextMessage: (j.locations || []).slice(0, 2).join(' / ') });
      }
    } else {
      notify('summary', `${fresh.length} new internships for you`, fresh.slice(0, 4).map((j) => `${j.company}: ${j.title}`).join('\n'), {
        type: 'list',
        items: fresh.slice(0, 5).map((j) => ({ title: j.company, message: j.title })),
      });
    }
  }
  return { ok: true, fresh: fresh.length, total: candidates.length };
}

async function openTracker(hash = '') {
  const { siteUrl } = await chrome.storage.local.get('siteUrl');
  if (!siteUrl) return;
  const target = siteUrl + hash;
  const [existing] = await chrome.tabs.query({ url: `${siteUrl}*` });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true, url: target });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: target });
  }
}

chrome.notifications.onClicked.addListener((id) => {
  if (id.startsWith('job|')) openTracker(`#/job/${encodeURIComponent(id.slice(4))}`);
  else if (id === 'summary') openTracker('#/discover');
  chrome.notifications.clear(id);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'poll') poll().catch(() => {});
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'early-cover-selection', title: 'Generate cover letter from selection', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'early-cover-page', title: 'Generate cover letter from this page', contexts: ['page'] });
  });
  await ensureAlarm();
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.runtime.onStartup.addListener(ensureAlarm);
