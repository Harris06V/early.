import { state, save, DEFAULT_PROMPT_PREFIX } from './store.js';
import { loadDescription, dataBase, siteUrl } from './data.js';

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
    if (event.source !== window || event.data?.source !== EXT) return;
    const msg = event.data;
    if (msg.type === 'HELLO') {
      const first = !extension;
      extension = { version: msg.version, settings: msg.settings || {} };
      // Mirror the extension's settings so the no-extension fallback uses the same prompt.
      if (msg.settings?.conversationUrl) state.settings.chatgptUrl = msg.settings.conversationUrl;
      if (msg.settings?.promptPrefix) state.settings.promptPrefix = msg.settings.promptPrefix;
      save();
      if (first) syncToExtension();
      subscribers.forEach((fn) => fn(extension));
    } else if (msg.type === 'RESULT' && pending.has(msg.requestId)) {
      pending.get(msg.requestId)(msg);
      pending.delete(msg.requestId);
    }
  });
  post({ type: 'PING' });
}

/** Lets the extension notify about watched companies and skip hidden jobs, and know where data lives. */
export function syncToExtension() {
  if (!extension) return;
  post({ type: 'SYNC', watch: state.watch, hidden: Object.keys(state.hidden), dataBase: new URL(dataBase(), location.href).toString(), siteUrl: siteUrl() });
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
    `Posting: ${job.url}`,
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

export function openChatGPT() {
  window.open(state.settings.chatgptUrl || 'https://chatgpt.com/', 'early-chatgpt');
}

/**
 * Primary path: the extension focuses (or opens) your ChatGPT conversation and fills the composer.
 * Fallback: the prompt is already on the clipboard and the conversation opens in a reused named tab.
 * Returns { mode: 'extension' | 'clipboard', ok, reason }.
 */
export async function generateCoverLetter(job) {
  const description = await loadDescription(job.id);
  const prompt = buildPrompt(state.settings.promptPrefix, job, description);
  let copied = false;
  try {
    await navigator.clipboard.writeText(prompt);
    copied = true;
  } catch {
    /* clipboard can be unavailable without focus; the extension path doesn't need it */
  }

  if (extension) {
    const result = await requestExtension({
      job: { id: job.id, title: job.title, company: job.company, url: job.url, locations: job.locations, terms: job.terms },
      description,
    });
    if (result.ok) return { mode: 'extension', ok: true, captured: result.captured };
    return { mode: 'clipboard', ok: copied, reason: result.reason, chatgptOpened: result.chatgptOpened, prompt };
  }

  openChatGPT();
  return { mode: 'clipboard', ok: copied, chatgptOpened: true, prompt };
}
