import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReceipt } from '../src/receipt.mjs';
import { filled } from './helpers.mjs';

const scanStub = { root: '/nowhere', stacks: ['node'], git: { commit: 'abc123', dirty: false } };
const today = new Date('2026-12-21T10:00:00Z');

test('needs a name', () => {
  assert.throws(() => buildReceipt(filled(), scanStub, { result: 'pass' }), /who tried it/);
});

test('runs nothing unless asked, and then needs a reported result', () => {
  let called = 0;
  const runner = () => { called++; return { code: 0, output: '' }; };
  assert.throws(() => buildReceipt(filled(), scanStub, { by: 'Omar' }, { runner }), /--run/);
  const { receipt } = buildReceipt(filled(), scanStub, { by: 'Omar', result: 'pass' }, { runner, today });
  assert.equal(called, 0);
  assert.equal(receipt.ran, false);
  assert.equal(receipt.result, 'pass');
  assert.equal(receipt.date, '2026-12-21');
  assert.equal(receipt.commit, 'abc123');
});

test('passes only when the command exits 0 and the expected text appears', () => {
  const ok = buildReceipt(filled(), scanStub, { by: 'Omar', run: true }, { runner: () => ({ code: 0, output: 'x demo ok y' }), today });
  assert.equal(ok.receipt.result, 'pass');
  assert.equal(ok.receipt.ran, true);
  const wrongText = buildReceipt(filled(), scanStub, { by: 'Omar', run: true }, { runner: () => ({ code: 0, output: 'something else' }), today });
  assert.equal(wrongText.receipt.result, 'fail');
  const crashed = buildReceipt(filled(), scanStub, { by: 'Omar', run: true }, { runner: () => ({ code: 1, output: 'demo ok' }), today });
  assert.equal(crashed.receipt.result, 'fail');
});

test('flags a run by the owner', () => {
  const r = buildReceipt(filled(), scanStub, { by: 'dana levi', result: 'pass' }, { today });
  assert.equal(r.selfRun, true);
});
