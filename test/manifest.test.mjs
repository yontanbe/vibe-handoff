import test from 'node:test';
import assert from 'node:assert/strict';
import { setPath, validateManifest, isUnknown, draftManifest } from '../src/manifest.mjs';
import { scan } from '../src/scan.mjs';
import { tmp, filled } from './helpers.mjs';

test('setPath sets nested text, lists and list items', () => {
  const m = filled();
  setPath(m, 'owner.name', 'Noa');
  setPath(m, 'data.writes', '[]');
  setPath(m, 'limits', '["a","b"]');
  setPath(m, 'access.0.name', 'X_KEY');
  assert.equal(m.owner.name, 'Noa');
  assert.deepEqual(m.data.writes, []);
  assert.deepEqual(m.limits, ['a', 'b']);
  assert.equal(m.access[0].name, 'X_KEY');
});

test('setPath refuses prototype keys', () => {
  assert.throws(() => setPath({}, '__proto__.polluted', 'yes'));
  assert.equal({}.polluted, undefined);
});

test('validateManifest names what is wrong', () => {
  assert.deepEqual(validateManifest(filled()), []);
  const errs = validateManifest({ ...filled(), reliance: 'everyone', review_by: 'next week', access: 'none' });
  assert.equal(errs.length, 3);
});

test('unknown, empty and todo all count as unknown', () => {
  for (const v of [null, undefined, '', '  ', 'unknown', 'Unknown', 'TODO', 'tbd', '?']) assert.equal(isUnknown(v), true);
  assert.equal(isUnknown('Dana'), false);
});

test('a draft never guesses an owner', () => {
  const dir = tmp({ 'package.json': '{"name":"t","author":"Somebody <s@example.com>"}', 'a.js': 'process.env.SOME_TOKEN' });
  const m = draftManifest(scan(dir));
  assert.equal(m.owner.name, 'unknown');
  assert.equal(m.owner.contact, 'unknown');
  assert.equal(m.access[0].name, 'SOME_TOKEN');
});
