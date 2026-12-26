// Only these four collections cross browser boundaries. No settings, URLs for
// private chats, credentials, filters, extension configuration or visit history.
const groups = ['saved', 'applications', 'hidden', 'watch'];
const encoder = new TextEncoder();
const magic = 'early-v1';
const header = encoder.encode(magic);
const MAX_BYTES = 16 * 1024 * 1024;

export function entries(state) {
  const result = {};
  for (const group of groups) {
    if (group === 'watch') {
      for (const name of state.watch) result[`watch:${name}`] = true;
    } else {
      for (const [id, value] of Object.entries(state[group])) result[`${group}:${id}`] = value;
    }
  }
  return result;
}

// Keep deletion timestamps even when a browser is offline. Old imports use
// their original timestamps so connecting an empty browser cannot wipe a file.
export function track(state, previous, now = Date.now()) {
  const next = entries(state);
  state.revisions ??= {};
  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    if (JSON.stringify(previous[key]) === JSON.stringify(next[key])) continue;
    state.revisions[key] = Math.max(now, (state.revisions[key] || 0) + 1);
  }
  return structuredClone(next);
}

export function records(state) {
  const values = entries(state);
  const revisions = state.revisions || {};
  return Object.fromEntries([...new Set([...Object.keys(values), ...Object.keys(revisions)])].map(key => {
    const v = values[key] ?? null;
    const original = typeof v === 'number' ? v : v?.updatedAt || v?.savedAt || v?.appliedAt || 1;
    return [key, [revisions[key] || original, v]];
  }));
}

export function merge(local, remote) {
  const result = {};
  for (const key of [...new Set([...Object.keys(local), ...Object.keys(remote)])].sort()) {
    const a = local[key], b = remote[key];
    result[key] = !a ? b : !b ? a : a[0] !== b[0] ? (a[0] > b[0] ? a : b)
      : JSON.stringify(a) > JSON.stringify(b) ? a : b;
  }
  return result;
}

export function materialize(data) {
  const out = { saved: {}, applications: {}, hidden: {}, watch: [], revisions: {} };
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid records');
  for (const [key, record] of Object.entries(data)) {
    const split = key.indexOf(':');
    const group = key.slice(0, split), id = key.slice(split + 1);
    if (split < 1 || !groups.includes(group) || !id || id in Object.prototype ||
        !Array.isArray(record) || record.length !== 2 || !Number.isSafeInteger(record[0])) throw Error('Invalid record');
    const [time, value] = record;
    out.revisions[key] = time;
    if (value === null) continue;
    if (group === 'watch') {
      if (value !== true) throw Error('Invalid watch');
      out.watch.push(id);
    } else {
      if (group === 'hidden' ? !Number.isFinite(value) : value?.job?.id !== id) throw Error('Invalid job');
      out[group][id] = value;
    }
  }
  return out;
}

export function newSalt() {
  return crypto.getRandomValues(new Uint8Array(16));
}

export async function derive(passphrase, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function seal(data, { salt, key }) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = encoder.encode(JSON.stringify(data));
  if (payload.length + 52 > MAX_BYTES) throw Error('Sync file too large');
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header }, key, payload);
  return new Blob([header, salt, iv, ciphertext], { type: 'application/octet-stream' });
}

export async function unseal(file, credentials) {
  if (file.size < 52 || file.size > MAX_BYTES) throw Error('Invalid file size');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!header.every((b, i) => bytes[i] === b)) throw Error('Invalid format');
  const salt = bytes.slice(8, 24);
  const key = typeof credentials === 'string' ? await derive(credentials, salt) : credentials.key;
  if (typeof credentials !== 'string' && !salt.every((b, i) => b === credentials.salt[i])) throw Error('File changed');
  const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(24, 36), additionalData: header }, key, bytes.slice(36));
  const data = JSON.parse(new TextDecoder().decode(clear));
  materialize(data);
  return { data, salt, key };
}
