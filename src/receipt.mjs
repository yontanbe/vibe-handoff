// A receipt is the one piece of evidence the owner cannot write alone: a
// second person got the tool running from the guide. Running the tool's try
// command happens only when the person passes --run.

import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { isUnknown } from './manifest.mjs';

export function buildReceipt(m, scan, opts, { today = new Date(), runner = runTry } = {}) {
  const by = String(opts.by || '').trim();
  if (!by) throw new Error('Say who tried it: --by "Your Name"');
  const ownerName = String(m.owner?.name || '').trim();
  const selfRun = ownerName && ownerName.toLowerCase() === by.toLowerCase();

  let ran = false; let result; let output = '';
  if (opts.run) {
    const tr = m.try || {};
    if (isUnknown(tr.command)) throw new Error('handoff.json has no try.command to run.');
    const r = runner(tr.command, scan.root);
    ran = true;
    output = r.output;
    const expectOk = isUnknown(tr.expect) ? true : r.output.includes(String(tr.expect).trim());
    result = r.code === 0 && expectOk ? 'pass' : 'fail';
  } else {
    if (!['pass', 'fail'].includes(opts.result)) {
      throw new Error('Either pass --run to run the try command now, or report the outcome with --result pass or --result fail.');
    }
    result = opts.result;
  }

  const receipt = {
    by,
    date: today.toISOString().slice(0, 10),
    commit: scan.git.commit || '',
    dirty: Boolean(scan.git.dirty),
    os: `${os.platform()} ${os.release()}`,
    runtime: opts.runtime || (scan.stacks.includes('node') ? `node ${process.version}` : ''),
    ran,
    result,
    needed_owner: opts.neededOwner == null ? null : Boolean(opts.neededOwner),
    notes: String(opts.notes || '').trim(),
  };
  return { receipt, selfRun, output };
}

export function runTry(command, cwd) {
  const r = spawnSync(command, {
    cwd, shell: true, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024,
  });
  const output = `${r.stdout || ''}${r.stderr || ''}`;
  return { code: r.status == null ? 1 : r.status, output };
}
