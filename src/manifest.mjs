// handoff.json: the one place where the facts about a handoff live.
// HANDOFF.md is rendered from it, checks read it, receipts are appended to it.

import fs from 'node:fs';
import path from 'node:path';
import { safeWrite } from './util.mjs';

export const MANIFEST = 'handoff.json';
export const RELIANCE = ['personal', 'team', 'official'];
export const STATUS = ['experimental', 'supported', 'deprecated'];
export const SENSITIVITY = ['none', 'internal', 'personal', 'regulated'];
export const LAUNCH = ['command', 'url', 'dev-only'];

// A field counts as not answered when it is empty or holds a stand-in.
export function isUnknown(v) {
  if (v == null) return true;
  if (typeof v !== 'string') return false;
  const t = v.trim();
  return t === '' || /^(unknown|todo|tbd|\?+|n\/?a\??|-+|\.+|x+|\*+)$/i.test(t);
}

export function known(list) {
  return Array.isArray(list) ? list.filter((x) => (typeof x === 'string' ? !isUnknown(x) : x != null)) : [];
}

export function manifestPath(root) {
  return path.join(path.resolve(root), MANIFEST);
}

const FIELDS = {
  schema: 'number', name: 'text', purpose: 'text', for: 'text', not_for: 'text',
  reliance: 'text', status: 'text', review_by: 'text',
  owner: { name: 'text', contact: 'text', support: 'text', backup: 'text', if_owner_leaves: 'text' },
  launch: { kind: 'text', setup: 'texts', run: 'text', url: 'text' },
  try: { command: 'text', expect: 'text', fixture: 'text' },
  access: [{ name: 'text', what: 'text', get: 'text', scope: 'text', approver: 'text' }],
  data: { sensitivity: 'text', reads: 'texts', writes: 'texts', services: [{ host: 'text', what: 'text' }], human_review: 'text' },
  limits: 'texts',
  exit: { revoke: 'text', undo: 'text', delete: 'text' },
  scan_ignore: 'texts', ignore_findings: 'texts',
  receipts: [{
    by: 'text', date: 'text', commit: 'text', dirty: 'bool', os: 'text', runtime: 'text', ran: 'bool', result: 'text',
    needed_owner: 'bool', own_access: 'bool', self: 'bool', try_hash: 'text', reason: 'text', notes: 'text',
  }],
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function checkShape(value, shape, at, errors) {
  if (value == null) return;
  if (shape === 'text') { if (typeof value !== 'string') errors.push(`${at} must be text.`); return; }
  if (shape === 'number') { if (typeof value !== 'number') errors.push(`${at} must be a number.`); return; }
  if (shape === 'bool') { if (typeof value !== 'boolean') errors.push(`${at} must be true or false.`); return; }
  if (shape === 'texts') {
    if (!Array.isArray(value)) { errors.push(`${at} must be a list, for example ["one", "two"] or [].`); return; }
    value.forEach((x, i) => { if (typeof x !== 'string') errors.push(`${at}[${i}] must be text.`); });
    return;
  }
  if (Array.isArray(shape)) {
    if (!Array.isArray(value)) { errors.push(`${at} must be a list.`); return; }
    value.forEach((x, i) => {
      if (!isObj(x)) { errors.push(`${at}[${i}] must be an object with: ${Object.keys(shape[0]).join(', ')}.`); return; }
      checkShape(x, shape[0], `${at}[${i}]`, errors);
    });
    return;
  }
  if (!isObj(value)) { errors.push(`${at} must be an object with: ${Object.keys(shape).join(', ')}.`); return; }
  for (const [k, v] of Object.entries(value)) {
    const where = at ? `${at}.${k}` : k;
    if (!(k in shape)) { errors.push(`${where} is not a field of handoff.json. Known here: ${Object.keys(shape).join(', ')}.`); continue; }
    checkShape(v, shape[k], where, errors);
  }
}

export function validateManifest(m) {
  if (!isObj(m)) return ['The manifest must be one JSON object.'];
  const errors = [];
  checkShape(m, FIELDS, '', errors);
  if (m.schema !== 1) errors.push('schema must be the number 1.');
  const str = (v) => typeof v === 'string';
  if (str(m.reliance) && !isUnknown(m.reliance) && !RELIANCE.includes(m.reliance)) errors.push(`reliance must be one of: ${RELIANCE.join(', ')}.`);
  if (str(m.status) && !isUnknown(m.status) && !STATUS.includes(m.status)) errors.push(`status must be one of: ${STATUS.join(', ')}.`);
  if (isObj(m.launch) && str(m.launch.kind) && !LAUNCH.includes(m.launch.kind)) errors.push(`launch.kind must be one of: ${LAUNCH.join(', ')}.`);
  if (isObj(m.data) && str(m.data.sensitivity) && !isUnknown(m.data.sensitivity) && !SENSITIVITY.includes(m.data.sensitivity)) errors.push(`data.sensitivity must be one of: ${SENSITIVITY.join(', ')}.`);
  if (Array.isArray(m.access)) m.access.forEach((a, i) => { if (isObj(a) && !str(a.name)) errors.push(`access[${i}] needs a name.`); });
  if (str(m.review_by) && !isUnknown(m.review_by) && !/^\d{4}-\d{2}-\d{2}$/.test(m.review_by)) errors.push('review_by must be a date written as YYYY-MM-DD.');
  return errors;
}

export function loadManifest(root, { strict = true } = {}) {
  const p = manifestPath(root);
  if (!fs.existsSync(p)) return null;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new Error(`${MANIFEST} is not valid JSON: ${e.message}`);
  }
  if (!isObj(data)) throw new Error(`${MANIFEST} must hold one JSON object.`);
  if (strict) {
    const errors = validateManifest(data);
    if (errors.length) {
      throw new Error(`${MANIFEST} has ${errors.length} problem(s). Fix these and run again:\n  ${errors.slice(0, 12).join('\n  ')}`);
    }
  }
  return data;
}

export function saveManifest(root, m) {
  safeWrite(manifestPath(root), `${JSON.stringify(m, null, 2)}\n`);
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
    reliance: 'unknown',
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

// set owner.name "Dana Levi"   |   set data.writes '[]'   |   set access.0.get "Ask in the IT channel"
// Works on a copy and validates, so a bad value never reaches the file.
export function setPath(m, dotted, raw) {
  const keys = String(dotted).split('.').filter(Boolean);
  if (!keys.length) throw new Error('Give a field, for example owner.name');
  if (keys.some((k) => ['__proto__', 'constructor', 'prototype'].includes(k))) throw new Error('That field name is not allowed.');
  if (keys[0] === 'schema' || keys[0] === 'receipts') throw new Error(`${keys[0]} is not set by hand. Receipts come from: vibe-handoff receipt`);
  let value = raw;
  const t = String(raw).trim();
  if (/^[[{]/.test(t)) {
    try { value = JSON.parse(t); } catch { throw new Error(`The value for ${dotted} starts like a JSON list or object but does not parse. Check the quotes.`); }
  }
  const next = JSON.parse(JSON.stringify(m));
  let cur = next;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(k) || Number(k) >= cur.length) throw new Error(`${keys.slice(0, i + 1).join('.')} does not exist. The list has ${cur.length} item(s), counted from 0. To add an item, set the whole list as JSON.`);
    } else if (!isObj(cur[k]) && !Array.isArray(cur[k])) {
      if (cur[k] != null && cur[k] !== '') throw new Error(`${keys.slice(0, i + 1).join('.')} holds a plain value, so it has no field ${keys[i + 1]}.`);
      cur[k] = {};
    }
    cur = cur[k];
  }
  const last = keys[keys.length - 1];
  if (Array.isArray(cur) && (!/^\d+$/.test(last) || Number(last) >= cur.length)) {
    throw new Error(`${dotted} does not exist. The list has ${cur.length} item(s), counted from 0. To add an item, set the whole list as JSON.`);
  }
  cur[last] = value;
  const errors = validateManifest(next);
  if (errors.length) throw new Error(`Not saved. ${errors.slice(0, 5).join(' ')}`);
  return next;
}
