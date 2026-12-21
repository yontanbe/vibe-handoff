import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderGuide, writeGuide, guideInSync, NOTES_MARKER } from '../src/render.mjs';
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
  assert.ok(out.includes('not tried by a teammate yet'));
});

test('keeps table cells intact when values contain pipes or new lines', () => {
  const m = filled({ access: [{ name: 'A_KEY', what: 'one | two', get: 'line one\nline two', scope: '', approver: '' }] });
  const row = renderGuide(m).split('\n').find((l) => l.startsWith('| `A_KEY`'));
  assert.ok(row.includes('one \\| two'));
  assert.ok(row.includes('line one line two'));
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

test('lists receipts and credits the latest pass by someone else', () => {
  const m = filled({ receipts: [
    { by: 'Dana Levi', date: '2026-01-01', commit: 'aaa', result: 'pass', ran: true },
    { by: 'Omar', date: '2026-01-02', commit: 'bbb', result: 'pass', ran: true, needed_owner: false, os: 'darwin', runtime: 'node v22' },
  ] });
  const out = renderGuide(m);
  assert.ok(out.includes('tried by Omar on 2026-01-02 at commit bbb'));
  assert.ok(out.includes('| Omar | 2026-01-02 | bbb |'));
});
