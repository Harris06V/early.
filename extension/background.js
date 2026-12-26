import { fillComposer, extractPostingText } from './inject.js';
import { SITE, FEED, conversation, postingUrl, isTracker, migrateSettings } from './privacy.js';

const DEFAULT_PREFIX =
  'Using my resume, experience, and the cover letter instructions already in this conversation, write a tailored cover letter for the job posting below.';
const DEFAULTS = {
  conversationUrl: '',
  promptPrefix: DEFAULT_PREFIX,
  notifications: true,
};
const MAX_DESCRIPTION = 14000;
const POLL_MINUTES = 3;
const ready = migrateSettings(chrome.storage);

async function getSettings() {
  await ready;
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, ...settings, conversationUrl: conversation(settings?.conversationUrl) };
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
    postingUrl(job.url) ? `Posting: ${postingUrl(job.url)}` : null,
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
  const url = conversationUrl;
  const tabs = await chrome.tabs.query({ url: 'https://chatgpt.com/*' });
  let tab = tabs.find((t) => conversation(t.url) === url);
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
  } else {
    tab = await chrome.tabs.create({ url, active: true });
  }
  await chrome.windows.update(tab.windowId, { focused: true });
  await waitForComplete(tab.id);
  return tab;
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
    [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fillComposer, args: [prompt, settings.conversationUrl] });
  } catch {
    result = { ok: false, reason: 'insert-failed' };
  }
  if (result?.ok) return { ok: true, method: result.method };
  return { ok: false, reason: result?.reason || 'insert-failed', chatgptOpened: true };
}

async function generate(job, description) {
  const settings = await getSettings();
  return deliver(buildPrompt(settings.promptPrefix, job, description?.slice(0, MAX_DESCRIPTION)));
}

/** Toolbar button / context menu: build the prompt from whatever job page you're on. */
async function generateFromTab(tab, selectionText) {
  if (!postingUrl(tab.url) || tab.url.startsWith(SITE) || tab.url.startsWith('https://chatgpt.com/')) {
    return notify('cover-fallback', 'Open a job posting first', 'Use the extension on an HTTPS job page.');
  }
  let description = selectionText?.trim().slice(0, MAX_DESCRIPTION) || null;
  let title = description ? '' : tab.title;
  if (!description) {
    try {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractPostingText, args: [MAX_DESCRIPTION] });
      description = result?.text || null;
      title = result?.title || title;
    } catch {}
  }
  if (!description) return notify('cover-fallback', 'No job description detected', 'Select the posting text and use the right-click menu.');
  const settings = await getSettings();
  const prompt = buildPrompt(settings.promptPrefix, { title: title?.replace(/\s+[|\-–]\s+.*$/, ''), url: selectionText ? '' : tab.url }, description);
  const outcome = await deliver(prompt);
  if (!outcome.ok) {
    notify('cover-fallback', 'Couldn’t fill ChatGPT automatically', `Reason: ${outcome.reason}`);
  }
}

/* ---------- Messages ---------- */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  const options = sender.url === chrome.runtime.getURL('options.html');
  if (options ? !['GET_SETTINGS', 'TEST_FILL', 'POLL_NOW'].includes(msg?.type)
    : !isTracker(sender) || !['GENERATE', 'SYNC', 'OPEN_OPTIONS'].includes(msg?.type)) return false;
  (async () => {
    switch (msg?.type) {
      case 'GET_SETTINGS':
        return { settings: await getSettings() };
      case 'GENERATE':
        return generate(msg.job || {}, msg.description || null);
      case 'SYNC':
        if (![msg.watch, msg.hidden].every(list => Array.isArray(list) && list.every(x => typeof x === 'string'))) return { ok: false };
        await chrome.storage.local.set({ watch: msg.watch, hidden: msg.hidden, siteUrl: SITE });
        await chrome.storage.local.remove('dataBase');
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
  })().then(sendResponse, () => sendResponse({ ok: false, reason: 'extension-error' }));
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
  const local = await chrome.storage.local.get(['siteUrl', 'watch', 'hidden', 'seenIds', 'initialized']);
  if (local.siteUrl !== SITE) return { ok: false, reason: 'Open your tracker once to connect notifications.' };
  if (!settings.notifications && !manual) return { ok: true, skipped: true };

  const bucket = Math.floor(Date.now() / 60000);
  const res = await fetch(`${FEED}/jobs.json?t=${bucket}`, { cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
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
    if (!settings.showPreviews) {
      notify('summary', 'early.', `${fresh.length} new internship${fresh.length === 1 ? '' : 's'} for you. Open the tracker to view.`);
    } else if (fresh.length <= 3) {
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
  if (siteUrl !== SITE) return;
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
