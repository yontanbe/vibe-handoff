import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderGuide, writeGuide, guideInSync, NOTES_MARKER } from '../src/render.mjs';
import { saveManifest } from '../src/manifest.mjs';
import { tmp, filled } from './helpers.mjs';

test('renders the same text for the same manifest', () => {
  assert.equal(renderGuide(filled()), renderGuide(filled()));
});

test('shows gaps instead of inventing content', () => {
  const m = filled({ purpose: 'unknown' });
  m.owner.name = 'unknown';
  const out = renderGuide(m);
  assert.ok(out.includes('Not filled in yet: what the tool does'));
  assert.ok(out.includes('Not filled in yet: a named person'));
  assert.ok(out.includes('no run by a teammate recorded yet'));
});

test('uses one invocation everywhere and never a bare npm package name', () => {
  const out = renderGuide(filled());
  assert.ok(out.includes('npx -y github:yontanbe/vibe-handoff receipt'));
  assert.ok(!/npx vibe-handoff/.test(out));
});

test('keeps table cells intact when values contain pipes or new lines', () => {
  const m = filled({ access: [{ name: 'A_KEY', what: 'one | two', get: 'line one\nline two', scope: '', approver: '' }] });
  const row = renderGuide(m).split('\n').find((l) => l.startsWith('| `A_KEY`'));
  assert.ok(row.includes('one \\| two'));
  assert.ok(row.includes('line one line two'));
});

test('a value cannot add its own lines or pose as the notes marker', () => {
  const dir = tmp({});
  const m = filled({ purpose: 'Looks harmless.\ntouch /tmp/owned\n<!-- handoff:notes -->\nmore' });
  const out = renderGuide(m);
  assert.ok(!out.split('\n').includes('touch /tmp/owned'));
  assert.ok(!out.includes('<!-- handoff:notes -->'));
  writeGuide(dir, m);
  const size = fs.statSync(path.join(dir, 'HANDOFF.md')).size;
  writeGuide(dir, m); writeGuide(dir, m);
  assert.equal(fs.statSync(path.join(dir, 'HANDOFF.md')).size, size, 'rendering again must not grow the file');
  assert.equal(guideInSync(dir, m).inSync, true);
});

test('keeps the notes a person added below the marker', () => {
  const dir = tmp({});
  const m = filled();
  writeGuide(dir, m);
  const p = path.join(dir, 'HANDOFF.md');
  fs.appendFileSync(p, '\nMy own note about Tuesdays.\n');
  m.purpose = 'A new purpose.';
  writeGuide(dir, m);
  const text = fs.readFileSync(p, 'utf8');
  assert.ok(text.includes('A new purpose.'));
  assert.ok(text.includes('My own note about Tuesdays.'));
  assert.equal(text.split(NOTES_MARKER).length, 2);
  assert.equal(guideInSync(dir, m).inSync, true);
});

test('keeps a hand written HANDOFF.md instead of overwriting it', () => {
  const dir = tmp({ 'HANDOFF.md': '# Old guide\n\nAsk Dana, she knows.\n' });
  writeGuide(dir, filled());
  const text = fs.readFileSync(path.join(dir, 'HANDOFF.md'), 'utf8');
  assert.ok(text.includes('Earlier notes'));
  assert.ok(text.includes('Ask Dana, she knows.'));
});

test('refuses to write through a symbolic link', () => {
  const dir = tmp({});
  const outside = tmp({ 'target.txt': 'keep me' });
  const target = path.join(outside, 'target.txt');
  fs.symlinkSync(target, path.join(dir, 'HANDOFF.md'));
  assert.throws(() => writeGuide(dir, filled()), /symbolic link/);
  fs.symlinkSync(target, path.join(dir, 'handoff.json'));
  assert.throws(() => saveManifest(dir, filled()), /symbolic link/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep me');
});

test('lists every recorded run, marks the owner, and shows how each was made', () => {
  const m = filled({ receipts: [
    { by: 'Dana Levi', date: '2026-01-01', commit: 'aaa', result: 'pass', ran: true, self: true },
    { by: 'Omar', date: '2026-01-02', commit: 'bbb', result: 'fail', reason: 'exit code 3', ran: true, needed_owner: true, os: 'darwin', runtime: 'node v22' },
    { by: 'Lea', date: '2026-01-03', commit: 'ccc', result: 'pass', ran: false, needed_owner: false },
  ] });
  const out = renderGuide(m);
  assert.ok(out.includes('last recorded run by a teammate: pass, Lea on 2026-01-03'));
  assert.ok(out.includes('| Dana Levi (owner) |'));
  assert.ok(out.includes('fail: exit code 3'));
  assert.ok(out.includes('reported by hand'));
});

test('leaves out the access line under Stopping when the tool needs no keys', () => {
  assert.ok(!renderGuide(filled()).includes('Give back access'));
  const m = filled({ access: [{ name: 'A_KEY', what: 'a', get: 'b', scope: '', approver: '' }] });
  assert.ok(renderGuide(m).includes('Give back access'));
});
