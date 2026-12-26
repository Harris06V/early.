import { state, DEFAULT_PROMPT_PREFIX } from './store.js';
import { loadDescription } from './data.js';
import { publicLink } from './format.js';

// Bridge to the companion extension via window.postMessage (its content script relays to the service worker).
const PAGE = 'early-tracker';
const EXT = 'early-extension';
const pending = new Map();
let extension = null;
const subscribers = new Set();

export const extensionInfo = () => extension;
export const onExtensionChange = (fn) => subscribers.add(fn);

function post(message) {
  window.postMessage({ source: PAGE, ...message }, location.origin);
}

export function initBridge() {
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin || event.data?.source !== EXT) return;
    const msg = event.data;
    if (msg.type === 'HELLO') {
      const first = !extension;
      extension = { version: msg.version };
      // Discard any old mirrored extension settings. The extension owns them.
      state.settings.chatgptUrl = '';
      state.settings.promptPrefix = DEFAULT_PROMPT_PREFIX;
      if (first) syncToExtension();
      subscribers.forEach((fn) => fn(extension));
    } else if (msg.type === 'RESULT' && pending.has(msg.requestId)) {
      pending.get(msg.requestId)(msg);
      pending.delete(msg.requestId);
    }
  });
  post({ type: 'PING' });
}

/** Only send the notification preferences used by the companion. */
export function syncToExtension() {
  if (!extension) return;
  post({ type: 'SYNC', watch: state.watch, hidden: Object.keys(state.hidden) });
}

export function buildPrompt(prefix, job, description) {
  const lines = [
    (prefix || DEFAULT_PROMPT_PREFIX).trim(),
    '',
    '---',
    `Company: ${job.company}`,
    `Role: ${job.title}`,
    `Location: ${(job.locations || []).join(' / ') || 'n/a'}`,
    job.terms?.length ? `Term: ${job.terms.join(', ')}` : null,
    `Posting: ${publicLink(job.url)}`,
    '',
    'Job description:',
    description || '(The description could not be captured automatically. Please open and read the posting at the link above.)',
  ];
  return lines.filter((l) => l !== null).join('\n');
}

function requestExtension(payload, timeoutMs = 90000) {
  const requestId = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      resolve({ ok: false, reason: 'timeout' });
    }, timeoutMs);
    pending.set(requestId, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    post({ type: 'GENERATE', requestId, ...payload });
  });
}

export function conversationUrl(value) {
  try {
    const url = new URL(value);
    if (url.username || url.password || !['https://chatgpt.com', 'https://chat.openai.com'].includes(url.origin)) return '';
    const match = url.pathname.match(/^((?:\/g\/[\w-]+)?\/c\/[\w-]+)\/?$/);
    return match ? `https://chatgpt.com${match[1]}` : '';
  } catch { return ''; }
}

export function openChatGPT() {
  window.open(conversationUrl(state.settings.chatgptUrl) || 'https://chatgpt.com/', '_blank', 'noopener,noreferrer');
}

export async function generateCoverLetter(job) {
  const description = await loadDescription(job.id);
  if (extension) {
    const result = await requestExtension({
      job: { id: job.id, title: job.title, company: job.company, url: publicLink(job.url), locations: job.locations, terms: job.terms },
      description,
    });
    if (result.ok) return { mode: 'extension' };
    return { mode: 'manual', reason: result.reason, prompt: buildPrompt(DEFAULT_PROMPT_PREFIX, job, description) };
  }
  return { mode: 'manual', prompt: buildPrompt(state.settings.promptPrefix, job, description) };
}
