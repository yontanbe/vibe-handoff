// A receipt records that someone tried the tool: who, when, on which commit,
// and how it went. Running the tool's try command happens only with --run.
// It is a record kept in good faith, in a file anyone can edit. What makes it
// worth something is that it sits in git under the name of whoever commits it.

import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { isUnknown } from './manifest.mjs';
import { sameName } from './render.mjs';
import { localDate } from './util.mjs';

export function tryHash(m) {
  const tr = m.try || {};
  return crypto.createHash('sha256').update(`${String(tr.command || '').trim()}\n${String(tr.expect || '').trim()}`).digest('hex').slice(0, 12);
}

export function buildReceipt(m, scan, opts, { today = new Date(), runner = runTry } = {}) {
  const by = String(opts.by || '').replace(/\s+/g, ' ').trim();
  if (!by) throw new Error('Say who tried it: --by "Your Name"');
  if (opts.run && opts.result) throw new Error('Pass either --run or --result, not both.');
  if (!opts.run && !['pass', 'fail'].includes(opts.result)) {
    throw new Error('Either pass --run to run the safe first run now, or report the outcome with --result pass or --result fail.');
  }
  if (typeof opts.neededOwner !== 'boolean') {
    throw new Error('Say whether you had to ask the owner for help: --needed-owner yes or --needed-owner no');
  }
  const self = sameName(by, m.owner?.name);

  let ran = false; let result; let output = ''; let reason = '';
  if (opts.run) {
    const tr = m.try || {};
    if (isUnknown(tr.command)) throw new Error('handoff.json has no try.command to run.');
    const r = runner(tr.command, scan.root);
    ran = true;
    output = r.output || '';
    const expectOk = isUnknown(tr.expect) ? false : output.includes(String(tr.expect).trim());
    if (r.problem) reason = r.problem;
    else if (r.code !== 0) reason = `exit code ${r.code}`;
    else if (isUnknown(tr.expect)) reason = 'handoff.json has no try.expect to compare with';
    else if (!expectOk) reason = 'the expected text was not in the output';
    result = reason ? 'fail' : 'pass';
  } else {
    result = opts.result;
  }

  const receipt = {
    by,
    date: localDate(today),
    commit: scan.git.commit || '',
    dirty: Boolean(scan.git.dirty),
    os: `${os.platform()} ${os.release()}`,
    runtime: opts.runtime || (scan.stacks.includes('node') ? `node ${process.version}` : ''),
    ran,
    result,
    needed_owner: opts.neededOwner,
    try_hash: tryHash(m),
    notes: String(opts.notes || '').replace(/\s+/g, ' ').trim(),
  };
  if (typeof opts.ownAccess === 'boolean') receipt.own_access = opts.ownAccess;
  if (self) receipt.self = true;
  if (reason) receipt.reason = reason;
  return { receipt, selfRun: self, output };
}

export function runTry(command, cwd) {
  const r = spawnSync(command, {
    cwd, shell: true, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024,
  });
  const output = `${r.stdout || ''}${r.stderr || ''}`;
  let problem = '';
  if (r.error?.code === 'ETIMEDOUT') problem = 'timed out after 180 seconds';
  else if (r.error?.code === 'ENOBUFS') problem = 'printed more than 8 MB of output';
  else if (r.error) problem = `could not start: ${r.error.code || r.error.message}`;
  else if (r.signal) problem = `stopped by signal ${r.signal}`;
  return { code: r.status == null ? 1 : r.status, output, problem };
}
