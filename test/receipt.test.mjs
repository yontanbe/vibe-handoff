import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReceipt, tryHash } from '../src/receipt.mjs';
import { filled } from './helpers.mjs';

const scanStub = { root: '/nowhere', stacks: ['node'], git: { commit: 'abc123', dirty: false } };
const today = new Date(2026, 11, 21, 0, 30);
const ok = { by: 'Omar', neededOwner: false };

test('needs a name, an outcome and an honest answer about the owner', () => {
  assert.throws(() => buildReceipt(filled(), scanStub, { result: 'pass', neededOwner: false }), /who tried it/);
  assert.throws(() => buildReceipt(filled(), scanStub, { by: 'Omar', neededOwner: false }), /--run/);
  assert.throws(() => buildReceipt(filled(), scanStub, { by: 'Omar', result: 'pass' }), /--needed-owner/);
  assert.throws(() => buildReceipt(filled(), scanStub, { ...ok, run: true, result: 'pass' }), /not both/);
});

test('runs nothing unless asked', () => {
  let called = 0;
  const runner = () => { called++; return { code: 0, output: '' }; };
  const { receipt } = buildReceipt(filled(), scanStub, { ...ok, result: 'pass' }, { runner, today });
  assert.equal(called, 0);
  assert.equal(receipt.ran, false);
  assert.equal(receipt.result, 'pass');
  assert.equal(receipt.date, '2026-12-21', 'the date is the local one');
  assert.equal(receipt.commit, 'abc123');
  assert.equal(receipt.try_hash, tryHash(filled()));
});

test('passes only when the command exits 0 and the expected text appears, and says why it failed', () => {
  const run = (r, m = filled()) => buildReceipt(m, scanStub, { ...ok, run: true }, { runner: () => r, today }).receipt;
  assert.equal(run({ code: 0, output: 'x demo ok y' }).result, 'pass');
  assert.equal(run({ code: 0, output: 'something else' }).reason, 'the expected text was not in the output');
  assert.equal(run({ code: 3, output: 'demo ok' }).reason, 'exit code 3');
  assert.equal(run({ code: 1, output: '', problem: 'timed out after 180 seconds' }).reason, 'timed out after 180 seconds');
  const noExpect = filled(); noExpect.try.expect = '';
  assert.equal(run({ code: 0, output: 'anything' }, noExpect).result, 'fail', 'nothing to compare with is not a pass');
});

test('marks a run by the owner, whatever the spacing or case', () => {
  for (const by of ['dana levi', 'Dana  Levi', ' DANA LEVI']) {
    const r = buildReceipt(filled(), scanStub, { by, neededOwner: false, result: 'pass' }, { today });
    assert.equal(r.selfRun, true);
    assert.equal(r.receipt.self, true);
  }
  assert.equal(buildReceipt(filled(), scanStub, { ...ok, result: 'pass' }, { today }).receipt.self, undefined);
});

test('the hash follows the safe first run', () => {
  const a = filled(); const b = filled(); b.try.command = 'node index.js --prod';
  assert.notEqual(tryHash(a), tryHash(b));
});
