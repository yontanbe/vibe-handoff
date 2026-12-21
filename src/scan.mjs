// Static scan of a tool folder. It reads files and asks git two read-only
// questions. It never installs, imports, sources or runs anything from the
// folder it scans, and it never prints a secret value.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit',
  '.venv', 'venv', 'env', '__pycache__', '.pytest_cache', '.mypy_cache', 'vendor',
  'coverage', '.turbo', '.cache', 'target', '.idea', '.vscode',
]);

const CODE_EXT = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx',
  '.py', '.sh', '.bash', '.zsh', '.rb', '.go', '.php', '.vue', '.svelte',
]);
const CONFIG_EXT = new Set(['.json', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.env']);

// Where env var detection is reliable. Everything else is reported as partial.
const SUPPORTED_STACKS = new Set(['node', 'python']);

const MAX_FILES = 4000;
const MAX_BYTES = 512 * 1024;

// Read by nearly every program and never a credential.
const AMBIENT_ENV = new Set([
  'NODE_ENV', 'PATH', 'HOME', 'USER', 'USERNAME', 'SHELL', 'PWD', 'TMPDIR', 'TEMP', 'TMP',
  'CI', 'DEBUG', 'TZ', 'LANG', 'LC_ALL', 'TERM', 'PORT', 'HOST', 'HOSTNAME', 'NO_COLOR',
  'FORCE_COLOR', 'LOG_LEVEL', 'PYTHONPATH', 'VIRTUAL_ENV', 'EDITOR', 'APPDATA', 'USERPROFILE',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'COLUMNS', 'LINES',
]);

const ENV_PATTERNS = [
  /process\.env\.([A-Z_][A-Z0-9_]*)/g,
  /process\.env\[\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]\s*\]/g,
  /import\.meta\.env\.([A-Z_][A-Z0-9_]*)/g,
  /(?:Deno|Bun)\.env\.get\(\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/g,
  /Bun\.env\.([A-Z_][A-Z0-9_]*)/g,
  /os\.environ\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\]/g,
  /os\.environ\.get\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g,
  /os\.getenv\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g,
  /ENV\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\]/g,
  /os\.Getenv\(\s*"([A-Za-z_][A-Za-z0-9_]*)"/g,
  /getenv\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g,
];

// name is shown to the reader, the matched value never is.
const DYNAMIC_ENV = [
  /process\.env\[\s*[A-Za-z_$][\w$]*\s*\]/,
  /os\.environ\[\s*[A-Za-z_]\w*\s*\]/,
  /os\.environ\.get\(\s*[A-Za-z_]\w*\s*[,)]/,
  /os\.getenv\(\s*[A-Za-z_]\w*\s*[,)]/,
];

const SECRET_PATTERNS = [
  { name: 'OpenAI style key', re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}/g },
  { name: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g },
  { name: 'GitHub fine grained token', re: /\bgithub_pat_[A-Za-z0-9_]{30,}/g },
  { name: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'Slack webhook', re: /hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/g },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'Stripe live key', re: /\b[sr]k_live_[A-Za-z0-9]{16,}/g },
  { name: 'private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g },
  {
    name: 'hardcoded credential',
    re: /\b[A-Za-z0-9_]*(?:api[_-]?key|secret|token|passwd|password)[A-Za-z0-9_]*['"]?\s*[:=]\s*['"`]([^'"`\s]{16,})['"`]/gi,
    valueGroup: 1,
  },
];

const PLACEHOLDER = /^(?:x+|\*+|\.+|<.*>|\$\{.*\}|\{\{.*\}\}|your[-_ ].*|change[-_ ]?me.*|replace[-_ ]?me.*|example.*|placeholder.*|dummy.*|test[-_]?(?:key|token|secret).*|todo.*|none|null|undefined)$/i;

const PERSONAL_PATH = [
  /\/Users\/([A-Za-z0-9._-]+)\//g,
  /\/home\/([A-Za-z0-9._-]+)\//g,
  /[A-Za-z]:\\\\?Users\\\\?([A-Za-z0-9._-]+)\\/g,
];
const GENERIC_USERS = new Set(['user', 'username', 'you', 'yourname', 'your-name', 'me', 'name', 'runner', 'node', 'app', 'ubuntu', 'shared', 'public']);

const URL_RE = /https?:\/\/([A-Za-z0-9.-]+\.[A-Za-z]{2,})(?::\d+)?/g;
const IGNORED_HOSTS = [
  /(^|\.)example\.(com|org|net)$/, /(^|\.)w3\.org$/, /(^|\.)json-schema\.org$/,
  /(^|\.)schema\.org$/, /(^|\.)mozilla\.org$/, /(^|\.)npmjs\.(com|org)$/, /(^|\.)nodejs\.org$/,
  /(^|\.)python\.org$/, /(^|\.)pypi\.org$/, /(^|\.)opensource\.org$/, /(^|\.)creativecommons\.org$/,
  /(^|\.)localhost$/, /(^|\.)github\.com$/, /(^|\.)githubusercontent\.com$/,
  /(^|\.)apache\.org$/, /(^|\.)gnu\.org$/, /(^|\.)shields\.io$/,
];

function walk(root, ignore = []) {
  const skip = ignore.map((x) => String(x).replace(/^\.\//, '').replace(/\/+$/, '')).filter(Boolean);
  const ignored = (full) => {
    const r = path.relative(root, full).split(path.sep).join('/');
    return skip.some((x) => r === x || r.startsWith(`${x}/`));
  };
  const files = [];
  let truncated = false;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const full = path.join(dir, e.name);
      if (skip.length && ignored(full)) continue;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(full);
      } else if (e.isFile()) {
        if (files.length >= MAX_FILES) { truncated = true; continue; }
        files.push(full);
      }
    }
  }
  return { files: files.sort(), truncated };
}

function readText(file) {
  try {
    const st = fs.statSync(file);
    if (st.size > MAX_BYTES) return null;
    const buf = fs.readFileSync(file);
    if (buf.includes(0)) return null;
    return buf.toString('utf8');
  } catch { return null; }
}

function lineOf(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

function git(root, args) {
  try {
    return execFileSync('git', ['-c', 'core.fsmonitor=false', '-C', root, ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000,
    }).trim();
  } catch { return null; }
}

function isEnvFile(name) {
  return name === '.env' || (/^\.env\./.test(name) && !/\.(example|sample|template|dist)$/.test(name));
}
function isEnvExample(name) {
  return /^\.env\.(example|sample|template|dist)$/.test(name) || name === 'env.example';
}

function detectStack(root, names) {
  const stacks = [];
  if (names.has('package.json')) stacks.push('node');
  if (names.has('pyproject.toml') || names.has('requirements.txt') || names.has('setup.py') || names.has('Pipfile')) stacks.push('python');
  if (names.has('go.mod')) stacks.push('go');
  if (names.has('Gemfile')) stacks.push('ruby');
  if (names.has('Cargo.toml')) stacks.push('rust');
  if (names.has('composer.json')) stacks.push('php');
  return stacks;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

export function scan(rootInput = '.', { ignore = [] } = {}) {
  const root = path.resolve(rootInput);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Not a folder: ${rootInput}`);
  }
  const { files, truncated } = walk(root, ignore);
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  const rootNames = new Set(fs.readdirSync(root));

  const stacks = detectStack(root, rootNames);
  const supported = stacks.some((s) => SUPPORTED_STACKS.has(s));

  const env = new Map();      // name -> [{file,line}]
  const inferredEnv = new Map();
  const dynamicEnvFiles = [];
  const secrets = [];         // {kind,file,line,hint}
  const personalPaths = [];   // {file,line}
  const hosts = new Map();    // host -> [{file,line}]
  const envFiles = [];
  const envExampleKeys = new Set();
  let envExampleFile = null;
  let codeFiles = 0;

  for (const file of files) {
    const base = path.basename(file);
    const ext = path.extname(file).toLowerCase();
    const r = rel(file);
    if (isEnvFile(base)) envFiles.push(r);
    if (isEnvExample(base)) {
      envExampleFile = envExampleFile || r;
      const t = readText(file) || '';
      for (const m of t.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)) envExampleKeys.add(m[1]);
    }
    const isCode = CODE_EXT.has(ext);
    const isConfig = CONFIG_EXT.has(ext) || isEnvFile(base);
    if (!isCode && !isConfig) continue;
    if (/(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|uv\.lock|poetry\.lock|handoff\.json)$/.test(r)) continue;
    const text = readText(file);
    if (text == null) continue;
    if (isCode) codeFiles++;

    if (isCode) {
      for (const re of ENV_PATTERNS) {
        re.lastIndex = 0;
        for (const m of text.matchAll(re)) {
          const name = m[1];
          if (!env.has(name)) env.set(name, []);
          const list = env.get(name);
          if (list.length < 3) list.push({ file: r, line: lineOf(text, m.index) });
        }
      }
      // Env read through a variable (an index that is a name, not a string) in a
      // helper. The names are then plain strings somewhere in the same file.
      if (DYNAMIC_ENV.some((re) => re.test(text))) {
        dynamicEnvFiles.push(r);
        for (const m of text.matchAll(/['"`]([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)['"`]/g)) {
          const name = m[1];
          if (env.has(name)) continue;
          if (!inferredEnv.has(name)) inferredEnv.set(name, []);
          const list = inferredEnv.get(name);
          if (list.length < 3) list.push({ file: r, line: lineOf(text, m.index) });
        }
      }
      for (const m of text.matchAll(URL_RE)) {
        const host = m[1].toLowerCase();
        if (IGNORED_HOSTS.some((h) => h.test(host))) continue;
        if (!hosts.has(host)) hosts.set(host, []);
        const list = hosts.get(host);
        if (list.length < 3) list.push({ file: r, line: lineOf(text, m.index) });
      }
      for (const re of PERSONAL_PATH) {
        re.lastIndex = 0;
        for (const m of text.matchAll(re)) {
          if (GENERIC_USERS.has(m[1].toLowerCase())) continue;
          personalPaths.push({ file: r, line: lineOf(text, m.index) });
        }
      }
    }

    // .env files are expected to hold secrets. What matters for them is
    // whether git tracks them, which is checked below.
    if (!isEnvFile(base)) {
      for (const p of SECRET_PATTERNS) {
        p.re.lastIndex = 0;
        for (const m of text.matchAll(p.re)) {
          const value = p.valueGroup ? m[p.valueGroup] : m[0];
          if (p.valueGroup && PLACEHOLDER.test(value)) continue;
          if (p.valueGroup && /^[a-z_]+$/i.test(value) && value.length < 24) continue;
          if (p.valueGroup && /process\.env|os\.environ|getenv/.test(value)) continue;
          secrets.push({
            kind: p.name, file: r, line: lineOf(text, m.index),
            hint: `${value.length} characters, value hidden`,
          });
        }
      }
    }
  }

  // git facts
  const inGit = git(root, ['rev-parse', '--is-inside-work-tree']) === 'true';
  let commit = null; let dirty = null; let trackedEnv = [];
  if (inGit) {
    commit = git(root, ['rev-parse', '--short=12', 'HEAD']);
    const status = git(root, ['status', '--porcelain']);
    dirty = status == null ? null : status.length > 0;
    const tracked = git(root, ['ls-files']);
    if (tracked != null) {
      const skipped = ignore.map((x) => String(x).replace(/^\.\//, '').replace(/\/+$/, '')).filter(Boolean);
      trackedEnv = tracked.split('\n')
        .filter((f) => f && isEnvFile(path.basename(f)))
        .filter((f) => !skipped.some((x) => f === x || f.startsWith(`${x}/`)));
    }
  }

  // package facts
  const pkg = rootNames.has('package.json') ? readJson(path.join(root, 'package.json')) : null;
  const lockfiles = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock', 'uv.lock', 'poetry.lock', 'Pipfile.lock', 'go.sum', 'Cargo.lock', 'Gemfile.lock', 'composer.lock']
    .filter((f) => rootNames.has(f));
  let pinnedRequirements = null;
  if (rootNames.has('requirements.txt')) {
    const lines = (readText(path.join(root, 'requirements.txt')) || '').split('\n')
      .map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !l.startsWith('-'));
    pinnedRequirements = lines.length > 0 && lines.every((l) => /==|@\s*\S+/.test(l));
  }
  const hasDeps = Boolean(
    (pkg && (Object.keys(pkg.dependencies || {}).length || Object.keys(pkg.devDependencies || {}).length))
    || rootNames.has('requirements.txt') || rootNames.has('pyproject.toml') || rootNames.has('Pipfile')
    || rootNames.has('go.mod') || rootNames.has('Gemfile') || rootNames.has('Cargo.toml') || rootNames.has('composer.json'),
  );

  const runtime = [];
  if (pkg?.engines?.node) runtime.push(`node ${pkg.engines.node} (package.json engines)`);
  for (const f of ['.nvmrc', '.node-version', '.python-version', '.tool-versions']) {
    if (rootNames.has(f)) runtime.push(`${(readText(path.join(root, f)) || '').trim().split('\n')[0]} (${f})`);
  }
  if (rootNames.has('pyproject.toml')) {
    const m = /requires-python\s*=\s*["']([^"']+)["']/.exec(readText(path.join(root, 'pyproject.toml')) || '');
    if (m) runtime.push(`python ${m[1]} (pyproject.toml)`);
  }

  const entry = [];
  if (pkg?.scripts) {
    for (const k of ['start', 'dev', 'serve', 'cli']) if (pkg.scripts[k]) entry.push({ kind: 'npm script', name: k, command: `npm run ${k}` });
  }
  if (pkg?.bin) {
    const bins = typeof pkg.bin === 'string' ? { [pkg.name || 'bin']: pkg.bin } : pkg.bin;
    for (const [k, v] of Object.entries(bins)) entry.push({ kind: 'bin', name: k, command: `node ${v}` });
  }
  if (pkg?.main && !entry.length) entry.push({ kind: 'main', name: 'main', command: `node ${pkg.main}` });
  for (const f of ['main.py', 'app.py', 'cli.py', 'run.py']) if (rootNames.has(f)) entry.push({ kind: 'python file', name: f, command: `python ${f}` });
  for (const f of ['index.js', 'index.mjs', 'main.js', 'cli.js', 'index.ts', 'main.ts']) {
    if (rootNames.has(f) && !entry.length) entry.push({ kind: 'file', name: f, command: f.endsWith('.ts') ? `npx tsx ${f}` : `node ${f}` });
  }
  for (const f of ['run.sh', 'start.sh']) if (rootNames.has(f)) entry.push({ kind: 'shell script', name: f, command: `sh ${f}` });

  const docs = ['README.md', 'README', 'readme.md', 'HANDOFF.md', 'AGENTS.md', 'CLAUDE.md', 'RECIPE.md', 'LICENSE', 'CHANGELOG.md']
    .filter((f) => rootNames.has(f));
  const hasTests = files.some((f) => /(^|\/)(tests?|__tests__|spec)\//.test(rel(f)) || /\.(test|spec)\.[a-z]+$/.test(f) || /(^|\/)test_[^/]+\.py$/.test(rel(f)));

  const gitignore = rootNames.has('.gitignore') ? (readText(path.join(root, '.gitignore')) || '') : '';
  const envIgnored = /^\s*\.env(\s|$|\*|\.)/m.test(gitignore) || /^\s*\*\.env\s*$/m.test(gitignore);

  const envList = [...env.entries()].map(([name, where]) => ({
    name, where, ambient: AMBIENT_ENV.has(name), source: 'code',
  }));
  for (const [name, where] of inferredEnv) {
    if (!env.has(name)) envList.push({ name, where, ambient: AMBIENT_ENV.has(name), source: 'inferred' });
  }
  for (const name of envExampleKeys) {
    if (!env.has(name) && !inferredEnv.has(name)) {
      envList.push({ name, where: [{ file: envExampleFile, line: 0 }], ambient: AMBIENT_ENV.has(name), source: 'env example' });
    }
  }
  envList.sort((a, b) => a.name.localeCompare(b.name));

  const notes = [];
  if (!stacks.length) notes.push('No known package file found. Stack is unknown, so this scan is partial.');
  else if (!supported) notes.push(`Stack ${stacks.join(', ')} is outside the supported set (node, python). Env and host detection is partial.`);
  if (truncated) notes.push(`More than ${MAX_FILES} files. Only the first ${MAX_FILES} were read.`);
  notes.push('Static scan only: variables built at runtime, SDK defaults and credentials inherited from the machine are not seen.');
  if (dynamicEnvFiles.length) notes.push(`Env vars are read through a variable in ${[...new Set(dynamicEnvFiles)].join(', ')}. Names marked inferred were guessed from strings in the same file.`);
  if (!inGit) notes.push('Not a git repository, so tracked files and the commit are unknown.');
  if (ignore.length) notes.push(`Left out of the scan because handoff.json says so: ${ignore.join(', ')}.`);

  return {
    schema: 1,
    root,
    name: pkg?.name || path.basename(root),
    description: pkg?.description || null,
    stacks,
    coverage: supported ? 'supported' : 'partial',
    counts: { files: files.length, codeFiles },
    entry,
    runtime,
    lockfiles,
    pinnedRequirements,
    hasDeps,
    hasTests,
    docs,
    env: envList,
    dynamicEnv: dynamicEnvFiles.length > 0,
    envExample: envExampleFile ? { file: envExampleFile, keys: [...envExampleKeys].sort() } : null,
    envFiles,
    trackedEnv,
    envIgnored,
    hosts: [...hosts.entries()].map(([host, where]) => ({ host, where })).sort((a, b) => a.host.localeCompare(b.host)),
    secrets,
    personalPaths,
    git: { inGit, commit, dirty },
    notes,
  };
}

export function scanSummary(s) {
  const out = [];
  out.push(`Tool: ${s.name}`);
  out.push(`Stack: ${s.stacks.length ? s.stacks.join(', ') : 'unknown'} (${s.coverage} scan, ${s.counts.codeFiles} code files)`);
  out.push(`How it starts: ${s.entry.length ? s.entry.map((e) => e.command).join(' | ') : 'not found'}`);
  const needs = s.env.filter((e) => !e.ambient);
  out.push(`Env vars the tool needs: ${needs.length ? needs.map((e) => (e.source === 'code' ? e.name : `${e.name} (${e.source})`)).join(', ') : 'none found'}`);
  out.push(`Outside hosts in code: ${s.hosts.length ? s.hosts.map((h) => h.host).join(', ') : 'none found'}`);
  out.push(`Secret looking values in files: ${s.secrets.length}`);
  for (const x of s.secrets.slice(0, 10)) out.push(`  ${x.file}:${x.line}  ${x.kind} (${x.hint})`);
  out.push(`Personal paths in code: ${s.personalPaths.length}`);
  for (const x of s.personalPaths.slice(0, 5)) out.push(`  ${x.file}:${x.line}`);
  out.push(`Env files tracked by git: ${s.git.inGit ? (s.trackedEnv.length ? s.trackedEnv.join(', ') : 'none') : 'unknown'}`);
  out.push(`Lockfile: ${s.lockfiles.length ? s.lockfiles.join(', ') : (s.pinnedRequirements ? 'requirements.txt, all pinned' : 'none')}`);
  out.push(`Runtime declared: ${s.runtime.length ? s.runtime.join(', ') : 'no'}`);
  out.push(`Commit: ${s.git.commit || 'unknown'}${s.git.dirty ? ' (uncommitted changes)' : ''}`);
  for (const n of s.notes) out.push(`Note: ${n}`);
  return out.join('\n');
}
