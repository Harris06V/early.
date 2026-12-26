import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { conversation, isTracker, migrateSettings, postingUrl, SITE } from '../../extension/privacy.js';
import { cleanUrl } from '../lib/ids.mjs';
import { HttpError } from '../lib/http.mjs';
import { notify } from '../lib/notify.mjs';

test('extension permission scope and trusted tracker are consistent', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../extension/manifest.json', import.meta.url)));
  assert.deepEqual(manifest.content_scripts[0].matches, [SITE + '*']);
  assert.deepEqual(manifest.host_permissions, ['https://chatgpt.com/*', 'https://raw.githubusercontent.com/*']);
  for (const p of ['tabs', 'clipboardWrite', 'clipboardRead']) assert.ok(!manifest.permissions.includes(p));
  const sender = { frameId: 0, tab: {}, url: SITE + '#/saved' };
  assert.ok(isTracker(sender));
  assert.ok(!isTracker({ ...sender, frameId: 1 }));
  assert.ok(!isTracker({ ...sender, url: new URL('/another-site/', SITE).href }));
});

test('only conversation URLs are retained and job links omit private parameters', () => {
  assert.equal(conversation('https://chat.openai.com/c/demo?extra=value#text'), 'https://chatgpt.com/c/demo');
  assert.equal(conversation('https://chatgpt.com/g/test/c/demo'), 'https://chatgpt.com/g/test/c/demo');
  for (const url of ['https://example.org/c/demo', 'https://chatgpt.com/share/demo', 'https://chatgpt.com/', 'http://chatgpt.com/c/demo']) {
    assert.equal(conversation(url), '');
  }
  const raw = 'https://example.org/job?gh_jid=10&access_token=private&email=private#text';
  assert.equal(postingUrl(raw), 'https://example.org/job?gh_jid=10');
  assert.equal(cleanUrl(raw), 'https://example.org/job?gh_jid=10');
  assert.equal(cleanUrl('https://boards.greenhouse.io/company?token=123'), 'https://boards.greenhouse.io/company?token=123');
  assert.equal(cleanUrl('https://user:pass@example.org/job'), '');
  assert.equal(new HttpError(401, raw).message, 'HTTP 401 for example.org');
});

test('private extension preferences migrate locally before clearing legacy browser sync', async () => {
  const legacy = { conversationUrl: 'https://chatgpt.com/c/demo', promptPrefix: 'sample', notifications: false };
  const area = settings => ({
    settings,
    async get() { return { settings: this.settings }; },
    async set(value) { this.settings = value.settings; },
    async remove() { delete this.settings; },
    async setAccessLevel({ accessLevel }) { this.access = accessLevel; },
  });
  const storage = { local: area(), sync: area(legacy) };
  await migrateSettings(storage);
  assert.deepEqual(storage.local.settings, legacy);
  assert.equal(storage.sync.settings, undefined);
  assert.equal(storage.local.access, 'TRUSTED_CONTEXTS');
  assert.equal(storage.sync.access, 'TRUSTED_CONTEXTS');
  const unavailable = { local: area(), sync: area(legacy) };
  unavailable.local.set = async () => { throw Error('storage unavailable'); };
  await assert.rejects(migrateSettings(unavailable));
  assert.deepEqual(unavailable.sync.settings, legacy);
});

test('notifications never follow redirects or expose private endpoints in failure logs', async t => {
  const logs = [], calls = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    calls.push(init.redirect);
    return new Response('', { status: 403 });
  });
  await notify([{ title: 'Example', company: 'Acme', locations: [], terms: [], regions: [] }], {
    env: { NTFY_TOPIC: 'private-topic', DISCORD_WEBHOOK_URL: 'https://example.org/private-endpoint' },
    log: line => logs.push(line),
  });
  assert.deepEqual(calls, ['error', 'error']);
  assert.equal(logs.length, 2);
  assert.doesNotMatch(logs.join(' '), /private|example\.org/);
});
