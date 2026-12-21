// Gates, not a score. A missing blocker cannot be bought back with points
// from somewhere else. Each gate ends in one of four states:
//   verified  checked against the files, or backed by a teammate's receipt
//   declared  the owner says so and nothing here can confirm it
//   missing   not there
//   na        does not apply to this tool

import { execFileSync } from 'node:child_process';
import { isUnknown, known, validateManifest, RELIANCE, SENSITIVITY } from './manifest.mjs';
import { guideInSync, currentReceipt, GUIDE } from './render.mjs';

const KIT_FILES = new Set(['handoff.json', GUIDE, 'RECIPE.md']);

export function levels(m) {
  const reliance = RELIANCE.includes(m.reliance) ? RELIANCE.indexOf(m.reliance) + 1 : 1;
  const data = m.data || {};
  const writes = known(data.writes);
  let risk = 1;
  if (data.sensitivity === 'internal' || writes.length) risk = 2;
  if (data.sensitivity === 'personal' || data.sensitivity === 'regulated') risk = 3;
  return {
    reliance, risk, level: Math.max(reliance, risk),
    relianceName: RELIANCE[reliance - 1],
    riskName: ['low', 'medium', 'high'][risk - 1],
  };
}

function hostDeclared(host, services) {
  return services.some((s) => {
    const d = String(s.host || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    return d && (host === d || host.endsWith(`.${d}`) || d.endsWith(`.${host}`));
  });
}

// Did anything other than the handoff files change since the receipt?
function receiptFreshness(root, receipt, scan) {
  if (!receipt) return 'none';
  if (!scan.git.inGit || !receipt.commit || !scan.git.commit) return 'unknown';
  if (receipt.commit === scan.git.commit) return 'fresh';
  try {
    const out = execFileSync('git', ['-c', 'core.fsmonitor=false', '-C', root, 'diff', '--name-only', '--relative', receipt.commit, 'HEAD', '--', '.'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000,
    });
    const changed = out.split('\n').filter((f) => f && !KIT_FILES.has(f));
    return changed.length ? 'stale' : 'fresh';
  } catch { return 'unknown'; }
}

export function check(root, m, scan, { today = new Date() } = {}) {
  const lv = levels(m);
  const gates = [];
  const add = (id, group, title, min, state, detail = '', fix = '') => {
    gates.push({ id, group, title, min, state, detail, fix, blocking: state === 'missing' && min <= lv.level });
  };
  const owner = m.owner || {};
  const launch = m.launch || {};
  const tr = m.try || {};
  const data = m.data || {};
  const exit = m.exit || {};
  const access = Array.isArray(m.access) ? m.access : [];
  const services = Array.isArray(data.services) ? data.services : [];
  const partial = scan.coverage !== 'supported';
  const receipt = currentReceipt(m);
  const freshness = receiptFreshness(root, receipt, scan);
  const ignore = new Set(Array.isArray(m.ignore_findings) ? m.ignore_findings : []);

  const schemaErrors = validateManifest(m);
  add('manifest.valid', 'Explain', 'handoff.json is well formed', 1,
    schemaErrors.length ? 'missing' : 'verified', schemaErrors.join(' '), 'Fix the fields named here in handoff.json.');

  // Explain
  add('explain.purpose', 'Explain', 'Says what it does and who it is for', 1,
    !isUnknown(m.purpose) && !isUnknown(m.for) ? 'declared' : 'missing',
    '', 'Fill in purpose and for: one line each, naming a real task.');
  const tryOk = !isUnknown(tr.command) && !isUnknown(tr.expect);
  add('explain.try', 'Explain', 'A safe first run with an expected result', 1,
    tryOk ? (receipt && receipt.ran && freshness === 'fresh' ? 'verified' : 'declared') : 'missing',
    tryOk ? '' : 'A newcomer needs one command they can run and what they should see.',
    'Fill in try.command and try.expect. Point it at sample data, not at live systems.');
  add('explain.limits', 'Explain', 'Names at least one thing it gets wrong', 2,
    known(m.limits).length ? 'declared' : 'missing', '', 'Add one honest limit to limits.');
  add('explain.not_for', 'Explain', 'Says who should not use it', 3,
    !isUnknown(m.not_for) ? 'declared' : 'missing', '', 'Fill in not_for.');

  // Access
  const needed = scan.env.filter((e) => !e.ambient).map((e) => e.name);
  const declaredNames = new Set(access.map((a) => a.name));
  const undeclared = needed.filter((n) => !declaredNames.has(n));
  add('access.declared', 'Access', 'Every key the code reads is listed', 1,
    undeclared.length ? 'missing' : (partial || scan.dynamicEnv ? 'declared' : 'verified'),
    undeclared.length ? `Needed by the code but not listed: ${undeclared.join(', ')}.`
      : (partial ? 'This stack is scanned only in part, so the list could not be confirmed.'
        : (scan.dynamicEnv ? `${needed.length} found and listed. Some are read through a variable, so there may be more.` : `${needed.length} found in code, all listed.`)),
    'Add each one to access with a name and how to get it.');
  const noGet = access.filter((a) => isUnknown(a.get)).map((a) => a.name);
  add('access.how', 'Access', 'Says how to get each key without the owner', 1,
    !access.length ? 'na' : (noGet.length ? 'missing' : 'declared'),
    noGet.length ? `No request path for: ${noGet.join(', ')}.` : '',
    'For each entry fill in get: a link, a queue or a person, and the role to ask for.');
  const noScope = access.filter((a) => isUnknown(a.scope) || isUnknown(a.approver)).map((a) => a.name);
  add('access.scope', 'Access', 'Minimum scope and approver for each key', 3,
    !access.length ? 'na' : (noScope.length ? 'missing' : 'declared'),
    noScope.length ? `Missing scope or approver for: ${noScope.join(', ')}.` : '', 'Fill in scope and approver.');
  const findings = scan.secrets.filter((s) => !ignore.has(s.file));
  const waived = scan.secrets.length - findings.length;
  add('access.secrets', 'Access', 'No secret looking values in the files', 1,
    findings.length ? 'missing' : (waived ? 'declared' : 'verified'),
    findings.length
      ? findings.slice(0, 8).map((s) => `${s.file}:${s.line} ${s.kind}`).join('; ') + (findings.length > 8 ? `; and ${findings.length - 8} more` : '')
      : (waived ? `${waived} finding(s) in files the owner marked as reviewed.` : ''),
    'Move the value to an env var. If it was ever pushed or shared, replace the key. For a false alarm, add the file path to ignore_findings.');
  add('access.envfile', 'Access', 'No .env file tracked by git', 1,
    !scan.git.inGit ? 'declared' : (scan.trackedEnv.length ? 'missing' : 'verified'),
    !scan.git.inGit ? 'Not a git repository, so this could not be checked.'
      : (scan.trackedEnv.length ? `Tracked: ${scan.trackedEnv.join(', ')}.` : ''),
    'Run git rm --cached on the file, add it to .gitignore, and replace every key that was in it. Ignoring a file does not remove it from history.');
  const exampleKeys = new Set(scan.envExample?.keys || []);
  const notInExample = access.map((a) => a.name).filter((n) => !exampleKeys.has(n));
  add('access.example', 'Access', 'An .env.example that covers every key', 3,
    !access.length ? 'na' : (scan.envExample && !notInExample.length ? 'verified' : 'missing'),
    scan.envExample ? (notInExample.length ? `Not in ${scan.envExample.file}: ${notInExample.join(', ')}.` : '') : 'No .env.example file.',
    'Add .env.example with every name and no values.');

  // Own
  add('own.owner', 'Own', 'A named owner and a way to reach them', 1,
    !isUnknown(owner.name) && !isUnknown(owner.contact) ? 'declared' : 'missing', '',
    'Fill in owner.name and owner.contact. A person, not a team.');
  add('own.support', 'Own', 'A place to ask for help', 2,
    !isUnknown(owner.support) ? 'declared' : 'missing', '', 'Fill in owner.support: a channel or a queue.');
  let reviewState = 'missing'; let reviewDetail = '';
  if (!isUnknown(m.review_by) && /^\d{4}-\d{2}-\d{2}$/.test(m.review_by)) {
    reviewState = 'declared';
    if (new Date(`${m.review_by}T23:59:59Z`) < today) reviewDetail = `The review date ${m.review_by} has passed. Treat what is written here as possibly out of date.`;
  }
  add('own.review', 'Own', 'A date to look at it again', 2, reviewState, reviewDetail,
    'Fill in review_by with a date a few months out.');
  add('own.succession', 'Own', 'A backup and a plan if the owner leaves', 3,
    !isUnknown(owner.backup) && !isUnknown(owner.if_owner_leaves) ? 'declared' : 'missing', '',
    'Fill in owner.backup and owner.if_owner_leaves. Retiring the tool is a valid plan.');

  // Data
  add('data.sensitivity', 'Data', 'Says how sensitive the data is', 1,
    SENSITIVITY.includes(data.sensitivity) ? 'declared' : 'missing', '',
    `Set data.sensitivity to one of: ${SENSITIVITY.join(', ')}.`);
  const effectsOk = Array.isArray(data.reads) && Array.isArray(data.writes)
    && !data.reads.some(isUnknown) && !data.writes.some(isUnknown);
  add('data.effects', 'Data', 'Says what it reads and what it changes or sends', 1,
    effectsOk ? 'declared' : 'missing', '',
    'Fill in data.reads and data.writes. Use an empty list for writes if it only reads.');
  const undeclaredHosts = scan.hosts.map((h) => h.host).filter((h) => !hostDeclared(h, services));
  const noWhat = services.filter((s) => isUnknown(s.what)).map((s) => s.host);
  add('data.services', 'Data', 'Every outside service in the code is listed with what goes there', 2,
    undeclaredHosts.length || noWhat.length ? 'missing' : (partial ? 'declared' : 'verified'),
    [undeclaredHosts.length ? `In code but not listed: ${undeclaredHosts.join(', ')}.` : '',
      noWhat.length ? `No description of what goes to: ${noWhat.join(', ')}.` : ''].filter(Boolean).join(' '),
    'Add each host to data.services and say what data goes there. A host name alone is not a data map.');
  const hasWrites = known(data.writes).length > 0;
  add('data.review', 'Data', 'Says where a person must check the result', 3,
    !hasWrites ? 'na' : (!isUnknown(data.human_review) ? 'declared' : 'missing'), '',
    'Fill in data.human_review.');
  add('data.revoke', 'Data', 'Says how to give access back', 2,
    !access.length ? 'na' : (!isUnknown(exit.revoke) ? 'declared' : 'missing'), '',
    'Fill in exit.revoke.');
  add('data.undo', 'Data', 'Says how to undo what it did', 3,
    !hasWrites ? 'na' : (!isUnknown(exit.undo) ? 'declared' : 'missing'), '',
    'Fill in exit.undo. If it cannot be undone, say that.');

  // Run
  let launchOk = false;
  if (launch.kind === 'url') launchOk = !isUnknown(launch.url);
  else if (launch.kind === 'command' || launch.kind === 'dev-only') launchOk = !isUnknown(launch.run);
  add('run.launch', 'Run', 'Says how to start it', 1, launchOk ? 'declared' : 'missing', '',
    'Fill in launch.kind and launch.run, or launch.url for a hosted tool.');
  add('run.paths', 'Run', 'No paths that exist only on the owner\'s machine', 1,
    scan.personalPaths.length ? 'missing' : (partial ? 'declared' : 'verified'),
    scan.personalPaths.slice(0, 6).map((p) => `${p.file}:${p.line}`).join('; '),
    'Replace each with a relative path, an env var or a command line option.');
  const locked = scan.lockfiles.length > 0 || scan.pinnedRequirements === true;
  add('run.lock', 'Run', 'Dependencies are pinned', 3,
    !scan.hasDeps ? 'na' : (locked ? 'verified' : 'missing'), '',
    'Commit the lockfile, or pin each line in requirements.txt.');
  add('run.runtime', 'Run', 'Says which runtime version it needs', 3,
    scan.runtime.length ? 'verified' : 'missing', scan.runtime.join(', '),
    'Add engines to package.json, or a .nvmrc or .python-version file.');
  const sync = guideInSync(root, m);
  add('run.guide', 'Run', `${GUIDE} matches handoff.json`, 1,
    sync.exists && sync.inSync ? 'verified' : 'missing',
    !sync.exists ? `${GUIDE} is not there.` : (sync.inSync ? '' : `${GUIDE} is older than handoff.json.`),
    'Run vibe-handoff render.');

  // Evidence
  let evState = 'missing'; let evDetail = 'Nobody besides the owner has recorded a successful run.';
  if (receipt) {
    if (freshness === 'fresh') { evState = 'verified'; evDetail = `${receipt.by} on ${receipt.date}${receipt.ran ? '' : ', reported by hand'}.`; }
    else if (freshness === 'stale') { evState = 'declared'; evDetail = `${receipt.by} ran it on ${receipt.date}, but the code has changed since.`; }
    else { evState = 'declared'; evDetail = `${receipt.by} on ${receipt.date}. The commit could not be compared.`; }
  }
  gates.push({
    id: 'evidence.receipt', group: 'Evidence', title: 'A teammate got it running without the owner',
    min: 1, state: evState, detail: evDetail, blocking: false,
    fix: 'Ask a teammate to follow the guide from a clean checkout and run: vibe-handoff receipt --by "Their Name" --run',
  });

  const blockers = gates.filter((g) => g.blocking);
  const later = gates.filter((g) => g.state === 'missing' && !g.blocking && g.id !== 'evidence.receipt');
  let verdict = 'draft';
  if (!blockers.length) verdict = evState === 'verified' ? 'tried' : 'ready';

  const warnings = [];
  if (reviewDetail) warnings.push(reviewDetail);
  if (partial) warnings.push('Partial scan: this stack is outside the supported set, so some gates rest on what the owner declared.');
  if (m.status === 'deprecated') warnings.push('The owner marked this tool as deprecated.');
  if (Array.isArray(m.scan_ignore) && m.scan_ignore.length) warnings.push(`Left out of the scan by the owner: ${m.scan_ignore.join(', ')}.`);
  if (scan.git.dirty) warnings.push('There are uncommitted changes, so a receipt recorded now would not point at an exact version.');

  return { verdict, levels: lv, gates, blockers, later, warnings, receipt, freshness };
}

export const VERDICT_TEXT = {
  draft: 'DRAFT. Not ready to hand over yet.',
  ready: 'READY TO TRY. Nothing blocks a teammate from trying it. Nobody else has confirmed it works.',
  tried: 'TRIED BY A TEAMMATE. Someone other than the owner got it running from the guide.',
};

const MARK = { verified: '✓', declared: '~', missing: '✗', na: '-' };

export function formatCheck(result, { color = false, all = false } = {}) {
  const c = (code, s) => (color ? `\u001b[${code}m${s}\u001b[0m` : s);
  const paint = { verified: (s) => c(32, s), declared: (s) => c(33, s), missing: (s) => c(31, s), na: (s) => c(90, s) };
  const out = [];
  const lv = result.levels;
  const ev = result.gates.find((g) => g.id === 'evidence.receipt');
  out.push(c(1, `Verdict: ${VERDICT_TEXT[result.verdict]}`));
  out.push(`Bar: level ${lv.level} of 3 (reliance: ${lv.relianceName}, risk: ${lv.riskName})`);
  const count = (st) => result.gates.filter((g) => g.state === st).length;
  out.push(`Gates: ${count('verified')} checked, ${count('declared')} on the owner's word, ${result.blockers.length} blocking, ${result.later.length} needed only at a higher bar, ${count('na')} not applicable`);

  if (all) {
    out.push('');
    let group = '';
    for (const g of result.gates) {
      if (g.group !== group) { group = g.group; out.push(c(1, group)); }
      const tag = g.blocking ? ' [blocks]' : (g.state === 'missing' && g.id !== 'evidence.receipt' ? ` [needed at level ${g.min}]` : '');
      out.push(`  ${paint[g.state](MARK[g.state])} ${g.title}${paint[g.state](tag)}`);
      if (g.detail && g.state !== 'na') out.push(`      ${g.detail}`);
    }
    out.push('');
    out.push('Key: ✓ checked against the files or a teammate\'s run   ~ the owner says so   ✗ missing   - does not apply');
  }

  if (result.blockers.length) {
    out.push('');
    out.push(c(1, `To get out of draft (${result.blockers.length}):`));
    result.blockers.forEach((g, i) => {
      out.push(`  ${i + 1}. ${paint.missing(g.title)}`);
      if (g.detail) out.push(`     ${g.detail}`);
      out.push(`     ${g.fix}`);
    });
  } else {
    out.push('');
    if (result.verdict === 'ready') {
      out.push(c(1, 'Next step:'));
      out.push(`  ${ev.fix}`);
    } else {
      out.push(`Evidence: ${ev.detail}`);
    }
  }
  if (!all) {
    out.push('');
    out.push('See every gate with: vibe-handoff check --all');
  }
  for (const w of result.warnings) out.push(`Note: ${w}`);
  return out.join('\n');
}
