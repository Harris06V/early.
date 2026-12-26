import { state, applyRecords, onChange, onTabUpdate } from './store.js';
import { derive, newSalt, seal, unseal, records, merge } from './vault.js';

// A file handle and a non-exportable CryptoKey can be structured-cloned in
// IndexedDB. Neither is placed in localStorage, a URL, or an export.
async function connection(value) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('early-private-sync', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('links');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('links', value === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('links');
      const req = value === undefined ? store.get('file') : value === null ? store.delete('file') : store.put(value, 'file');
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const access = { mode: 'readwrite' };
const types = [{ description: 'Encrypted early. file', accept: { 'application/octet-stream': ['.early'] } }];
const supported = Boolean(window.showOpenFilePicker && window.showSaveFilePicker && crypto.subtle && navigator.locks);
const locked = fn => navigator.locks.request('early-file-sync', fn);
let linked = false, busy = false, timer, refresh = () => {}, message = '', revision = 0;

function status(text) {
  message = text;
  const label = document.getElementById('sync-status');
  if (label) label.textContent = text;
  const badge = document.getElementById('sync-badge');
  if (badge) {
    badge.hidden = !linked;
    badge.textContent = text.startsWith('Synced') ? 'Synced' : text.startsWith('Syncing') ? 'Syncing…' : 'Sync paused';
    badge.title = text;
  }
}

async function write(handle, original, blob) {
  // A second browser or cloud client may have updated the file while we were
  // encrypting. Leave that version intact and merge it on the next pass.
  const stream = await handle.createWritable({ mode: 'exclusive' });
  try {
    const latest = await handle.getFile();
    if (latest.lastModified !== original.lastModified || latest.size !== original.size) throw Error('Version changed');
    await stream.write(blob);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
}

async function exchange(link) {
  const file = await link.handle.getFile();
  const { data } = await unseal(file, link);
  const combined = merge(records(state), data);
  if (applyRecords(combined)) refresh();
  if (JSON.stringify(data) !== JSON.stringify(combined)) await write(link.handle, file, await seal(combined, link));
}

function success() {
  status(`Synced at ${new Date().toLocaleTimeString()}. Changes merge automatically while the tracker is open.`);
}

async function run() {
  if (!linked || busy) return;
  busy = true;
  const start = revision;
  try {
    await locked(async () => {
      const link = await connection();
      if (!link) { linked = false; return status('Disconnected'); }
      if (await link.handle.queryPermission(access) !== 'granted') return status('File permission needed. Choose Resume sync.');
      await exchange(link);
      if (start === revision) success();
    });
  } catch {
    status('Could not sync. Check the file and permissions. Changes stay in this browser and will retry.');
  } finally {
    busy = false;
    if (start !== revision && linked) {
      clearTimeout(timer);
      timer = setTimeout(run, 600);
    }
  }
}

export async function disconnect() {
  if (!supported) return;
  clearTimeout(timer);
  await locked(() => connection(null));
  linked = false;
  status('Disconnected. The encrypted file and local data are unchanged.');
}

export async function initSync(onRemote) {
  refresh = onRemote;
  onTabUpdate(refresh);
  if (!supported) return;
  try {
    linked = Boolean(await connection());
  } catch {
    return status('This browser blocks storage for automatic sync.');
  }
  onChange(() => {
    if (!linked) return;
    revision++;
    clearTimeout(timer);
    status('Syncing…');
    timer = setTimeout(run, 600);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
  setInterval(() => { if (!document.hidden) run(); }, 10000);
  await run();
}

async function connect(create, passphrase) {
  const handle = create
    ? await showSaveFilePicker({ suggestedName: `early-${crypto.randomUUID().slice(0, 8)}.early`, types })
    : (await showOpenFilePicker({ types, multiple: false }))[0];
  if (await handle.requestPermission(access) !== 'granted') throw Error('No access');
  await locked(async () => {
    const file = await handle.getFile();
    let link;
    if (create) {
      if (file.size) throw Error('Existing file');
      const salt = newSalt();
      link = { handle, salt, key: await derive(passphrase, salt) };
      await write(handle, file, await seal(merge(records(state), {}), link));
    } else {
      const { key, salt } = await unseal(file, passphrase);
      link = { handle, key, salt };
    }
    await connection(link);
    linked = true;
  });
}

export function syncControls() {
  return `<div class="sheet-section" id="sync-controls">
    <h4>Private sync</h4>
    <p class="hint">Share saved jobs, applications, notes, hidden roles and watched companies. ChatGPT links, prompts and settings stay on this device.</p>
    <div id="sync-actions"></div>
    <div class="hint" style="margin:0" id="sync-status" role="status"></div>
  </div>`;
}

export function bindSync() {
  const panel = document.getElementById('sync-actions');
  panel.innerHTML = linked ? `
    <button type="button" class="btn sm" id="resume-sync">Resume sync</button>
    <button type="button" class="btn sm ghost" id="unlink-sync">Disconnect</button>` : `
    <p class="hint" style="margin:0 0 12px">${supported
      ? 'Create a new file in a private folder like OneDrive. On another browser, link that file with the same passphrase. Only link trusted browsers: each remembers file access and a local key.'
      : 'Automatic file access requires desktop Chrome or Edge. You can move an encrypted copy manually here.'}</p>
    <div class="field"><label for="sync-secret">Unique sync passphrase · 14+ characters</label>
      <input type="password" autocomplete="new-password" id="sync-secret" maxlength="256" placeholder="Keep it safe. It can’t be recovered."></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
      <button type="button" class="btn sm" id="create-sync">${supported ? 'Create sync file' : 'Download encrypted copy'}</button>
      <button type="button" class="btn sm" id="link-sync">${supported ? 'Link existing file' : 'Merge encrypted copy'}</button>
      <input type="file" id="sync-upload" accept=".early" hidden>
    </div>`;
  status(message);
  panel.onclick = async event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const input = panel.querySelector('#sync-secret');
    const secret = input?.value;
    if (input && secret.trim().length < 14) return status('Use a unique passphrase of at least 14 characters.');
    const create = button.id === 'create-sync';
    panel.querySelectorAll('button').forEach(b => b.disabled = true);
    try {
      if (button.id === 'unlink-sync') {
        await disconnect();
      } else if (button.id === 'resume-sync') {
        const link = await connection();
        if (!link) { linked = false; status('Disconnected'); }
        else if (await link.handle.requestPermission(access) === 'granted') await run();
        else status('Allow read and write access to resume sync.');
      } else if (supported) {
        await connect(create, secret);
        input.value = '';
        await run();
      } else if (create) {
        const salt = newSalt();
        const file = await seal(records(state), { salt, key: await derive(secret, salt) });
        const url = URL.createObjectURL(file);
        Object.assign(document.createElement('a'), { href: url, download: 'tracker.early' }).click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        status('Encrypted copy downloaded.');
      } else {
        const upload = panel.querySelector('#sync-upload');
        upload.onchange = async () => {
          try {
            const { data } = await unseal(upload.files[0], secret);
            if (applyRecords(data)) refresh();
            input.value = '';
            status('Encrypted copy merged.');
          } catch { status('Could not open this file. Check your passphrase.'); }
          upload.value = '';
          upload.onchange = null;
        };
        upload.click();
        return;
      }
      if (panel.isConnected) bindSync();
    } catch (error) {
      if (error.name !== 'AbortError') status('Could not connect. Check the passphrase, file and browser permissions.');
    } finally {
      panel.querySelectorAll('button').forEach(b => b.disabled = false);
    }
  };
}
