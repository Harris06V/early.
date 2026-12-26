import { test } from 'node:test';
import assert from 'node:assert/strict';
import { derive, newSalt, seal, unseal, entries, track, records, merge, materialize } from '../../web/js/vault.js';

const sample = () => ({
  saved: { a: { job: { id: 'a' }, savedAt: 13 } },
  applications: { b: { job: { id: 'b' }, notes: 'private interview notes', updatedAt: 19 } },
  hidden: { x: 17 }, watch: ['Example Company'], lastVisitAt: 500,
  settings: { chatgptUrl: 'sensitive', promptPrefix: 'secret', dataUrl: 'private' },
});

test('sync excludes settings and protects encrypted contents against wrong keys and edits', async () => {
  const salt = newSalt();
  const key = await derive('example testing passphrase', salt);
  assert.equal(key.extractable, false);
  const data = records(sample());
  const file = await seal(data, { key, salt });
  assert.ok(!(await file.text()).includes('private interview notes'));
  const reopened = await unseal(file, 'example testing passphrase');
  assert.deepEqual(reopened.data, data);
  const restored = materialize(reopened.data);
  assert.equal(restored.settings, undefined);
  assert.equal(restored.lastVisitAt, undefined);
  assert.deepEqual(restored.applications, sample().applications);
  const edited = new Uint8Array(await file.arrayBuffer());
  edited[edited.length - 1] ^= 1;
  await assert.rejects(unseal(new Blob([edited]), { key, salt }));
  await assert.rejects(unseal(file, 'a different test passphrase'));
  await assert.rejects(unseal(new Blob(['unrelated file']), { key, salt }));
});

test('offline edits merge by record, including removals and re-additions', () => {
  const a = sample(), b = sample();
  const previous = entries(sample());
  delete a.saved.a;
  a.watch = [];
  track(a, previous, 20);
  b.applications.b.notes = 'changed on another device';
  b.saved.z = { job: { id: 'z' }, savedAt: 21 };
  track(b, previous, 21);
  const combined = merge(records(a), records(b));
  assert.deepEqual(combined, merge(records(b), records(a)));
  const result = materialize(combined);
  assert.deepEqual(result.watch, []);
  assert.deepEqual(Object.keys(result.saved), ['z']);
  assert.equal(result.applications.b.notes, b.applications.b.notes);
  assert.deepEqual(merge(records(result), records(sample())), combined);
  const old = entries(result);
  result.watch.push('Example Company');
  track(result, old, 22);
  assert.deepEqual(materialize(merge(records(result), combined)).watch, result.watch);
});

test('reject unrelated settings, invalid snapshot IDs and prototype keys', () => {
  assert.throws(() => materialize({ 'settings:dataUrl': [1, 'https://example.org'] }));
  assert.throws(() => materialize({ 'saved:a': [1, { job: { id: 'b' } }] }));
  assert.throws(() => materialize({ 'applications:__proto__': [1, null] }));
});
