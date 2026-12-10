// Functions injected into pages via chrome.scripting.executeScript. Each must be fully
// self-contained: they are serialized and run in the target page, not in the worker.

/** Runs in the ChatGPT tab (MAIN world). Puts text in the composer without sending it. */
export async function fillComposer(text) {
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

  el.focus();
  if (el.tagName === 'TEXTAREA') {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return { ok: done(), method: 'textarea' };
  }

  // Replace any stale draft, then paste: ProseMirror turns pasted plain text into proper paragraphs.
  document.execCommand('selectAll', false);
  document.execCommand('delete', false);
  try {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  } catch {}
  await sleep(400);
  if (done()) return { ok: true, method: 'paste' };

  document.execCommand('selectAll', false);
  document.execCommand('insertText', false, text);
  await sleep(200);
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

/** Runs in the job posting tab. Returns the posting text (or the user's selection). */
export async function extractPostingText(maxChars) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const selection = String(window.getSelection?.() || '').trim();
  if (selection.length > 200) return { text: selection.slice(0, maxChars), title: document.title };

  const selectors = [
    '[data-automation-id="jobPostingDescription"]',
    '.job__description', '#content .body', '#content',
    '.posting-page .section-wrapper', '.posting-page',
    '[class*="_descriptionText"]', '[class*="descriptionText"]',
    '[class*="job-description"]', '[class*="jobDescription"]', '[class*="JobDescription"]',
    '[data-testid*="description" i]', '#job-details', '.jobs-description',
    'article', 'main', '[role="main"]',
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
  text ||= document.body?.innerText?.trim() || '';
  text = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n');
  return { text: text.length > 200 ? text.slice(0, maxChars) : null, title: document.title };
}

/** Runs in the ChatGPT tab (isolated world, where clipboardWrite applies). Fallback when filling fails. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
