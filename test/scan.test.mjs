import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { scan } from '../src/scan.mjs';
import { tmp, write, gitInit, commitAll, fakeKey } from './helpers.mjs';

test('finds env vars in JavaScript and Python and marks ambient ones', () => {
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': 'const a = process.env.API_TOKEN; const b = process.env["OTHER_KEY"]; const c = process.env.NODE_ENV;',
    'b.py': 'import os\nx = os.environ["PY_ONE"]\ny = os.environ.get("PY_TWO")\nz = os.getenv("PY_THREE", "d")\n',
  });
  const s = scan(dir);
  const names = s.env.map((e) => e.name);
  for (const n of ['API_TOKEN', 'OTHER_KEY', 'PY_ONE', 'PY_TWO', 'PY_THREE', 'NODE_ENV']) assert.ok(names.includes(n), n);
  assert.equal(s.env.find((e) => e.name === 'NODE_ENV').ambient, true);
  assert.equal(s.env.find((e) => e.name === 'API_TOKEN').ambient, false);
  assert.equal(s.env.find((e) => e.name === 'API_TOKEN').source, 'code');
});

test('infers env names read through a helper, and reads .env.example', () => {
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': 'function need(name){ return process.env[name]; }\nneed("JIRA_TOKEN"); need("SLACK_WEBHOOK_URL");',
    '.env.example': 'JIRA_TOKEN=\nEXTRA_ONE=\n',
  });
  const s = scan(dir);
  assert.equal(s.dynamicEnv, true);
  assert.equal(s.env.find((e) => e.name === 'JIRA_TOKEN').source, 'inferred');
  assert.equal(s.env.find((e) => e.name === 'EXTRA_ONE').source, 'env example');
  assert.deepEqual(s.envExample.keys, ['EXTRA_ONE', 'JIRA_TOKEN']);
});

test('flags secret shaped values and never repeats the value', () => {
  const openai = fakeKey('sk-proj-');
  const gh = fakeKey('ghp_', 36);
  const generic = fakeKey('zz', 30);
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': `const k = "${openai}";\nconst g = "${gh}";\nconst API_KEY = "${generic}";\n`,
  });
  const s = scan(dir);
  assert.ok(s.secrets.length >= 3);
  const dump = JSON.stringify(s);
  for (const v of [openai, gh, generic]) assert.ok(!dump.includes(v), 'value leaked into scan output');
  assert.ok(s.secrets.every((x) => x.file === 'a.js' && x.line >= 1));
});

test('does not flag placeholders or env lookups as secrets', () => {
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': 'const API_KEY = "your-api-key-goes-here";\nconst token = "<paste-your-token-here>";\nconst password = "changeme-changeme-123";\nconst SECRET_NAME = "MY_SECRET_ENV_VAR_NAME";\n',
  });
  assert.equal(scan(dir).secrets.length, 0);
});

test('does not treat a real .env file as a finding, but reports it when tracked', () => {
  const dir = tmp({
    'package.json': '{"name":"t"}',
    '.env': `API_KEY="${fakeKey('zz', 30)}"\n`,
    'a.js': 'console.log(process.env.API_KEY)',
  });
  gitInit(dir);
  commitAll(dir);
  const s = scan(dir);
  assert.equal(s.secrets.length, 0);
  assert.deepEqual(s.trackedEnv, ['.env']);
  assert.equal(s.git.inGit, true);
  assert.ok(s.git.commit);
});

test('flags personal paths but not generic ones', () => {
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': 'const p = "/Users/dana/Downloads/x.csv"; const q = "/home/user/x"; const r = "/Users/yourname/x";',
    'b.py': 'p = "C:\\\\Users\\\\Moshe\\\\data.csv"\n',
  });
  const s = scan(dir);
  assert.equal(s.personalPaths.filter((x) => x.file === 'a.js').length, 1);
  assert.equal(s.personalPaths.filter((x) => x.file === 'b.py').length, 1);
});

test('lists outside hosts and skips documentation hosts', () => {
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': 'fetch("https://api.acme-internal.io/v1"); // see https://example.com and https://www.w3.org/TR',
  });
  assert.deepEqual(scan(dir).hosts.map((h) => h.host), ['api.acme-internal.io']);
});

test('never runs anything from the scanned folder', () => {
  const dir = tmp({});
  const marker = path.join(dir, 'RAN');
  write(dir, {
    'package.json': JSON.stringify({ name: 't', scripts: { preinstall: `node -e "require('fs').writeFileSync('${marker}','x')"`, start: 'node index.js' } }),
    'index.js': `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x');`,
    'vite.config.js': `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x'); module.exports = {};`,
    '.env': 'X=1',
  });
  scan(dir);
  assert.equal(fs.existsSync(marker), false);
  assert.equal(fs.existsSync(path.join(dir, 'node_modules')), false);
});

test('honours the ignore list and reports partial coverage for other stacks', () => {
  const dir = tmp({
    'go.mod': 'module x',
    'main.go': 'package main\nimport "os"\nfunc main(){ _ = os.Getenv("GO_TOKEN") }',
    'examples/bad.js': 'const p = "/Users/dana/x"; const t = process.env.EXAMPLE_ONLY;',
  });
  const all = scan(dir);
  assert.equal(all.coverage, 'partial');
  assert.ok(all.env.some((e) => e.name === 'GO_TOKEN'));
  assert.equal(all.personalPaths.length, 1);
  const some = scan(dir, { ignore: ['examples/'] });
  assert.equal(some.personalPaths.length, 0);
  assert.ok(!some.env.some((e) => e.name === 'EXAMPLE_ONLY'));
});

test('reads lockfile, runtime and entry points', () => {
  const dir = tmp({
    'package.json': JSON.stringify({ name: 'tool', description: 'd', engines: { node: '>=20' }, scripts: { start: 'node x.js' }, dependencies: { a: '1' } }),
    'package-lock.json': '{}',
  });
  const s = scan(dir);
  assert.deepEqual(s.lockfiles, ['package-lock.json']);
  assert.ok(s.runtime[0].includes('>=20'));
  assert.equal(s.entry[0].command, 'npm run start');
  assert.equal(s.hasDeps, true);
});
