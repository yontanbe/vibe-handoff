// handoff.json: the one place where the facts about a handoff live.
// HANDOFF.md is rendered from it, checks read it, receipts are appended to it.

import fs from 'node:fs';
import path from 'node:path';

export const MANIFEST = 'handoff.json';
export const RELIANCE = ['personal', 'team', 'official'];
export const STATUS = ['experimental', 'supported', 'deprecated'];
export const SENSITIVITY = ['none', 'internal', 'personal', 'regulated'];
export const LAUNCH = ['command', 'url', 'dev-only'];

export function isUnknown(v) {
  if (v == null) return true;
  if (typeof v !== 'string') return false;
  const t = v.trim();
  return t === '' || /^(unknown|todo|tbd|\?+|n\/?a\?)$/i.test(t);
}

export function known(list) {
  return Array.isArray(list) ? list.filter((x) => (typeof x === 'string' ? !isUnknown(x) : x != null)) : [];
}

export function manifestPath(root) {
  return path.join(path.resolve(root), MANIFEST);
}

export function loadManifest(root) {
  const p = manifestPath(root);
  if (!fs.existsSync(p)) return null;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    throw new Error(`${MANIFEST} is not valid JSON: ${e.message}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${MANIFEST} must hold one JSON object.`);
  return data;
}

export function saveManifest(root, m) {
  fs.writeFileSync(manifestPath(root), `${JSON.stringify(m, null, 2)}\n`);
}

function setupFor(s) {
  const steps = [];
  if (s.stacks.includes('node') && s.hasDeps) {
    if (s.lockfiles.includes('pnpm-lock.yaml')) steps.push('pnpm install --frozen-lockfile');
    else if (s.lockfiles.includes('yarn.lock')) steps.push('yarn install --frozen-lockfile');
    else if (s.lockfiles.includes('bun.lockb') || s.lockfiles.includes('bun.lock')) steps.push('bun install');
    else if (s.lockfiles.includes('package-lock.json')) steps.push('npm ci');
    else steps.push('npm install');
  }
  if (s.stacks.includes('python')) {
    if (s.lockfiles.includes('uv.lock')) steps.push('uv sync');
    else if (s.lockfiles.includes('poetry.lock')) steps.push('poetry install');
    else if (fs.existsSync(path.join(s.root, 'requirements.txt'))) steps.push('pip install -r requirements.txt');
  }
  if (s.envExample) steps.push(`cp ${s.envExample.file} .env  # then fill in your own values`);
  return steps;
}

// A first draft built only from what the scan could see. Anything the scan
// could not see is written as "unknown" so that it shows up as a gap. Owners
// and contacts are never guessed.
export function draftManifest(s) {
  const needs = s.env.filter((e) => !e.ambient);
  return {
    schema: 1,
    name: s.name,
    purpose: s.description || 'unknown',
    for: 'unknown',
    not_for: '',
    reliance: 'personal',
    status: 'experimental',
    owner: { name: 'unknown', contact: 'unknown', support: '', backup: '', if_owner_leaves: '' },
    review_by: '',
    launch: {
      kind: 'command',
      setup: setupFor(s),
      run: s.entry[0]?.command || 'unknown',
      url: '',
    },
    try: { command: 'unknown', expect: 'unknown', fixture: '' },
    access: needs.map((e) => ({ name: e.name, what: 'unknown', get: 'unknown', scope: '', approver: '' })),
    data: {
      sensitivity: 'unknown',
      reads: ['unknown'],
      writes: ['unknown'],
      services: s.hosts.map((h) => ({ host: h.host, what: 'unknown' })),
      human_review: '',
    },
    limits: ['unknown'],
    exit: { revoke: '', undo: '', delete: '' },
    scan_ignore: [],
    ignore_findings: [],
    receipts: [],
  };
}

export function validateManifest(m) {
  const errors = [];
  const str = (v) => typeof v === 'string';
  const obj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!obj(m)) return ['The manifest must be a JSON object.'];
  if (m.schema !== 1) errors.push('schema must be 1.');
  for (const k of ['name', 'purpose', 'for']) if (m[k] != null && !str(m[k])) errors.push(`${k} must be text.`);
  if (m.reliance != null && !isUnknown(m.reliance) && !RELIANCE.includes(m.reliance)) errors.push(`reliance must be one of: ${RELIANCE.join(', ')}.`);
  if (m.status != null && !isUnknown(m.status) && !STATUS.includes(m.status)) errors.push(`status must be one of: ${STATUS.join(', ')}.`);
  if (m.owner != null && !obj(m.owner)) errors.push('owner must be an object.');
  if (m.launch != null && !obj(m.launch)) errors.push('launch must be an object.');
  if (obj(m.launch) && m.launch.kind != null && !LAUNCH.includes(m.launch.kind)) errors.push(`launch.kind must be one of: ${LAUNCH.join(', ')}.`);
  if (obj(m.launch) && m.launch.setup != null && !Array.isArray(m.launch.setup)) errors.push('launch.setup must be a list of commands.');
  if (m.try != null && !obj(m.try)) errors.push('try must be an object.');
  if (m.access != null && !Array.isArray(m.access)) errors.push('access must be a list.');
  if (Array.isArray(m.access)) m.access.forEach((a, i) => { if (!obj(a) || !str(a.name)) errors.push(`access[${i}] needs a name.`); });
  if (m.data != null && !obj(m.data)) errors.push('data must be an object.');
  if (obj(m.data)) {
    if (m.data.sensitivity != null && !isUnknown(m.data.sensitivity) && !SENSITIVITY.includes(m.data.sensitivity)) errors.push(`data.sensitivity must be one of: ${SENSITIVITY.join(', ')}.`);
    for (const k of ['reads', 'writes', 'services']) if (m.data[k] != null && !Array.isArray(m.data[k])) errors.push(`data.${k} must be a list.`);
  }
  if (m.limits != null && !Array.isArray(m.limits)) errors.push('limits must be a list.');
  if (m.receipts != null && !Array.isArray(m.receipts)) errors.push('receipts must be a list.');
  if (m.ignore_findings != null && !Array.isArray(m.ignore_findings)) errors.push('ignore_findings must be a list of file paths.');
  if (m.scan_ignore != null && !Array.isArray(m.scan_ignore)) errors.push('scan_ignore must be a list of folders or files.');
  if (m.review_by && !isUnknown(m.review_by) && !/^\d{4}-\d{2}-\d{2}$/.test(m.review_by)) errors.push('review_by must be a date written as YYYY-MM-DD.');
  return errors;
}

// set owner.name "Dana Levi"   |   set data.writes '[]'   |   set access.0.get "Ask in the IT channel"
export function setPath(m, dotted, raw) {
  const keys = dotted.split('.').filter(Boolean);
  if (!keys.length) throw new Error('Give a field, for example owner.name');
  if (keys.some((k) => ['__proto__', 'constructor', 'prototype'].includes(k))) throw new Error('That field name is not allowed.');
  let value = raw;
  const t = String(raw).trim();
  if (/^[[{]/.test(t) || t === 'true' || t === 'false') {
    try { value = JSON.parse(t); } catch { value = raw; }
  }
  let cur = m;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    const nextIsIndex = /^\d+$/.test(keys[i + 1]);
    if (cur[k] == null || typeof cur[k] !== 'object') cur[k] = nextIsIndex ? [] : {};
    cur = cur[k];
  }
  cur[keys[keys.length - 1]] = value;
  return m;
}
