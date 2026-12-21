import test from 'node:test';
import assert from 'node:assert/strict';
import { scan } from '../src/scan.mjs';
import { draftManifest, saveManifest } from '../src/manifest.mjs';
import { check, levels, formatCheck } from '../src/check.mjs';
import { writeGuide } from '../src/render.mjs';
import { tryHash } from '../src/receipt.mjs';
import { tmp, write, gitInit, commitAll, filled, fakeKey } from './helpers.mjs';

const BASE = { 'package.json': '{"name":"demo","engines":{"node":">=20"}}', 'index.js': 'console.log("demo ok")' };

function run(dir, m) {
  saveManifest(dir, m);
  writeGuide(dir, m);
  return check(dir, m, scan(dir, { ignore: m.scan_ignore || [] }));
}
const blocking = (r) => r.blockers.map((g) => g.id);
const gate = (r, id) => r.gates.find((g) => g.id === id);
const rec = (m, over = {}) => ({
  by: 'Omar Haddad', date: '2026-01-01', commit: '', dirty: false, os: 'x', runtime: 'node', ran: true,
  result: 'pass', needed_owner: false, try_hash: tryHash(m), notes: '', ...over,
});

test('a fresh draft is a draft and names what a person must fill in', () => {
  const dir = tmp({ ...BASE, 'index.js': 'fetch("https://api.acme-internal.io"); console.log(process.env.ACME_TOKEN)' });
  const r = run(dir, draftManifest(scan(dir)));
  assert.equal(r.verdict, 'draft');
  for (const id of ['explain.purpose', 'explain.reliance', 'explain.try', 'access.how', 'own.owner', 'data.sensitivity', 'data.effects']) {
    assert.ok(blocking(r).includes(id), id);
  }
  assert.ok(!blocking(r).includes('access.declared'), 'the draft lists the env vars it found');
  assert.ok(r.warnings.some((w) => w.includes('bar is not final')));
});

test('a filled personal low risk tool is ready, not tried', () => {
  const r = run(tmp(BASE), filled());
  assert.deepEqual(blocking(r), []);
  assert.equal(r.verdict, 'ready');
  assert.equal(r.levels.level, 1);
});

test('one blocker keeps it a draft however complete the rest is', () => {
  const dir = tmp({ ...BASE, 'config.js': `export const API_KEY = "${fakeKey('zz', 30)}";` });
  const r = run(dir, filled());
  assert.equal(r.verdict, 'draft');
  assert.deepEqual(blocking(r), ['access.secrets']);
  assert.ok(formatCheck(r).includes('config.js:1'));
});

test('a finding is waived by file and line, and a new one in the same file still blocks', () => {
  const dir = tmp({ ...BASE, 'config.js': `export const API_KEY = "${fakeKey('zz', 30)}";` });
  const r = run(dir, filled({ ignore_findings: ['config.js:1'] }));
  assert.equal(r.verdict, 'ready');
  assert.equal(gate(r, 'access.secrets').state, 'declared');
  write(dir, { 'config.js': `export const API_KEY = "${fakeKey('zz', 30)}";\nexport const OTHER_TOKEN = "${fakeKey('yy', 30)}";` });
  assert.deepEqual(blocking(run(dir, filled({ ignore_findings: ['config.js:1'] }))), ['access.secrets']);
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
  const m = filled({ reliance: 'team', limits: ['unknown'], review_by: '' });
  m.owner.support = '';
  const r = run(tmp(BASE), m);
  assert.equal(r.verdict, 'draft');
  for (const id of ['explain.limits', 'own.support', 'own.review']) assert.ok(blocking(r).includes(id), id);
});

test('stand-in answers do not pass', () => {
  const m = filled({ purpose: '-', for: 'n/a' });
  m.owner.name = 'N/A'; m.data.reads = [];
  const r = run(tmp(BASE), m);
  for (const id of ['explain.purpose', 'own.owner', 'data.effects']) assert.ok(blocking(r).includes(id), id);
});

test('undeclared env vars and hosts block, a bare top level domain does not cover them, and false alarms can be waived', () => {
  const dir = tmp({ ...BASE, 'index.js': 'fetch("https://api.acme-internal.io"); console.log(process.env.ACME_TOKEN)' });
  const r = run(dir, filled({ reliance: 'team' }));
  assert.ok(blocking(r).includes('access.declared'));
  assert.ok(blocking(r).includes('data.services'));
  const lazy = filled({ reliance: 'team' });
  lazy.data.services = [{ host: 'io', what: 'everything' }];
  assert.ok(blocking(run(dir, lazy)).includes('data.services'));
  const m = filled({ reliance: 'team', access: [{ name: 'ACME_TOKEN', what: 'token', get: 'ask IT', scope: '', approver: '' }] });
  m.data.services = [{ host: 'acme-internal.io', what: 'ticket ids' }];
  m.exit.revoke = 'Delete the token.';
  const r2 = run(dir, m);
  assert.deepEqual(blocking(r2), []);
  assert.equal(gate(r2, 'access.declared').state, 'verified');
  assert.equal(gate(r2, 'data.services').state, 'verified');
  const waived = run(dir, filled({ reliance: 'team', ignore_findings: ['env:ACME_TOKEN', 'host:api.acme-internal.io'] }));
  assert.deepEqual(blocking(waived), []);
});

test('a gate is not shown as checked when the scan could not see everything', () => {
  const dir = tmp({ ...BASE, 'index.js': 'const env = process.env; console.log(env.HIDDEN_ONE)' });
  assert.equal(gate(run(dir, filled()), 'access.declared').state, 'declared');
  const dir2 = tmp({ ...BASE, 'lib/x.js': `const p = "/Users/dana/x"; const API_KEY = "${fakeKey('zz', 30)}";` });
  const r = run(dir2, filled({ scan_ignore: ['lib/'] }));
  for (const id of ['access.declared', 'access.secrets', 'run.paths']) assert.equal(gate(r, id).state, 'declared', id);
  assert.ok(r.warnings.some((w) => w.includes('lib/')));
});

test('a past review date is a warning, never a blocker', () => {
  const r = run(tmp(BASE), filled({ reliance: 'team', review_by: '2020-01-01' }));
  assert.equal(r.verdict, 'ready');
  assert.ok(r.warnings.some((w) => w.includes('2020-01-01')));
});

test('a guide that no longer matches the manifest blocks', () => {
  const dir = tmp(BASE);
  const m = filled();
  saveManifest(dir, m); writeGuide(dir, m);
  m.purpose = 'Changed after rendering.';
  assert.deepEqual(blocking(check(dir, m, scan(dir))), ['run.guide']);
});

function committed(extra = {}) {
  const dir = tmp({ ...BASE, ...extra });
  gitInit(dir);
  const m = filled();
  saveManifest(dir, m); writeGuide(dir, m);
  commitAll(dir, 'first');
  return { dir, m, at: scan(dir).git.commit };
}
function withReceipts(dir, m, receipts) {
  const next = { ...m, receipts };
  saveManifest(dir, next); writeGuide(dir, next);
  commitAll(dir, 'receipt');
  return check(dir, next, scan(dir));
}

test('a run through the receipt command by someone else, on a clean commit, counts as tried', () => {
  const { dir, m, at } = committed();
  const r = withReceipts(dir, m, [rec(m, { commit: at })]);
  assert.equal(r.verdict, 'tried');
  assert.equal(gate(r, 'evidence.receipt').state, 'verified');
  assert.equal(gate(r, 'explain.try').state, 'verified');
});

test('weaker receipts are recorded but do not count as tried', () => {
  const cases = {
    'reported by hand': { ran: false },
    'uncommitted changes': { dirty: true },
    'needed the owner': { needed_owner: true },
    'safe first run in handoff.json was changed': { try_hash: 'aaaaaaaaaaaa' },
  };
  for (const [phrase, over] of Object.entries(cases)) {
    const { dir, m, at } = committed();
    const r = withReceipts(dir, m, [rec(m, { commit: at, ...over })]);
    assert.equal(r.verdict, 'ready', phrase);
    assert.equal(gate(r, 'evidence.receipt').state, 'declared', phrase);
    assert.ok(gate(r, 'evidence.receipt').detail.includes(phrase), `${phrase}: ${gate(r, 'evidence.receipt').detail}`);
  }
});

test('the owner cannot count as a teammate by spacing, case or a later rename', () => {
  for (const by of ['Dana Levi', 'dana  levi', ' DANA LEVI ']) {
    const { dir, m, at } = committed();
    assert.equal(withReceipts(dir, m, [rec(m, { commit: at, by })]).verdict, 'ready', by);
  }
  const { dir, m, at } = committed();
  const renamed = { ...m, owner: { ...m.owner, name: 'Someone Else' } };
  assert.equal(withReceipts(dir, renamed, [rec(m, { commit: at, by: 'Dana Levi', self: true })]).verdict, 'ready');
});

test('a newer failure by a teammate outranks an older pass, and is shown', () => {
  const { dir, m, at } = committed();
  const r = withReceipts(dir, m, [rec(m, { commit: at }), rec(m, { commit: at, by: 'Lea Bar', result: 'fail', reason: 'exit code 3' })]);
  assert.equal(r.verdict, 'ready');
  assert.equal(gate(r, 'evidence.receipt').state, 'missing');
  const out = formatCheck(r);
  assert.ok(out.includes('Lea Bar') && out.includes('exit code 3') && out.includes('1 of 2'));
});

test('a receipt stays fresh when only the handoff files change, and goes stale on code changes, committed or not', () => {
  const { dir, m, at } = committed();
  const next = { ...m, receipts: [rec(m, { commit: at })] };
  let r = withReceipts(dir, m, next.receipts);
  assert.equal(r.freshness, 'fresh');
  write(dir, { 'index.js': 'console.log("changed")' });
  r = check(dir, next, scan(dir));
  assert.equal(r.freshness, 'stale');
  assert.equal(r.verdict, 'ready');
  assert.ok(formatCheck(r).includes('index.js'), 'the default output names what changed');
  commitAll(dir, 'code change');
  r = check(dir, next, scan(dir));
  assert.equal(r.freshness, 'stale');
  assert.equal(r.verdict, 'ready');
});

test('a receipt whose commit is not in the checkout says how to fix that', () => {
  const { dir, m } = committed();
  const r = withReceipts(dir, m, [rec(m, { commit: 'abcdef012345' })]);
  assert.equal(r.verdict, 'ready');
  assert.ok(gate(r, 'evidence.receipt').detail.includes('fetch-depth: 0'));
});

test('outside git a receipt cannot be tied to a version', () => {
  const m = filled();
  const r = run(tmp(BASE), { ...m, receipts: [rec(m)] });
  assert.equal(gate(r, 'evidence.receipt').state, 'declared');
  assert.equal(r.verdict, 'ready');
});

test('works for a tool that lives in a subfolder of a bigger repository', () => {
  const dir = tmp({ 'tools/demo/package.json': BASE['package.json'], 'tools/demo/index.js': BASE['index.js'], 'README.md': 'root' });
  gitInit(dir);
  const sub = `${dir}/tools/demo`;
  const m = filled();
  saveManifest(sub, m); writeGuide(sub, m);
  commitAll(dir, 'first');
  const at = scan(sub).git.commit;
  const next = { ...m, receipts: [rec(m, { commit: at })] };
  saveManifest(sub, next); writeGuide(sub, next);
  commitAll(dir, 'receipt');
  write(dir, { 'README.md': 'root changed', 'elsewhere/x.js': 'x' });
  assert.equal(scan(sub).git.dirty, false, 'changes elsewhere in the repository are not this tool\'s');
  commitAll(dir, 'unrelated');
  assert.equal(check(sub, next, scan(sub)).verdict, 'tried');
});

test('the gate counts add up', () => {
  const r = run(tmp(BASE), filled());
  const n = (s) => r.gates.filter((g) => g.state === s).length;
  assert.equal(n('verified') + n('declared') + n('missing') + n('na'), r.gates.length);
  assert.ok(formatCheck(r).includes(`${r.gates.length} in all`));
});
