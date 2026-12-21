import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp, gitInit, commitAll, filled } from './helpers.mjs';

const BIN = fileURLToPath(new URL('../bin/vibe-handoff.mjs', import.meta.url));
const cli = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });

test('the default command drafts both files and exits 0', () => {
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'index.js': 'console.log(process.env.DEMO_TOKEN)' });
  const r = cli([], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'handoff.json')));
  assert.ok(fs.existsSync(path.join(dir, 'HANDOFF.md')));
  assert.ok(r.stdout.includes('Verdict: DRAFT'));
  assert.ok(r.stdout.includes('Only a person can answer these'));
});

test('draft never overwrites an existing manifest', () => {
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'handoff.json': JSON.stringify(filled({ purpose: 'Mine, keep it.' })) });
  cli([], dir);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'handoff.json'), 'utf8')).purpose, 'Mine, keep it.');
});

test('check exits 1 on a draft, 0 when ready, and --require tried raises the bar', () => {
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'index.js': 'console.log("demo ok")' });
  cli([], dir);
  assert.equal(cli(['check'], dir).status, 1);
  fs.writeFileSync(path.join(dir, 'handoff.json'), JSON.stringify(filled()));
  cli(['render'], dir);
  assert.equal(cli(['check'], dir).status, 0);
  assert.equal(cli(['check', '--require', 'tried'], dir).status, 1);
  const j = JSON.parse(cli(['check', '--json'], dir).stdout);
  assert.equal(j.verdict, 'ready');
  assert.ok(Array.isArray(j.gates));
});

test('set changes one field and renders the guide again', () => {
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'handoff.json': JSON.stringify(filled()) });
  const r = cli(['set', 'owner.name', 'Noa Peretz'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.readFileSync(path.join(dir, 'HANDOFF.md'), 'utf8').includes('Noa Peretz'));
});

test('a teammate receipt with --run moves a committed tool to tried', () => {
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'index.js': 'console.log("demo ok")', 'handoff.json': JSON.stringify(filled()) });
  gitInit(dir);
  cli(['render'], dir);
  commitAll(dir, 'first');
  const r = cli(['receipt', '--by', 'Omar Haddad', '--run', '--needed-owner', 'no'], dir);
  assert.equal(r.status, 0, r.stderr);
  commitAll(dir, 'receipt');
  const c = cli(['check', '--require', 'tried'], dir);
  assert.equal(c.status, 0, c.stdout);
  assert.ok(c.stdout.includes('TRIED BY A TEAMMATE'));
});

test('a failing try command records a fail and exits 1', () => {
  const m = filled(); m.try.command = 'node index.js'; m.try.expect = 'this text never appears';
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'index.js': 'console.log("demo ok")', 'handoff.json': JSON.stringify(m) });
  const r = cli(['receipt', '--by', 'Omar', '--run'], dir);
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'handoff.json'), 'utf8')).receipts[0].result, 'fail');
});

test('scan --json prints no secret values and bad options exit 2', () => {
  const secret = 'zz' + 'Q9w8E7r6T5y4U3i2O1p0'.repeat(2);
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'index.js': `const API_KEY = "${secret}";` });
  const r = cli(['scan', '--json'], dir);
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).secrets.length, 1);
  assert.ok(!r.stdout.includes(secret));
  assert.equal(cli(['check', '--nope'], dir).status, 2);
  assert.equal(cli(['check'], tmp({})).status, 2);
});

test('recipe writes a file and refuses to overwrite without --force', () => {
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'handoff.json': JSON.stringify(filled()) });
  assert.equal(cli(['recipe'], dir).status, 0);
  assert.ok(fs.readFileSync(path.join(dir, 'RECIPE.md'), 'utf8').includes('Recipe: build your own demo'));
  assert.equal(cli(['recipe'], dir).status, 2);
  assert.equal(cli(['recipe', '--force'], dir).status, 0);
});
