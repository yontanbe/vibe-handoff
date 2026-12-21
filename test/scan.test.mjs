import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { scan, scanSummary } from '../src/scan.mjs';
import { tmp, write, gitInit, commitAll, fakeKey } from './helpers.mjs';

const names = (s) => s.env.map((e) => e.name);

test('finds env vars in JavaScript and Python and marks ambient ones', () => {
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': 'const a = process.env.API_TOKEN; const b = process.env["OTHER_KEY"]; const c = process.env.NODE_ENV; const d = process.env?.OPT_ONE; const e = process.env.lower_name;',
    'b.py': 'import os\nfrom os import environ\nx = os.environ["PY_ONE"]\ny = os.environ.get("PY_TWO")\nz = os.getenv("PY_THREE", "d")\nw = environ["PY_FOUR"]\nif "PY_FIVE" in os.environ: pass\nos.environ.setdefault("PY_SIX", "1")\n',
  });
  const s = scan(dir);
  for (const n of ['API_TOKEN', 'OTHER_KEY', 'OPT_ONE', 'lower_name', 'PY_ONE', 'PY_TWO', 'PY_THREE', 'PY_FOUR', 'PY_FIVE', 'PY_SIX', 'NODE_ENV']) assert.ok(names(s).includes(n), n);
  assert.equal(s.env.find((e) => e.name === 'NODE_ENV').ambient, true);
  assert.equal(s.env.find((e) => e.name === 'API_TOKEN').ambient, false);
  assert.equal(s.unfollowedEnv.length, 0);
});

test('reads destructured env vars, and ignores writes and commented out reads', () => {
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': 'const { ONE_KEY, TWO_KEY: two, THREE_KEY = "x" } = process.env;\nprocess.env.SET_NOT_READ = "1";\n// const old = process.env.COMMENTED_OUT;\nif (process.env.COMPARED == "a") {}\n',
  });
  const s = scan(dir);
  for (const n of ['ONE_KEY', 'TWO_KEY', 'THREE_KEY', 'COMPARED']) assert.ok(names(s).includes(n), n);
  assert.ok(!names(s).includes('SET_NOT_READ'));
  assert.ok(!names(s).includes('SET_NOT_REA'));
  assert.ok(!names(s).includes('COMMENTED_OUT'));
});

test('says so when the environment is read in a way it cannot follow, without guessing names', () => {
  const licence = ['ABCD', 'EFGH', 'IJKL', 'MNOP'].join('_');
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': `function need(name){ return process.env[name]; }\nneed("JIRA_TOKEN");\nconst licence = "${licence}";\n`,
    'b.js': 'const env = process.env;\nconsole.log(env.ALIAS_ONE);\n',
    '.env.example': 'JIRA_TOKEN=\nEXTRA_ONE=\n',
  });
  const s = scan(dir);
  assert.ok(s.unfollowedEnv.some((u) => u.file === 'a.js'));
  assert.ok(s.unfollowedEnv.some((u) => u.file === 'b.js'));
  assert.equal(s.env.find((e) => e.name === 'JIRA_TOKEN').source, 'env example');
  assert.ok(!names(s).includes(licence), 'a string next to a helper must never be reported as a name');
  const everything = JSON.stringify(s) + scanSummary(s);
  assert.ok(!everything.includes(licence));
  assert.ok(scanSummary(s).includes('cannot follow'));
});

test('flags secret shaped values and never repeats the value', () => {
  const openai = fakeKey('sk-proj-');
  const gh = fakeKey('ghp_', 36);
  const generic = fakeKey('zz', 30);
  const jwt = `${fakeKey('eyJ', 20)}.${fakeKey('eyJ', 20)}.${fakeKey('sig', 12)}`;
  const dbPass = fakeKey('pw', 14);
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': `const k = "${openai}";\nconst g = "${gh}";\nconst API_KEY = "${generic}";\nconst j = "${jwt}";\nconst db = "postgres://admin:${dbPass}@db.acme-internal.io/app";\n`,
    'notes.md': `the key is ${openai}\n`,
    'prod.env': `API_KEY=${generic}\n`,
    'config.yaml': `api_key: ${generic}\n`,
    '.env.example': `REAL_TOKEN=${generic}\nEMPTY_TOKEN=\nPLACEHOLDER_TOKEN=your-token-goes-here-1234\n`,
  });
  const s = scan(dir);
  const where = s.secrets.map((x) => `${x.file}:${x.line}`);
  for (const w of ['a.js:1', 'a.js:2', 'a.js:3', 'a.js:4', 'a.js:5', 'notes.md:1', 'prod.env:1', 'config.yaml:1', '.env.example:1']) assert.ok(where.includes(w), `${w} not flagged`);
  assert.ok(!where.includes('.env.example:2') && !where.includes('.env.example:3'));
  const dump = JSON.stringify(s) + scanSummary(s);
  for (const v of [openai, gh, generic, jwt, dbPass]) assert.ok(!dump.includes(v), 'value leaked into scan output');
});

test('does not flag descriptions of secrets, placeholders or env lookups', () => {
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': [
      'const API_KEY = "your-api-key-goes-here";',
      'const token = "<paste-your-token-here>";',
      'const password = "changeme-changeme-123";',
      'const SECRET_NAME = "MY_SECRET_ENV_VAR_NAME";',
      'const tokenUrl = "https://auth.acme-internal.io/oauth/token2";',
      'const passwordResetPath = "/account/password/reset2";',
      'const secretName = "projects/acme/secrets/billing-key-v2";',
      'const API_KEY_HEADER = "X-Acme-Api-Key-Header-2";',
      'const tokenizer = "cl100k_base_tokenizer_v2";',
      'const passwordSelector = "#login-form-password-input2";',
      'const apiKey = process.env.SOME_API_KEY || "";',
    ].join('\n'),
  });
  assert.deepEqual(scan(dir).secrets, []);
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
  assert.equal(s.git.dirty, false);
});

test('warns about an untracked .env that .gitignore does not cover', () => {
  const dir = tmp({ 'package.json': '{"name":"t"}', 'a.js': 'x', '.gitignore': 'node_modules/\n' });
  gitInit(dir);
  commitAll(dir);
  write(dir, { '.env': 'A=1\n' });
  assert.ok(scan(dir).notes.some((n) => n.includes('one git add away')));
});

test('flags personal paths but not generic users, URL paths or comments', () => {
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': [
      'const p = "/Users/dana/Downloads/x.csv";',
      'const q = "/home/user/x"; const r = "/Users/yourname/x"; const e = "/home/ec2-user/app";',
      'const u = "https://intranet.acme-internal.io/home/dashboard/stats";',
      '// old: /Users/moshe/tmp/file.csv',
      'const end = "/Users/rina";',
      'const dl = "~/Downloads/tickets.csv";',
    ].join('\n'),
    'b.py': 'p = "C:\\\\Users\\\\Moshe\\\\data.csv"\n',
    'conf/app.json': '{"input": "/Users/dana/data/in.csv"}',
  });
  const s = scan(dir);
  assert.deepEqual(s.personalPaths.filter((x) => x.file === 'a.js').map((x) => x.line), [1, 5, 6]);
  assert.equal(s.personalPaths.filter((x) => x.file === 'b.py').length, 1);
  assert.equal(s.personalPaths.filter((x) => x.file === 'conf/app.json').length, 1);
});

test('lists outside hosts from code and config, and skips documentation hosts and comments', () => {
  const dir = tmp({
    'package.json': '{"name":"t"}',
    'a.js': 'fetch("https://api.acme-internal.io/v1");\n// docs: https://docs.some-vendor.io/guide\nnew WebSocket("WSS://Live.Acme-Internal.io/feed"); // see https://example.com and https://www.w3.org/TR',
    'conf/app.yaml': 'url: https://hooks.other-vendor.io/in\n',
  });
  assert.deepEqual(scan(dir).hosts.map((h) => h.host), ['api.acme-internal.io', 'hooks.other-vendor.io', 'live.acme-internal.io']);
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

test('honours the ignore list, skips nested checkouts, and reports what it skipped', () => {
  const dir = tmp({
    'go.mod': 'module x',
    'main.go': 'package main\nimport "os"\nfunc main(){ _ = os.Getenv("GO_TOKEN") }',
    'examples/bad.js': 'const p = "/Users/dana/x"; const t = process.env.EXAMPLE_ONLY;',
    'dist/bundle.js': 'const t = process.env.BUILT_ONLY;',
    'other-tool/.git/HEAD': 'ref: refs/heads/main',
    'other-tool/x.js': 'const t = process.env.NESTED_ONLY;',
    'big.js': 'x'.repeat(600 * 1024),
  });
  const all = scan(dir);
  assert.equal(all.coverage, 'partial');
  assert.ok(names(all).includes('GO_TOKEN'));
  assert.ok(!names(all).includes('BUILT_ONLY') && !names(all).includes('NESTED_ONLY'));
  assert.deepEqual(all.skipped.dirs, ['dist']);
  assert.deepEqual(all.skipped.nested, ['other-tool']);
  assert.equal(all.skipped.large, 1);
  assert.ok(all.notes.some((n) => n.includes('dist')) && all.notes.some((n) => n.includes('other-tool')));
  assert.equal(all.personalPaths.length, 1);
  const some = scan(dir, { ignore: ['examples/'] });
  assert.equal(some.personalPaths.length, 0);
  assert.ok(!names(some).includes('EXAMPLE_ONLY'));
});

test('reads lockfile, runtime, entry points and requirements pins', () => {
  const dir = tmp({
    'package.json': JSON.stringify({ name: 'tool', description: 'd', engines: { node: '>=20' }, scripts: { start: 'node x.js' }, dependencies: { a: '1' } }),
    'package-lock.json': '{}',
  });
  const s = scan(dir);
  assert.deepEqual(s.lockfiles, ['package-lock.json']);
  assert.ok(s.runtime[0].includes('>=20'));
  assert.equal(s.entry[0].command, 'npm run start');
  assert.equal(s.hasDeps, true);
  assert.equal(scan(tmp({ 'requirements.txt': 'requests==2.32.0\nflask==3.0.0  # web\n' })).pinnedRequirements, true);
  assert.equal(scan(tmp({ 'requirements.txt': 'requests>=2.0 ; python_version == "3.8"\n' })).pinnedRequirements, false);
  assert.equal(scan(tmp({ 'requirements.txt': 'flask  # pinned later, mail me @ dana\n' })).pinnedRequirements, false);
});

test('a very long single line does not stall the scan', () => {
  const dir = tmp({ 'package.json': '{"name":"t"}', 'min.js': 'tokenA1b2'.repeat(50000) });
  const t0 = Date.now();
  scan(dir);
  assert.ok(Date.now() - t0 < 3000);
});
