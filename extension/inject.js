// Functions injected into pages via chrome.scripting.executeScript. Each must be fully
// self-contained: they are serialized and run in the target page, not in the worker.

/** Runs in Chrome's isolated world. Only fill the configured conversation. */
export async function fillComposer(text, expected) {
  const matches = () => location.origin === 'https://chatgpt.com' && location.origin + location.pathname.replace(/\/$/, '') === expected;
  if (!matches()) return { ok: false, reason: 'wrong-conversation' };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const selectors = ['#prompt-textarea', 'div.ProseMirror[contenteditable="true"]', '[contenteditable="true"][data-virtualkeyboard]', 'textarea[name="prompt-textarea"]', 'form textarea'];
  const visible = (el) => el && el.getClientRects().length > 0;
  const findComposer = () => selectors.map((s) => document.querySelector(s)).find(visible);

  let el = null;
  const deadline = Date.now() + 25000;
  while (!el && Date.now() < deadline) {
    el = findComposer();
    if (!el) await sleep(250);
  }
  if (!el) {
    const loggedOut = /log in|sign up/i.test(document.body?.innerText.slice(0, 2000) || '');
    return { ok: false, reason: loggedOut ? 'not-logged-in' : 'composer-not-found' };
  }

  const normalize = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const probe = normalize(text).slice(0, 60);
  const tail = normalize(text).slice(-40);
  const current = () => normalize(el.tagName === 'TEXTAREA' ? el.value : el.innerText);
  const done = () => current().includes(probe) && current().includes(tail);

  if (!matches()) return { ok: false, reason: 'wrong-conversation' };
  if (current()) return { ok: false, reason: 'draft-present' };
  el.focus();
  if (el.tagName === 'TEXTAREA') {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return { ok: done(), method: 'textarea' };
  }

  // ProseMirror turns pasted plain text into proper paragraphs.
  try {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  } catch {}
  await sleep(400);
  if (!matches() || !el.isConnected) return { ok: false, reason: 'conversation-changed' };
  if (done()) return { ok: true, method: 'paste' };

  el.focus();
  document.execCommand('selectAll', false);
  document.execCommand('insertText', false, text);
  await sleep(200);
  if (!matches() || !el.isConnected) return { ok: false, reason: 'conversation-changed' };
  if (done()) return { ok: true, method: 'insertText' };

  el.innerHTML = '';
  for (const line of text.split('\n')) {
    const p = document.createElement('p');
    p.textContent = line;
    el.appendChild(p);
  }
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
  await sleep(200);
  return done() ? { ok: true, method: 'dom' } : { ok: false, reason: 'insert-failed' };
}

/** Return only recognized posting text from a tab explicitly selected by the user. */
export async function extractPostingText(maxChars) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const selectors = [
    '[data-automation-id="jobPostingDescription"]',
    '.job__description',
    '.posting-page .section-wrapper', '.posting-page',
    '[class*="_descriptionText"]', '[class*="descriptionText"]',
    '[class*="job-description"]', '[class*="jobDescription"]', '[class*="JobDescription"]',
    '[data-testid*="description" i]', '#job-details', '.jobs-description',
  ];
  const pick = () => {
    for (const s of selectors) {
      const el = document.querySelector(s);
      const text = el?.innerText?.trim();
      if (text && text.length > 400) return text;
    }
    return null;
  };

  let text = pick();
  for (let i = 0; !text && i < 16; i++) {
    await sleep(500);
    text = pick();
  }
  text ||= '';
  text = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n');
  return { text: text.length > 200 ? text.slice(0, maxChars) : null, title: document.title };
}
