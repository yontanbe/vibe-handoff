import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setPath, validateManifest, isUnknown, draftManifest, loadManifest } from '../src/manifest.mjs';
import { scan } from '../src/scan.mjs';
import { tmp, filled } from './helpers.mjs';

test('setPath returns a changed copy for text, lists and list items', () => {
  const m = filled({ access: [{ name: 'A_KEY', what: 'a', get: 'b', scope: '', approver: '' }] });
  let n = setPath(m, 'owner.name', 'Noa');
  n = setPath(n, 'data.writes', '[]');
  n = setPath(n, 'limits', '["a","b"]');
  n = setPath(n, 'access.0.get', 'Ask IT');
  n = setPath(n, 'try.command', '-m pytest');
  assert.equal(n.owner.name, 'Noa');
  assert.deepEqual(n.limits, ['a', 'b']);
  assert.equal(n.access[0].get, 'Ask IT');
  assert.equal(n.try.command, '-m pytest');
  assert.equal(m.owner.name, 'Dana Levi', 'the original is untouched');
});

test('setPath refuses anything that would leave a broken manifest', () => {
  const m = filled();
  assert.throws(() => setPath(m, '__proto__.polluted', 'yes'));
  assert.equal({}.polluted, undefined);
  assert.throws(() => setPath(m, 'access.3.get', 'ask IT'), /does not exist/);
  assert.throws(() => setPath(m, 'purpose.x', 'y'), /plain value/);
  assert.throws(() => setPath(m, 'owner.nmae', 'Dana'), /not a field/);
  assert.throws(() => setPath(m, 'reliance', 'everyone'), /reliance must be one of/);
  assert.throws(() => setPath(m, 'schema', '1'), /not set by hand/);
  assert.throws(() => setPath(m, 'receipts', '[]'), /not set by hand/);
  assert.throws(() => setPath(m, 'limits', '["a",'), /does not parse/);
  assert.equal(setPath(m, 'owner.name', 'true').owner.name, 'true');
});

test('validateManifest names the field and what it should be', () => {
  assert.deepEqual(validateManifest(filled()), []);
  const bad = { ...filled(), reliance: 'everyone', review_by: 'next week', access: [null], scan_ignore: 'examples' };
  bad.owner = { ...bad.owner, name: 5 };
  bad.data = { ...bad.data, services: [null] };
  bad.receipts = [{ by: 5 }];
  const errs = validateManifest(bad).join('\n');
  for (const part of ['reliance must be one of', 'review_by must be a date', 'access[0] must be an object', 'scan_ignore must be a list', 'owner.name must be text', 'data.services[0]', 'receipts[0].by must be text']) {
    assert.ok(errs.includes(part), part);
  }
});

test('loading a broken manifest explains itself, and a byte order mark is tolerated', () => {
  const dir = tmp({ 'handoff.json': JSON.stringify({ ...filled(), owner: { name: 5 } }) });
  assert.throws(() => loadManifest(dir), /owner\.name must be text/);
  fs.writeFileSync(path.join(dir, 'handoff.json'), `\uFEFF${JSON.stringify(filled())}`);
  assert.equal(loadManifest(dir).name, 'demo');
  fs.writeFileSync(path.join(dir, 'handoff.json'), '{not json');
  assert.throws(() => loadManifest(dir), /not valid JSON/);
});

test('empty values and stand-ins count as unknown', () => {
  for (const v of [null, undefined, '', '  ', 'unknown', 'Unknown', 'TODO', 'tbd', '?', '-', 'n/a', 'N/A', 'na', '...', 'x']) assert.equal(isUnknown(v), true, String(v));
  for (const v of ['Dana', 'none', 'Nobody', 'no']) assert.equal(isUnknown(v), false, v);
});

test('a draft never guesses an owner or how widely the tool is relied on', () => {
  const dir = tmp({ 'package.json': '{"name":"t","author":"Somebody <s@example.com>"}', 'a.js': 'process.env.SOME_TOKEN' });
  const m = draftManifest(scan(dir));
  assert.equal(m.owner.name, 'unknown');
  assert.equal(m.owner.contact, 'unknown');
  assert.equal(m.reliance, 'unknown');
  assert.equal(m.access[0].name, 'SOME_TOKEN');
  assert.deepEqual(validateManifest(m), []);
});
