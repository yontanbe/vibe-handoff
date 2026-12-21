import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp, write, gitInit, commitAll, filled } from './helpers.mjs';

const BIN = fileURLToPath(new URL('../bin/vibe-handoff.mjs', import.meta.url));
const cli = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
const TOOL = { 'package.json': '{"name":"demo"}', 'index.js': 'console.log("demo ok")' };
const manifest = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'handoff.json'), 'utf8'));

test('the default command drafts both files and exits 0', () => {
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'index.js': 'console.log(process.env.DEMO_TOKEN)' });
  const r = cli([], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'handoff.json')));
  assert.ok(fs.existsSync(path.join(dir, 'HANDOFF.md')));
  assert.ok(r.stdout.includes('Verdict: DRAFT'));
  assert.ok(r.stdout.includes('Only a person can answer these'));
  assert.ok(r.stdout.includes('reliance'));
});

test('draft never overwrites an existing manifest, and draft --json prints only JSON', () => {
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'handoff.json': JSON.stringify(filled({ purpose: 'Mine, keep it.' })) });
  cli([], dir);
  assert.equal(manifest(dir).purpose, 'Mine, keep it.');
  const fresh = tmp(TOOL);
  const r = cli(['draft', '--json'], fresh);
  assert.equal(JSON.parse(r.stdout).verdict, 'draft');
});

test('no command except receipt --run executes anything from the folder', () => {
  const dir = tmp({});
  const marker = path.join(dir, 'RAN');
  const boom = `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x');`;
  const m = filled(); m.try.command = `node -e "${boom.replace(/"/g, '\\"')}"`; m.launch.run = m.try.command; m.launch.setup = [m.try.command];
  write(dir, {
    'package.json': JSON.stringify({ name: 't', scripts: { preinstall: 'node index.js', start: 'node index.js', test: 'node index.js' } }),
    'index.js': boom, 'vite.config.js': boom, 'handoff.json': JSON.stringify(m),
  });
  for (const args of [['draft'], ['scan'], ['scan', '--json'], ['check'], ['check', '--all'], ['check', '--json'], ['render'], ['set', 'owner.support', 'the channel'], ['recipe'], ['receipt', '--by', 'Omar', '--result', 'pass', '--needed-owner', 'no']]) {
    cli(args, dir);
    assert.equal(fs.existsSync(marker), false, `ran code during: ${args.join(' ')}`);
  }
  assert.equal(fs.existsSync(path.join(dir, 'node_modules')), false);
});

test('check exits 1 on a draft, 0 when ready, and --require tried raises the bar', () => {
  const dir = tmp(TOOL);
  cli([], dir);
  assert.equal(cli(['check'], dir).status, 1);
  fs.writeFileSync(path.join(dir, 'handoff.json'), JSON.stringify(filled()));
  cli(['render'], dir);
  assert.equal(cli(['check'], dir).status, 0);
  assert.equal(cli(['check', '--require', 'tried'], dir).status, 1);
  const j = JSON.parse(cli(['check', '--json'], dir).stdout);
  assert.equal(j.verdict, 'ready');
  assert.ok(Array.isArray(j.gates) && j.evidence.state === 'missing');
  const bad = cli(['check', '--require', 'bogus'], dir);
  assert.equal(bad.status, 2);
  assert.ok(!bad.stdout.includes('Verdict'));
});

test('set changes one field, takes values that start with a dash, and never saves a broken manifest', () => {
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'handoff.json': JSON.stringify(filled()) });
  assert.equal(cli(['set', 'owner.name', 'Noa Peretz'], dir).status, 0);
  assert.ok(fs.readFileSync(path.join(dir, 'HANDOFF.md'), 'utf8').includes('Noa Peretz'));
  assert.equal(cli(['set', 'try.command', '-m pytest'], dir).status, 0);
  assert.equal(cli(['set', 'try.expect', '--help'], dir).status, 0);
  assert.equal(manifest(dir).try.expect, '--help');
  const before = fs.readFileSync(path.join(dir, 'handoff.json'), 'utf8');
  for (const args of [['set', 'access.3.get', 'ask IT'], ['set', 'purpose.x', 'y'], ['set', 'owner.nmae', 'Dana'], ['set', 'reliance', 'everyone'], ['set', 'schema', '1']]) {
    const r = cli(args, dir);
    assert.equal(r.status, 2, args.join(' '));
    assert.ok(r.stderr.startsWith('vibe-handoff: '));
  }
  assert.equal(fs.readFileSync(path.join(dir, 'handoff.json'), 'utf8'), before);
  assert.equal(cli(['check'], dir).status, 0, 'still usable after the refused edits');
});

test('a wrongly typed manifest gets an explanation, not a JavaScript error', () => {
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'handoff.json': JSON.stringify({ ...filled(), access: [null], scan_ignore: 'examples' }) });
  for (const cmd of ['check', 'render', 'draft', 'recipe']) {
    const r = cli([cmd], dir);
    assert.equal(r.status, 2, cmd);
    assert.ok(r.stderr.includes('access[0] must be an object') && r.stderr.includes('scan_ignore must be a list'), `${cmd}: ${r.stderr}`);
    assert.ok(!/is not a function|Cannot read properties/.test(r.stderr), r.stderr);
  }
  assert.equal(cli(['scan'], dir).status, 0, 'scan still works so the owner can see the facts');
});

test('a run by a teammate through --run moves a committed tool to tried', () => {
  const dir = tmp({ ...TOOL, 'handoff.json': JSON.stringify(filled()) });
  gitInit(dir);
  cli(['render'], dir);
  commitAll(dir, 'first');
  const r = cli(['receipt', '--by', 'Omar Haddad', '--run', '--needed-owner', 'no'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stderr.includes('Running the safe first run'));
  commitAll(dir, 'receipt');
  const c = cli(['check', '--require', 'tried'], dir);
  assert.equal(c.status, 0, c.stdout);
  assert.ok(c.stdout.includes('TRIED BY A TEAMMATE'));
});

test('the owner cannot reach tried alone: not by hand, not under another spelling, not after a rename', () => {
  const dir = tmp({ ...TOOL, 'handoff.json': JSON.stringify(filled()) });
  gitInit(dir);
  cli(['render'], dir);
  commitAll(dir, 'first');
  const tried = () => { commitAll(dir, 'r'); return cli(['check', '--require', 'tried'], dir).status === 0; };
  const hand = cli(['receipt', '--by', 'Omar Test', '--result', 'pass', '--needed-owner', 'no'], dir);
  assert.ok(hand.stdout.includes('reported by hand'));
  assert.equal(tried(), false);
  assert.ok(cli(['receipt', '--by', 'dana  LEVI', '--run', '--needed-owner', 'no'], dir).stdout.includes('listed as the owner'));
  assert.equal(tried(), false);
  cli(['set', 'owner.name', 'Somebody New'], dir);
  assert.equal(tried(), false);
});

test('receipt asks for what it needs before running anything, and records why a run failed', () => {
  const m = filled(); m.try.command = 'node index.js'; m.try.expect = 'this text never appears';
  const dir = tmp({ ...TOOL, 'handoff.json': JSON.stringify(m) });
  const noBy = cli(['receipt', '--run', '--needed-owner', 'no'], dir);
  assert.equal(noBy.status, 2);
  assert.ok(!noBy.stderr.includes('Running the safe first run'));
  assert.equal(cli(['receipt', '--by', 'Omar', '--run'], dir).status, 2);
  assert.equal(cli(['receipt', '--by', 'Omar', '--run', '--needed-owner', 'maybe'], dir).status, 2);
  assert.equal(manifest(dir).receipts.length, 0);
  const r = cli(['receipt', '--by', 'Omar', '--run', '--needed-owner', 'yes', '--got-access', 'no'], dir);
  assert.equal(r.status, 1);
  assert.ok(r.stdout.includes('Why it failed: the expected text was not in the output'));
  const saved = manifest(dir).receipts[0];
  assert.equal(saved.result, 'fail');
  assert.equal(saved.needed_owner, true);
  assert.equal(saved.own_access, false);
});

test('refuses to write through a symbolic link planted in the folder', () => {
  const outside = tmp({ 'rc': 'export PATH=$PATH\n' });
  const dir = tmp({ ...TOOL, 'handoff.json': JSON.stringify(filled()) });
  fs.symlinkSync(path.join(outside, 'rc'), path.join(dir, 'HANDOFF.md'));
  fs.symlinkSync(path.join(outside, 'new.md'), path.join(dir, 'RECIPE.md'));
  const r = cli([], dir);
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes('symbolic link'));
  assert.equal(cli(['recipe', '--force'], dir).status, 2);
  assert.equal(fs.readFileSync(path.join(outside, 'rc'), 'utf8'), 'export PATH=$PATH\n');
  assert.equal(fs.existsSync(path.join(outside, 'new.md')), false);
});

test('scan --json prints no secret values, and mistakes get a clear message', () => {
  const secret = 'zz' + 'Q9w8E7r6T5y4U3i2O1p0'.repeat(2);
  const dir = tmp({ 'package.json': '{"name":"demo"}', 'index.js': `const API_KEY = "${secret}";` });
  const r = cli(['scan', '--json'], dir);
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).secrets.length, 1);
  assert.ok(!r.stdout.includes(secret));
  assert.equal(cli(['check', '--nope'], dir).status, 2);
  assert.equal(cli(['check'], tmp({})).status, 2);
  const typo = cli(['recipt', '--by', 'X'], dir);
  assert.equal(typo.status, 2);
  assert.ok(typo.stderr.includes('neither a command nor a folder'));
});

test('recipe works without a manifest, leaves no handoff files, and refuses to overwrite', () => {
  const dir = tmp(TOOL);
  assert.equal(cli(['recipe'], dir).status, 0);
  assert.ok(fs.readFileSync(path.join(dir, 'RECIPE.md'), 'utf8').includes('Recipe: build your own demo'));
  assert.equal(fs.existsSync(path.join(dir, 'handoff.json')), false);
  assert.equal(fs.existsSync(path.join(dir, 'HANDOFF.md')), false);
  assert.equal(cli(['recipe'], dir).status, 2);
  assert.equal(cli(['recipe', '--force'], dir).status, 0);
});

test('works in a folder whose path has spaces', () => {
  const base = tmp({});
  const dir = path.join(base, 'my tool');
  fs.mkdirSync(dir);
  write(dir, TOOL);
  assert.equal(cli([], dir).status, 0);
  assert.equal(cli(['check', dir], base).status, 1);
});
