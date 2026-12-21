// Gates, not a score. A missing blocker cannot be bought back with points
// from somewhere else. Each gate ends in one of four states:
//   verified  checked against the files, or backed by a teammate's recorded run
//   declared  the owner says so and nothing here can confirm it
//   missing   not there
//   na        does not apply to this tool

import { execFileSync } from 'node:child_process';
import { isUnknown, known, validateManifest, RELIANCE, SENSITIVITY } from './manifest.mjs';
import { guideInSync, latestTeammateReceipt, teammateReceipts, GUIDE } from './render.mjs';
import { KIT_FILES } from './scan.mjs';
import { tryHash } from './receipt.mjs';
import { INVOKE } from './util.mjs';

export function levels(m) {
  const reliance = RELIANCE.includes(m.reliance) ? RELIANCE.indexOf(m.reliance) + 1 : 1;
  const data = m.data || {};
  const writes = known(data.writes);
  let risk = 1;
  if (data.sensitivity === 'internal' || writes.length) risk = 2;
  if (data.sensitivity === 'personal' || data.sensitivity === 'regulated') risk = 3;
  return {
    reliance, risk, level: Math.max(reliance, risk),
    relianceName: RELIANCE.includes(m.reliance) ? m.reliance : 'not set',
    riskName: ['low', 'medium', 'high'][risk - 1],
  };
}

const cleanHost = (h) => String(h || '').toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/:].*$/, '');

// "io" or "com" must not cover every host: a declared service needs a dot,
// and matches itself or its own subdomains only.
function hostDeclared(host, services) {
  return services.some((s) => {
    const d = cleanHost(s?.host);
    return d.includes('.') && (host === d || host.endsWith(`.${d}`));
  });
}

function git(root, args) {
  try {
    return execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', root, ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000,
    });
  } catch { return null; }
}

// Has anything other than the handoff files changed since the receipt?
function freshness(root, receipt, scan) {
  if (!receipt) return { state: 'none' };
  if (!scan.git.inGit || !receipt.commit || !scan.git.commit) return { state: 'unknown' };
  if (scan.git.dirty) return { state: 'stale', files: scan.git.dirtyFiles, uncommitted: true };
  if (receipt.commit === scan.git.commit) return { state: 'fresh' };
  if (git(root, ['cat-file', '-e', `${receipt.commit}^{commit}`]) == null) return { state: 'missing-commit' };
  const out = git(root, ['diff', '--name-only', '--relative', receipt.commit, 'HEAD', '--', '.']);
  if (out == null) return { state: 'unknown' };
  const changed = out.split('\n').filter((f) => f && !KIT_FILES.has(f));
  return changed.length ? { state: 'stale', files: changed } : { state: 'fresh' };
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
  const access = Array.isArray(m.access) ? m.access.filter(Boolean) : [];
  const services = Array.isArray(data.services) ? data.services.filter(Boolean) : [];
  const hidden = Array.isArray(m.scan_ignore) && m.scan_ignore.length > 0;
  const partial = scan.coverage !== 'supported';
  // "verified" needs the scan to have seen all of the code
  const seen = (ok) => (ok && !partial && !hidden ? 'verified' : 'declared');
  const why = partial ? ' This stack is scanned only in part.' : (hidden ? ` The owner left ${m.scan_ignore.join(', ')} out of the scan.` : '');
  const waived = new Set(Array.isArray(m.ignore_findings) ? m.ignore_findings.map((x) => String(x).trim()) : []);
  const isWaived = (f) => waived.has(`${f.file}:${f.line}`) || waived.has(f.file);

  const schemaErrors = validateManifest(m);
  add('manifest.valid', 'Explain', 'handoff.json is well formed', 1,
    schemaErrors.length ? 'missing' : 'verified', schemaErrors.slice(0, 6).join(' '), 'Fix the fields named here in handoff.json.');

  // Explain
  add('explain.purpose', 'Explain', 'Says what it does and who it is for', 1,
    !isUnknown(m.purpose) && !isUnknown(m.for) ? 'declared' : 'missing',
    '', 'Fill in purpose and for: one line each, naming a real task.');
  add('explain.reliance', 'Explain', 'Says who will depend on it', 1,
    RELIANCE.includes(m.reliance) ? 'declared' : 'missing', '',
    `Set reliance to one of: ${RELIANCE.join(', ')}. personal means people may take it or leave it.`);

  // Evidence is worked out first, because one other gate leans on it.
  const last = latestTeammateReceipt(m);
  const fresh = freshness(root, last, scan);
  const all = teammateReceipts(m);
  const fails = all.filter((r) => r.result === 'fail').length;
  let evState = 'missing';
  let evDetail = 'Nobody besides the owner has recorded a run.';
  if (last && last.result !== 'pass') {
    evDetail = `The latest run by a teammate failed: ${last.by} on ${last.date}${last.reason ? ` (${last.reason})` : ''}${last.notes ? `. They wrote: ${last.notes}` : ''}. ${fails} of ${all.length} recorded teammate runs failed.`;
  } else if (last) {
    const weak = [];
    if (!last.ran) weak.push('it was reported by hand, not run through the receipt command');
    if (last.dirty) weak.push('there were uncommitted changes, so it does not point at an exact version');
    if (last.needed_owner === true) weak.push('they needed the owner\'s help');
    if (last.try_hash && last.try_hash !== tryHash(m)) weak.push('the safe first run in handoff.json was changed afterwards');
    if (fresh.state === 'stale') weak.push(`the code changed afterwards${fresh.uncommitted ? ' (uncommitted)' : ''}: ${fresh.files.slice(0, 4).join(', ')}${fresh.files.length > 4 ? ` and ${fresh.files.length - 4} more` : ''}`);
    if (fresh.state === 'missing-commit') weak.push(`its commit ${last.commit} is not in this checkout. A shallow clone hides it: fetch the full history (fetch-depth: 0 in GitHub Actions)`);
    if (fresh.state === 'unknown') weak.push('there is no git history here to tie it to a version');
    if (weak.length) {
      evState = 'declared';
      evDetail = `${last.by} recorded a pass on ${last.date}, but ${weak.join('; ')}.`;
    } else {
      evState = 'verified';
      evDetail = `${last.by} on ${last.date}, at commit ${last.commit}.${fails ? ` Earlier, ${fails} teammate run(s) failed.` : ''}${access.length && last.own_access !== true ? ' The safe first run does not use real keys, so this does not show that getting access works.' : ''}`;
    }
  }

  const tryOk = !isUnknown(tr.command) && !isUnknown(tr.expect);
  add('explain.try', 'Explain', 'A safe first run with an expected result', 1,
    tryOk ? (evState === 'verified' ? 'verified' : 'declared') : 'missing',
    tryOk ? '' : 'A newcomer needs one command they can run and what they should see.',
    'Fill in try.command and try.expect. Point it at sample data, not at live systems.');
  add('explain.limits', 'Explain', 'Names at least one thing it gets wrong', 2,
    known(m.limits).length ? 'declared' : 'missing', '', 'Add one honest limit to limits.');
  add('explain.not_for', 'Explain', 'Says who should not use it', 3,
    !isUnknown(m.not_for) ? 'declared' : 'missing', '', 'Fill in not_for.');

  // Access
  const needed = scan.env.filter((e) => !e.ambient && !waived.has(`env:${e.name}`)).map((e) => e.name);
  const declaredNames = new Set(access.map((a) => a.name));
  const undeclared = needed.filter((n) => !declaredNames.has(n));
  const blind = scan.unfollowedEnv.length > 0;
  add('access.declared', 'Access', 'Every key the code reads is listed', 1,
    undeclared.length ? 'missing' : (blind ? 'declared' : seen(true)),
    undeclared.length ? `Read by the code but not listed: ${undeclared.join(', ')}.`
      : (blind ? `${needed.length} found and listed, but the environment is also read in a way the scan cannot follow (${scan.unfollowedEnv.slice(0, 3).map((u) => `${u.file}:${u.line}`).join(', ')}), so there may be more.`
        : `${needed.length} found in the code, all listed.${why}`),
    'Add each one to access with a name and how to get it. If a name is not really needed, add "env:NAME" to ignore_findings.');
  const noGet = access.filter((a) => isUnknown(a.get)).map((a) => a.name);
  add('access.how', 'Access', 'Says how to get each key without the owner', 1,
    !access.length ? 'na' : (noGet.length ? 'missing' : 'declared'),
    noGet.length ? `No request path for: ${noGet.join(', ')}.` : '',
    'For each entry fill in get: a link, a queue or a person, and the role to ask for.');
  const noScope = access.filter((a) => isUnknown(a.scope) || isUnknown(a.approver)).map((a) => a.name);
  add('access.scope', 'Access', 'Minimum scope and approver for each key', 3,
    !access.length ? 'na' : (noScope.length ? 'missing' : 'declared'),
    noScope.length ? `Missing scope or approver for: ${noScope.join(', ')}.` : '', 'Fill in scope and approver.');
  const findings = scan.secrets.filter((s) => !isWaived(s));
  const nWaived = scan.secrets.length - findings.length;
  const unread = scan.skipped.large + (scan.skipped.truncated ? 1 : 0);
  const secretNotes = [
    nWaived ? `${nWaived} finding(s) the owner marked as reviewed.` : '',
    unread ? `${scan.skipped.large} large file(s) were not read.` : '',
    scan.skipped.dirs.length ? `Not scanned: ${scan.skipped.dirs.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
  add('access.secrets', 'Access', 'No secret looking values in the files that were scanned', 1,
    findings.length ? 'missing' : (nWaived || unread ? 'declared' : seen(true)),
    findings.length
      ? findings.slice(0, 8).map((s) => `${s.file}:${s.line} ${s.kind}`).join('; ') + (findings.length > 8 ? `; and ${findings.length - 8} more` : '')
      : `${secretNotes}${why}`.trim(),
    'Move the value to an env var. If it was ever pushed or shared, replace the key: deleting the line does not remove it from history. For a false alarm, add "file:line" to ignore_findings.');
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
    if (new Date(`${m.review_by}T23:59:59`) < today) reviewDetail = `The review date ${m.review_by} has passed. Treat what is written here as possibly out of date.`;
  }
  add('own.review', 'Own', 'A date to look at it again', 2, reviewState, reviewDetail,
    'Fill in review_by with a date a few months out, written as YYYY-MM-DD.');
  add('own.succession', 'Own', 'A backup and a plan if the owner leaves', 3,
    !isUnknown(owner.backup) && !isUnknown(owner.if_owner_leaves) ? 'declared' : 'missing', '',
    'Fill in owner.backup and owner.if_owner_leaves. Retiring the tool is a valid plan.');

  // Data
  add('data.sensitivity', 'Data', 'Says how sensitive the data is', 1,
    SENSITIVITY.includes(data.sensitivity) ? 'declared' : 'missing', '',
    `Set data.sensitivity to one of: ${SENSITIVITY.join(', ')}.`);
  const effectsOk = Array.isArray(data.reads) && Array.isArray(data.writes)
    && known(data.reads).length > 0 && !data.reads.some(isUnknown) && !data.writes.some(isUnknown);
  add('data.effects', 'Data', 'Says what it reads and what it changes or sends', 1,
    effectsOk ? 'declared' : 'missing', '',
    'Fill in data.reads with at least one item, and data.writes. Use an empty list for writes only if it truly only reads.');
  const undeclaredHosts = scan.hosts.map((h) => h.host).filter((h) => !waived.has(`host:${h}`) && !hostDeclared(h, services));
  const noWhat = services.filter((s) => isUnknown(s.what)).map((s) => s.host);
  add('data.services', 'Data', 'Every outside address found in the code is listed with what goes there', 2,
    undeclaredHosts.length || noWhat.length ? 'missing' : (scan.hosts.length ? seen(true) : 'declared'),
    [undeclaredHosts.length ? `In the code but not listed: ${undeclaredHosts.join(', ')}.` : '',
      noWhat.length ? `No description of what goes to: ${noWhat.join(', ')}.` : '',
      !undeclaredHosts.length && !noWhat.length && !scan.hosts.length ? 'No web address appears in the code as plain text. Addresses built at runtime or read from the environment are not seen.' : '',
    ].filter(Boolean).join(' '),
    'Add each host to data.services, written in full (for example api.example.com), and say what data goes there. If one is not a real service, add "host:NAME" to ignore_findings.');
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
  const paths = scan.personalPaths.filter((p) => !isWaived(p));
  add('run.paths', 'Run', 'No paths that exist only on the owner\'s machine', 1,
    paths.length ? 'missing' : (paths.length !== scan.personalPaths.length ? 'declared' : seen(true)),
    paths.length ? paths.slice(0, 6).map((p) => `${p.file}:${p.line}`).join('; ') + (paths.length > 6 ? `; and ${paths.length - 6} more` : '') : why.trim(),
    'Replace each with a relative path, an env var or a command line option. For a false alarm, add "file:line" to ignore_findings.');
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
    !sync.exists ? `${GUIDE} is not there.` : (sync.inSync ? '' : `${GUIDE} does not match handoff.json. One of them was edited after the last render.`),
    'Run vibe-handoff render.');

  gates.push({
    id: 'evidence.receipt', group: 'Evidence', title: 'The safe first run worked for a teammate, on this version',
    min: 1, state: evState, detail: evDetail, blocking: false,
    fix: `Ask a teammate to follow ${GUIDE} from a clean checkout, with their own access, and then run: ${INVOKE} receipt --by "Their Name" --run --needed-owner no (or yes, if they had to ask you)`,
  });

  // What the scan found in the files comes first: those are facts, and the
  // ones that hurt if they are shared as is.
  const FIRST = ['access.secrets', 'access.envfile', 'run.paths', 'access.declared', 'data.services'];
  const rank = (g) => (FIRST.includes(g.id) ? FIRST.indexOf(g.id) : FIRST.length);
  const blockers = gates.filter((g) => g.blocking).sort((a, b) => rank(a) - rank(b));
  const later = gates.filter((g) => g.state === 'missing' && !g.blocking && g.id !== 'evidence.receipt');
  let verdict = 'draft';
  if (!blockers.length) verdict = evState === 'verified' ? 'tried' : 'ready';

  const warnings = [];
  if (reviewDetail) warnings.push(reviewDetail);
  if (partial) warnings.push('Partial scan: this stack is outside the supported set, so some gates rest on what the owner declared.');
  if (hidden) warnings.push(`Left out of the scan by the owner: ${m.scan_ignore.join(', ')}. Gates that depend on the scan are shown as the owner's word.`);
  if (m.status === 'deprecated') warnings.push('The owner marked this tool as deprecated.');
  if (scan.git.dirty) warnings.push(`There are uncommitted changes (${scan.git.dirtyFiles.slice(0, 3).join(', ')}), so a receipt recorded now would not point at an exact version.`);
  if (verdict === 'draft' && (!RELIANCE.includes(m.reliance) || !SENSITIVITY.includes(data.sensitivity))) {
    warnings.push('The bar is not final: it rises when reliance is team or official, when the tool writes or sends, or when the data is internal, personal or regulated.');
  }

  return { verdict, levels: lv, gates, blockers, later, warnings, receipt: last, freshness: fresh.state, evidence: { state: evState, detail: evDetail } };
}

export const VERDICT_TEXT = {
  draft: 'DRAFT. Not ready to hand over yet.',
  ready: 'READY TO TRY. Nothing blocks a teammate from trying it. Nobody else has confirmed it on this version.',
  tried: 'TRIED BY A TEAMMATE. The safe first run worked for someone other than the owner, on this version of the code.',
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
  out.push(`Gates: ${result.gates.length} in all. ${count('verified')} checked, ${count('declared')} on the owner's word, ${count('missing')} missing (${result.blockers.length} of them block at this bar), ${count('na')} not applicable.`);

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
    out.push(`Evidence: ${ev.detail}`);
    if (result.verdict === 'ready') {
      out.push('');
      out.push(c(1, 'Next step:'));
      out.push(`  ${ev.fix}`);
    }
  }
  if (!all) {
    out.push('');
    out.push('See every gate with: vibe-handoff check --all');
  }
  for (const w of result.warnings) out.push(`Note: ${w}`);
  return out.join('\n');
}
