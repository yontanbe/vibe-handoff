import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export function tmp(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-test-'));
  write(dir, files);
  return dir;
}

export function write(dir, files) {
  for (const [name, content] of Object.entries(files)) {
    const p = path.join(dir, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
}

export function gitInit(dir) {
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore' });
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 'test@example.com');
  g('config', 'user.name', 'Test');
  g('config', 'commit.gpgsign', 'false');
  return g;
}

export function commitAll(dir, msg = 'c') {
  execFileSync('git', ['-C', dir, 'add', '-A'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'commit', '-q', '-m', msg], { stdio: 'ignore' });
}

// Built at runtime so that no secret shaped literal sits in this repository.
export const fakeKey = (prefix, n = 40) => prefix + 'a1B2c3D4e5F6g7H8j9K0'.repeat(4).slice(0, n);

export function filled(overrides = {}) {
  return {
    schema: 1,
    name: 'demo',
    purpose: 'Prints a demo line.',
    for: 'Anyone who wants to see the demo.',
    not_for: 'Nobody else.',
    reliance: 'personal',
    status: 'experimental',
    owner: { name: 'Dana Levi', contact: 'dana@example.com', support: 'tools channel', backup: 'Noa', if_owner_leaves: 'Archive it.' },
    review_by: '2999-01-01',
    launch: { kind: 'command', setup: [], run: 'node index.js', url: '' },
    try: { command: 'node index.js --sample', expect: 'demo ok', fixture: '' },
    access: [],
    data: { sensitivity: 'none', reads: ['a sample file'], writes: [], services: [], human_review: '' },
    limits: ['Only handles the sample.'],
    exit: { revoke: '', undo: '', delete: '' },
    scan_ignore: [],
    ignore_findings: [],
    receipts: [],
    ...overrides,
  };
}
