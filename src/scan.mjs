// Static scan of a tool folder. It reads files as text and asks git a few
// read-only questions. It never installs, imports, sources or runs anything
// from the folder it scans, and it never puts a secret value in its output:
// findings are reported as file, line and kind.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Folders that hold other people's code or build output. Skipped, and named
// in the notes when present, so nobody reads a clean result as "all of it".
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit',
  '.venv', 'venv', 'env', '__pycache__', '.pytest_cache', '.mypy_cache', 'vendor',
  'coverage', '.turbo', '.cache', 'target', '.idea', '.vscode',
]);
const QUIET_SKIPS = new Set(['.git', 'node_modules', '__pycache__', '.pytest_cache', '.mypy_cache', '.idea', '.vscode', '.cache', '.turbo']);

const CODE_EXT = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx',
  '.py', '.sh', '.bash', '.zsh', '.rb', '.go', '.php', '.vue', '.svelte',
]);
const CONFIG_EXT = new Set(['.json', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.env', '.conf', '.properties']);
const LOCK_RE = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock|uv\.lock|poetry\.lock|Pipfile\.lock|composer\.lock|Cargo\.lock|Gemfile\.lock|go\.sum)$/;

// Where env var detection is reliable. Everything else is reported as partial.
const SUPPORTED_STACKS = new Set(['node', 'python']);

const MAX_FILES = 4000;
const MAX_BYTES = 512 * 1024;
const MAX_LINE = 2000;

// Read by nearly every program and never a credential.
const AMBIENT_ENV = new Set([
  'NODE_ENV', 'PATH', 'HOME', 'USER', 'USERNAME', 'SHELL', 'PWD', 'TMPDIR', 'TEMP', 'TMP',
  'CI', 'DEBUG', 'TZ', 'LANG', 'LC_ALL', 'TERM', 'PORT', 'HOST', 'HOSTNAME', 'NO_COLOR',
  'FORCE_COLOR', 'LOG_LEVEL', 'PYTHONPATH', 'VIRTUAL_ENV', 'EDITOR', 'APPDATA', 'USERPROFILE',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'COLUMNS', 'LINES',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'GITHUB_ACTIONS',
]);

const NAME = '[A-Za-z_][A-Za-z0-9_]*';
// Each pattern captures one env var name that the code reads.
const ENV_PATTERNS = [
  new RegExp(`process\\.env\\??\\.(${NAME})\\b(?!\\s*=[^=])`, 'g'),
  new RegExp(`process\\.env\\??\\.?\\[\\s*['"\`](${NAME})['"\`]\\s*\\](?!\\s*=[^=])`, 'g'),
  new RegExp(`import\\.meta\\.env\\.(${NAME})`, 'g'),
  new RegExp(`(?:Deno|Bun)\\.env\\.get\\(\\s*['"\`](${NAME})['"\`]`, 'g'),
  new RegExp(`Bun\\.env\\.(${NAME})`, 'g'),
  new RegExp(`\\benviron\\[\\s*['"](${NAME})['"]\\s*\\](?!\\s*=[^=])`, 'g'),
  new RegExp(`\\benviron\\.(?:get|pop|setdefault)\\(\\s*['"](${NAME})['"]`, 'g'),
  new RegExp(`['"](${NAME})['"]\\s+(?:not\\s+)?in\\s+(?:os\\.)?environ\\b`, 'g'),
  new RegExp(`\\bENV\\[\\s*['"](${NAME})['"]\\s*\\]`, 'g'),
  new RegExp(`os\\.Getenv\\(\\s*"(${NAME})"`, 'g'),
  new RegExp(`\\bgetenv\\(\\s*['"](${NAME})['"]`, 'g'),
];
// Destructuring straight from the environment object.
const ENV_DESTRUCTURE = /\{([^{}]{1,400})\}\s*=\s*process\.env\b/g;
// Any mention of the environment at all. Compared with what the patterns
// above consumed, to know whether something was read in a way we cannot follow.
const ENV_MENTION = /process\.env\b|import\.meta\.env\b|\bos\.environ\b|\bos\.getenv\b|from\s+['"](?:node:)?process['"]/g;

// name is shown to the reader, the matched value never is.
const PREFIXED_SECRETS = [
  { name: 'OpenAI style key', re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}/g },
  { name: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g },
  { name: 'GitHub fine grained token', re: /\bgithub_pat_[A-Za-z0-9_]{30,}/g },
  { name: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'Slack webhook', re: /hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/g },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'Stripe live key', re: /\b[sr]k_live_[A-Za-z0-9]{16,}/g },
  { name: 'JSON web token', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g },
  { name: 'password inside a URL', re: /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s:/@'"`]{1,60}:([^\s:/@'"`${}<>]{4,})@[A-Za-z0-9.-]+/g },
  { name: 'private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g },
];
// identifier = "value" in code and quoted config
const ASSIGNED_QUOTED = /\b([A-Za-z0-9_.-]{0,40}(?:api[_-]?key|secret|token|passwd|password|auth)[A-Za-z0-9_]{0,40})['"]?\s*[:=]\s*['"`]([^'"`\s]{16,200})['"`]/gi;
// KEY=value or key: value, unquoted, in env style and config files
const ASSIGNED_BARE = /^\s*(?:export\s+)?([A-Za-z0-9_.-]{0,40}(?:api[_-]?key|secret|token|passwd|password)[A-Za-z0-9_.-]{0,40})\s*[:=]\s*([^\s'"`#]{16,200})\s*$/gim;

const PLACEHOLDER = /^(?:x+|\*+|\.+|<.*>|\$\{.*\}|\{\{.*\}\}|%.*%|your[-_ ]?.*|change[-_ ]?me.*|replace[-_ ]?me.*|example.*|placeholder.*|dummy.*|sample.*|test[-_]?(?:key|token|secret).*|todo.*|none|null|undefined|true|false)$/i;
// Names that hold a description of a secret, not a secret.
const NOT_A_SECRET_NAME = /(?:url|uri|path|name|header|selector|hint|field|label|prefix|suffix|file|dir|endpoint|type|param|cookie|message|msg|text|title|regex|pattern|env|var|id|ttl|expiry|expires|length|len|count|limit|budget)s?$|tokeniz|token_?(?:count|limit|max|min)/i;

function looksRandom(v) {
  if (/^(?:https?:|wss?:|\/|\.|#|~)/i.test(v)) return false;
  if (/process\.env|os\.environ|getenv|\$\{|\{\{/.test(v)) return false;
  if (PLACEHOLDER.test(v)) return false;
  return /[A-Za-z]/.test(v) && /[0-9]/.test(v);
}

const PERSONAL_PATH = [
  /\/Users\/([A-Za-z0-9._-]+)(?=[\/'"`\s]|$)/g,
  /\/home\/([A-Za-z0-9._-]+)(?=[\/'"`\s]|$)/g,
  /[A-Za-z]:\\\\?Users\\\\?([A-Za-z0-9._-]+)(?=[\\'"`\s]|$)/g,
  /(?:^|['"`\s(=])(~)\/(?:Downloads|Desktop|Documents)\b/g,
];
const GENERIC_USERS = new Set([
  'user', 'username', 'you', 'yourname', 'your-name', 'me', 'name', 'runner', 'node', 'app', 'ubuntu',
  'shared', 'public', 'ec2-user', 'vscode', 'deploy', 'root', 'admin', 'git', 'www-data', 'circleci', 'codespace', 'default',
]);

const URL_RE = /\b(?:https?|wss?):\/\/([A-Za-z0-9.-]+\.[A-Za-z][A-Za-z0-9-]{1,})(?::\d+)?/gi;
const IGNORED_HOSTS = [
  /(^|\.)example\.(com|org|net)$/, /(^|\.)w3\.org$/, /(^|\.)json-schema\.org$/,
  /(^|\.)schema\.org$/, /(^|\.)mozilla\.org$/, /(^|\.)npmjs\.(com|org)$/, /(^|\.)nodejs\.org$/,
  /(^|\.)python\.org$/, /(^|\.)pypi\.org$/, /(^|\.)opensource\.org$/, /(^|\.)creativecommons\.org$/,
  /(^|\.)localhost$/, /(^|\.)github\.com$/, /(^|\.)githubusercontent\.com$/,
  /(^|\.)apache\.org$/, /(^|\.)gnu\.org$/, /(^|\.)shields\.io$/, /(^|\.)stackoverflow\.com$/,
];

const cleanList = (ignore) => ignore.map((x) => String(x).replace(/^\.\//, '').replace(/\/+$/, '')).filter(Boolean);

function walk(root, ignore) {
  const skip = cleanList(ignore);
  const relOf = (full) => path.relative(root, full).split(path.sep).join('/');
  const files = [];
  const skippedDirs = new Set();
  const nested = [];
  let truncated = false;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const full = path.join(dir, e.name);
      const r = relOf(full);
      if (skip.some((x) => r === x || r.startsWith(`${x}/`))) continue;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) { if (!QUIET_SKIPS.has(e.name)) skippedDirs.add(r); continue; }
        // Another project checked out inside this one is not part of this tool.
        if (fs.existsSync(path.join(full, '.git'))) { nested.push(r); continue; }
        stack.push(full);
      } else if (e.isFile()) {
        if (files.length >= MAX_FILES) { truncated = true; continue; }
        files.push(full);
      }
    }
  }
  return { files: files.sort(), truncated, skippedDirs: [...skippedDirs].sort(), nested: nested.sort() };
}

function readText(file, skipped) {
  try {
    const st = fs.statSync(file);
    if (st.size > MAX_BYTES) { skipped.large++; return null; }
    const buf = fs.readFileSync(file);
    if (buf.includes(0)) { skipped.binary++; return null; }
    return buf.toString('utf8').replace(/^\uFEFF/, '');
  } catch { return null; }
}

function lineOf(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

function lineAt(text, index) {
  const start = text.lastIndexOf('\n', index - 1) + 1;
  let end = text.indexOf('\n', index);
  if (end === -1) end = text.length;
  return { start, text: text.slice(start, end) };
}

const isCommentLine = (line) => /^\s*(?:\/\/|#|\*|\/\*|<!--|--\s)/.test(line);

// Note for anyone scanning a folder they did not create: git reads that
// folder's own .git/config. A clone never carries one, a copied folder can.
function git(root, args) {
  try {
    return execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', root, ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000,
    }).replace(/\s+$/, '');
  } catch { return null; }
}

function isEnvFile(name) {
  return name === '.env' || (/^\.env\./.test(name) && !/\.(example|sample|template|dist)$/.test(name));
}
function isEnvExample(name) {
  return /^\.env\.(example|sample|template|dist)$/.test(name) || name === 'env.example';
}

function detectStack(names) {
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
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

export const KIT_FILES = new Set(['handoff.json', 'HANDOFF.md', 'RECIPE.md']);

export function scan(rootInput = '.', { ignore = [] } = {}) {
  const root = path.resolve(rootInput);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Not a folder: ${rootInput}`);
  }
  if (!Array.isArray(ignore)) ignore = [];
  const { files, truncated, skippedDirs, nested } = walk(root, ignore);
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  const rootNames = new Set(fs.readdirSync(root));
  const skipped = { large: 0, binary: 0 };
  const quiet = { large: 0, binary: 0 };

  const stacks = detectStack(rootNames);
  const supported = stacks.some((s) => SUPPORTED_STACKS.has(s));

  const env = new Map();       // name -> [{file,line}]
  const unfollowed = [];       // {file,line}: env read in a way the patterns cannot follow
  const secrets = [];          // {kind,file,line,hint}
  const personalPaths = [];    // {file,line}
  const hosts = new Map();     // host -> [{file,line}]
  const envFiles = [];
  const envExampleKeys = new Set();
  let envExampleFile = null;
  let codeFiles = 0;
  const seenSecret = new Set();

  const addEnv = (name, file, line) => {
    if (!env.has(name)) env.set(name, []);
    const list = env.get(name);
    if (list.length < 3) list.push({ file, line });
  };
  const addSecret = (kind, file, line, length) => {
    const key = `${file}:${line}`;
    if (seenSecret.has(key)) return;
    seenSecret.add(key);
    secrets.push({ kind, file, line, hint: `${length} characters, value hidden` });
  };

  for (const file of files) {
    const base = path.basename(file);
    const ext = path.extname(file).toLowerCase();
    const r = rel(file);
    const envFile = isEnvFile(base);
    const envExample = isEnvExample(base);
    if (envFile) envFiles.push(r);
    if (LOCK_RE.test(r)) continue;
    const isCode = CODE_EXT.has(ext);
    const isConfig = CONFIG_EXT.has(ext) || envFile || envExample;
    const isKit = KIT_FILES.has(r);
    const text = readText(file, skipped);
    if (text == null) continue;
    if (isCode) codeFiles++;

    if (envExample) {
      envExampleFile = envExampleFile || r;
      for (const m of text.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)) envExampleKeys.add(m[1]);
    }

    if (isCode) {
      let consumed = 0;
      for (const re of ENV_PATTERNS) {
        re.lastIndex = 0;
        for (const m of text.matchAll(re)) {
          consumed++;
          if (isCommentLine(lineAt(text, m.index).text)) continue;
          addEnv(m[1], r, lineOf(text, m.index));
        }
      }
      for (const m of text.matchAll(ENV_DESTRUCTURE)) {
        consumed++;
        if (isCommentLine(lineAt(text, m.index).text)) continue;
        const line = lineOf(text, m.index);
        for (const part of m[1].split(',')) {
          const name = part.split(/[:=]/)[0].trim();
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) addEnv(name, r, line);
        }
      }
      const mentions = [...text.matchAll(ENV_MENTION)];
      if (mentions.length > consumed) {
        // Read through an alias, a variable index, a settings class and so on.
        const live = mentions.filter((m) => !isCommentLine(lineAt(text, m.index).text));
        for (const m of live.slice(0, 3)) unfollowed.push({ file: r, line: lineOf(text, m.index) });
      }
    }

    // Outside hosts and personal paths: code and config, never the kit files.
    if ((isCode || isConfig) && !isKit && !envExample) {
      for (const m of text.matchAll(URL_RE)) {
        const ln = lineAt(text, m.index);
        if (isCode && isCommentLine(ln.text)) continue;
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
          const ln = lineAt(text, m.index);
          if (isCode && isCommentLine(ln.text)) continue;
          // /home/dashboard inside https://intranet/home/dashboard is a URL path
          const before = ln.text.slice(0, m.index - ln.start);
          if (/[a-z][a-z0-9+.-]*:\/\/[^\s'"`]*$/i.test(before)) continue;
          personalPaths.push({ file: r, line: lineOf(text, m.index) });
        }
      }
    }

    // Secrets. A real .env is expected to hold them: what matters there is
    // whether git tracks it, which is checked further down.
    if (!envFile) {
      for (const p of PREFIXED_SECRETS) {
        p.re.lastIndex = 0;
        for (const m of text.matchAll(p.re)) {
          const value = m[1] || m[0];
          if (m[1] && PLACEHOLDER.test(value)) continue;
          addSecret(p.name, r, lineOf(text, m.index), value.length);
        }
      }
      if ((isCode || isConfig) && !isKit) {
        const lines = text.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (line.length > MAX_LINE) continue;
          ASSIGNED_QUOTED.lastIndex = 0;
          for (const m of line.matchAll(ASSIGNED_QUOTED)) {
            if (NOT_A_SECRET_NAME.test(m[1]) || !looksRandom(m[2])) continue;
            addSecret('hardcoded credential', r, i + 1, m[2].length);
          }
          if (isConfig) {
            ASSIGNED_BARE.lastIndex = 0;
            for (const m of line.matchAll(ASSIGNED_BARE)) {
              if (NOT_A_SECRET_NAME.test(m[1]) || !looksRandom(m[2])) continue;
              addSecret(envExample ? 'real looking value in an env example' : 'hardcoded credential', r, i + 1, m[2].length);
            }
          }
        }
      }
    }
  }

  // git facts, limited to this folder
  const inGit = git(root, ['rev-parse', '--is-inside-work-tree']) === 'true';
  let commit = null; let dirty = null; let dirtyFiles = []; let trackedEnv = [];
  if (inGit) {
    commit = git(root, ['rev-parse', '--short=12', 'HEAD']);
    const status = git(root, ['status', '--porcelain', '--', '.']);
    if (status != null) {
      const prefix = git(root, ['rev-parse', '--show-prefix']) || '';
      dirtyFiles = status.split('\n').filter(Boolean)
        .map((l) => l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop())
        .map((f) => (prefix && f.startsWith(prefix) ? f.slice(prefix.length) : f))
        .filter((f) => !KIT_FILES.has(f));
      dirty = dirtyFiles.length > 0;
    }
    const tracked = git(root, ['ls-files']);
    if (tracked != null) {
      const sk = cleanList(ignore);
      trackedEnv = tracked.split('\n')
        .filter((f) => f && isEnvFile(path.basename(f)))
        .filter((f) => !sk.some((x) => f === x || f.startsWith(`${x}/`)));
    }
  }

  // package facts
  const pkg = rootNames.has('package.json') ? readJson(path.join(root, 'package.json')) : null;
  const lockfiles = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock', 'uv.lock', 'poetry.lock', 'Pipfile.lock', 'go.sum', 'Cargo.lock', 'Gemfile.lock', 'composer.lock']
    .filter((f) => rootNames.has(f));
  let pinnedRequirements = null;
  if (rootNames.has('requirements.txt')) {
    const lines = (readText(path.join(root, 'requirements.txt'), quiet) || '').split('\n')
      .map((l) => l.split('#')[0].split(';')[0].trim()).filter((l) => l && !l.startsWith('-'));
    pinnedRequirements = lines.length > 0 && lines.every((l) => /===?\s*[\w.*+!-]+$/.test(l) || /\s@\s+\S+$/.test(l));
  }
  const hasDeps = Boolean(
    (pkg && (Object.keys(pkg.dependencies || {}).length || Object.keys(pkg.devDependencies || {}).length))
    || rootNames.has('requirements.txt') || rootNames.has('pyproject.toml') || rootNames.has('Pipfile')
    || rootNames.has('go.mod') || rootNames.has('Gemfile') || rootNames.has('Cargo.toml') || rootNames.has('composer.json'),
  );

  const runtime = [];
  if (pkg?.engines?.node) runtime.push(`node ${pkg.engines.node} (package.json engines)`);
  for (const f of ['.nvmrc', '.node-version', '.python-version', '.tool-versions']) {
    if (rootNames.has(f)) runtime.push(`${(readText(path.join(root, f), quiet) || '').trim().split('\n')[0]} (${f})`);
  }
  if (rootNames.has('pyproject.toml')) {
    const m = /requires-python\s*=\s*["']([^"']+)["']/.exec(readText(path.join(root, 'pyproject.toml'), quiet) || '');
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

  const gitignore = rootNames.has('.gitignore') ? (readText(path.join(root, '.gitignore'), quiet) || '') : '';
  const envIgnored = /^\s*\/?\.env(\s|$|\*|\.)/m.test(gitignore) || /^\s*\*\.env\s*$/m.test(gitignore);

  const envList = [...env.entries()].map(([name, where]) => ({
    name, where, ambient: AMBIENT_ENV.has(name), source: 'code',
  }));
  for (const name of envExampleKeys) {
    if (!env.has(name)) envList.push({ name, where: [{ file: envExampleFile, line: 0 }], ambient: AMBIENT_ENV.has(name), source: 'env example' });
  }
  envList.sort((a, b) => a.name.localeCompare(b.name));

  const notes = [];
  if (!stacks.length) notes.push('No known package file found. Stack is unknown, so this scan is partial.');
  else if (!supported) notes.push(`Stack ${stacks.join(', ')} is outside the supported set (node, python). Env and host detection is partial.`);
  if (truncated) notes.push(`More than ${MAX_FILES} files. Only the first ${MAX_FILES} were read.`);
  notes.push('Static scan only: names built at runtime, SDK defaults, settings classes and credentials inherited from the machine are not seen.');
  if (unfollowed.length) notes.push(`The environment is read in a way the scan cannot follow (an alias, a variable index or a settings object) at ${unfollowed.slice(0, 4).map((u) => `${u.file}:${u.line}`).join(', ')}. Look there for names the list is missing.`);
  if (skippedDirs.length) notes.push(`Not scanned, because they usually hold generated or third party files: ${skippedDirs.join(', ')}.`);
  if (nested.length) notes.push(`Not scanned, because each is a separate git checkout: ${nested.join(', ')}.`);
  if (skipped.large || skipped.binary) notes.push(`Not scanned: ${skipped.large} file(s) over ${MAX_BYTES / 1024} KB and ${skipped.binary} binary file(s).`);
  if (!inGit) notes.push('Not a git repository, so tracked files and the commit are unknown.');
  if (envFiles.length && inGit && !trackedEnv.length && !envIgnored) notes.push(`${envFiles.join(', ')} is not tracked by git, but .gitignore does not list it either. It is one git add away from a leak.`);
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
    env: envList,
    unfollowedEnv: unfollowed,
    envExample: envExampleFile ? { file: envExampleFile, keys: [...envExampleKeys].sort() } : null,
    envFiles,
    trackedEnv,
    envIgnored,
    hosts: [...hosts.entries()].map(([host, where]) => ({ host, where })).sort((a, b) => a.host.localeCompare(b.host)),
    secrets,
    personalPaths,
    skipped: { dirs: skippedDirs, nested, large: skipped.large, binary: skipped.binary, truncated },
    git: { inGit, commit, dirty, dirtyFiles: dirtyFiles.slice(0, 20) },
    notes,
  };
}

export function scanSummary(s) {
  const out = [];
  const more = (list, n) => (list.length > n ? [`  and ${list.length - n} more`] : []);
  out.push(`Tool: ${s.name}`);
  out.push(`Stack: ${s.stacks.length ? s.stacks.join(', ') : 'unknown'} (${s.coverage} scan, ${s.counts.codeFiles} code files)`);
  out.push(`How it starts: ${s.entry.length ? s.entry.map((e) => e.command).join(' | ') : 'not found'}`);
  const needs = s.env.filter((e) => !e.ambient);
  out.push(`Env vars the tool needs: ${needs.length ? needs.map((e) => (e.source === 'code' ? e.name : `${e.name} (${e.source})`)).join(', ') : 'none found'}`);
  out.push(`Outside hosts in code: ${s.hosts.length ? s.hosts.map((h) => h.host).join(', ') : 'none found'}`);
  out.push(`Secret looking values in files: ${s.secrets.length}`);
  for (const x of s.secrets.slice(0, 10)) out.push(`  ${x.file}:${x.line}  ${x.kind} (${x.hint})`);
  out.push(...more(s.secrets, 10));
  out.push(`Personal paths in code: ${s.personalPaths.length}`);
  for (const x of s.personalPaths.slice(0, 5)) out.push(`  ${x.file}:${x.line}`);
  out.push(...more(s.personalPaths, 5));
  out.push(`Env files tracked by git: ${s.git.inGit ? (s.trackedEnv.length ? s.trackedEnv.join(', ') : 'none') : 'unknown'}`);
  out.push(`Lockfile: ${s.lockfiles.length ? s.lockfiles.join(', ') : (s.pinnedRequirements ? 'requirements.txt, all pinned' : 'none')}`);
  out.push(`Runtime declared: ${s.runtime.length ? s.runtime.join(', ') : 'no'}`);
  out.push(`Commit: ${s.git.commit || 'unknown'}${s.git.dirty ? ' (uncommitted changes)' : ''}`);
  for (const n of s.notes) out.push(`Note: ${n}`);
  return out.join('\n');
}
