import test from 'node:test';
import assert from 'node:assert/strict';
import { scan } from '../src/scan.mjs';
import { draftManifest, saveManifest } from '../src/manifest.mjs';
import { check, levels, formatCheck } from '../src/check.mjs';
import { writeGuide } from '../src/render.mjs';
import { tmp, write, gitInit, commitAll, filled, fakeKey } from './helpers.mjs';

const BASE = { 'package.json': '{"name":"demo","engines":{"node":">=20"}}', 'index.js': 'console.log("demo ok")' };

function run(dir, m) {
  saveManifest(dir, m);
  writeGuide(dir, m);
  return check(dir, m, scan(dir));
}
const blocking = (r) => r.blockers.map((g) => g.id);

test('a fresh draft is a draft and names what a person must fill in', () => {
  const dir = tmp({ ...BASE, 'index.js': 'fetch("https://api.acme-internal.io"); console.log(process.env.ACME_TOKEN)' });
  const r = run(dir, draftManifest(scan(dir)));
  assert.equal(r.verdict, 'draft');
  for (const id of ['explain.purpose', 'explain.try', 'access.how', 'own.owner', 'data.sensitivity', 'data.effects']) {
    assert.ok(blocking(r).includes(id), id);
  }
  assert.ok(!blocking(r).includes('access.declared'), 'the draft lists the env vars it found');
});

test('a filled personal low risk tool is ready, not tried', () => {
  const dir = tmp(BASE);
  const r = run(dir, filled());
  assert.deepEqual(blocking(r), []);
  assert.equal(r.verdict, 'ready');
  assert.equal(r.levels.level, 1);
});

test('one blocker keeps it a draft however complete the rest is', () => {
  const dir = tmp({ ...BASE, 'config.js': `export const API_KEY = "${fakeKey('zz', 30)}";` });
  const r = run(dir, filled());
  assert.equal(r.verdict, 'draft');
  assert.deepEqual(blocking(r), ['access.secrets']);
  const out = formatCheck(r);
  assert.ok(out.includes('config.js:1'));
});

test('a reviewed finding can be waived by file and then reads as declared', () => {
  const dir = tmp({ ...BASE, 'config.js': `export const API_KEY = "${fakeKey('zz', 30)}";` });
  const r = run(dir, filled({ ignore_findings: ['config.js'] }));
  assert.equal(r.verdict, 'ready');
  assert.equal(r.gates.find((g) => g.id === 'access.secrets').state, 'declared');
});

test('reliance and risk are separate and the higher one sets the bar', () => {
  assert.equal(levels(filled()).level, 1);
  assert.equal(levels(filled({ reliance: 'team' })).level, 2);
  assert.equal(levels(filled({ reliance: 'official' })).level, 3);
  const writes = filled(); writes.data.writes = ['posts to a channel'];
  assert.equal(levels(writes).level, 2);
  const pii = filled(); pii.data.sensitivity = 'personal';
  assert.equal(levels(pii).level, 3);
  assert.equal(levels(pii).relianceName, 'personal');
  assert.equal(levels(pii).riskName, 'high');
});

test('a higher bar turns later gates into blockers', () => {
  const dir = tmp(BASE);
  const m = filled({ reliance: 'team', limits: ['unknown'], review_by: '' });
  m.owner.support = '';
  const r = run(dir, m);
  assert.equal(r.verdict, 'draft');
  for (const id of ['explain.limits', 'own.support', 'own.review']) assert.ok(blocking(r).includes(id), id);
});

test('undeclared env vars and hosts block', () => {
  const dir = tmp({ ...BASE, 'index.js': 'fetch("https://api.acme-internal.io"); console.log(process.env.ACME_TOKEN)' });
  const r = run(dir, filled({ reliance: 'team' }));
  assert.ok(blocking(r).includes('access.declared'));
  assert.ok(blocking(r).includes('data.services'));
  const m = filled({ reliance: 'team', access: [{ name: 'ACME_TOKEN', what: 'token', get: 'ask IT', scope: '', approver: '' }] });
  m.data.services = [{ host: 'acme-internal.io', what: 'ticket ids' }];
  m.exit.revoke = 'Delete the token.';
  const r2 = run(dir, m);
  assert.deepEqual(blocking(r2), []);
  assert.equal(r2.gates.find((g) => g.id === 'access.declared').state, 'verified');
});

test('a past review date is a warning, never a blocker', () => {
  const dir = tmp(BASE);
  const r = run(dir, filled({ reliance: 'team', review_by: '2020-01-01' }));
  assert.equal(r.verdict, 'ready');
  assert.ok(r.warnings.some((w) => w.includes('2020-01-01')));
});

test('a stale guide blocks', () => {
  const dir = tmp(BASE);
  const m = filled();
  saveManifest(dir, m); writeGuide(dir, m);
  m.purpose = 'Changed after rendering.';
  const r = check(dir, m, scan(dir));
  assert.deepEqual(blocking(r), ['run.guide']);
});

test('only a pass by someone other than the owner counts as tried', () => {
  const dir = tmp(BASE);
  const rec = (by, result = 'pass') => ({ by, date: '2026-01-01', commit: '', dirty: false, os: 'x', runtime: 'node', ran: true, result, needed_owner: false, notes: '' });
  assert.equal(run(dir, filled({ receipts: [rec('Dana Levi')] })).verdict, 'ready');
  assert.equal(run(dir, filled({ receipts: [rec('Omar', 'fail')] })).verdict, 'ready');
  // outside git the commit cannot be compared, so the claim stays on the owner's word
  const r = run(dir, filled({ receipts: [rec('Omar')] }));
  assert.equal(r.gates.find((g) => g.id === 'evidence.receipt').state, 'declared');
  assert.equal(r.verdict, 'ready');
});

test('a receipt stays fresh when only the handoff files change and goes stale when code changes', () => {
  const dir = tmp(BASE);
  gitInit(dir);
  let m = filled();
  saveManifest(dir, m); writeGuide(dir, m);
  commitAll(dir, 'first');
  const at = scan(dir).git.commit;
  m = filled({ receipts: [{ by: 'Omar', date: '2026-01-01', commit: at, dirty: false, os: 'x', runtime: 'node', ran: true, result: 'pass', needed_owner: false, notes: '' }] });
  saveManifest(dir, m); writeGuide(dir, m);
  commitAll(dir, 'receipt');
  let r = check(dir, m, scan(dir));
  assert.equal(r.freshness, 'fresh');
  assert.equal(r.verdict, 'tried');
  assert.equal(r.gates.find((g) => g.id === 'explain.try').state, 'verified');
  write(dir, { 'index.js': 'console.log("changed")' });
  commitAll(dir, 'code change');
  r = check(dir, m, scan(dir));
  assert.equal(r.freshness, 'stale');
  assert.equal(r.verdict, 'ready');
});
