// Renders HANDOFF.md from handoff.json. The output depends on the manifest
// only, so `check` can tell whether the guide and the manifest still agree.

import fs from 'node:fs';
import path from 'node:path';
import { isUnknown, known } from './manifest.mjs';
import { safeWrite, INVOKE } from './util.mjs';

export const GUIDE = 'HANDOFF.md';
export const NOTES_MARKER = '<!-- handoff:notes Anything below this line is yours and is kept when the guide is rendered again. -->';
const GENERATED = 'Rendered from handoff.json by vibe-handoff';

// Every value from the manifest goes through here: one line, and nothing that
// could open an HTML comment or pose as the notes marker.
const oneLine = (v) => String(v).replace(/\s*[\r\n]+\s*/g, ' ').replace(/<!--/g, '&lt;!--').replace(/-->/g, '--&gt;').trim();
const gap = (label) => `_Not filled in yet: ${label}._`;
const val = (v, label) => (isUnknown(v) ? gap(label) : oneLine(v));
const code = (v) => `\`${oneLine(v).replace(/`/g, "'")}\``;
const cell = (v) => oneLine(v).replace(/\|/g, '\\|');

export const sameName = (a, b) => {
  const n = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return n(a) !== '' && n(a) === n(b);
};

// Receipts recorded by someone other than the owner, oldest first.
export function teammateReceipts(m) {
  const list = Array.isArray(m.receipts) ? m.receipts : [];
  return list.filter((r) => r && typeof r === 'object' && !isUnknown(r.by) && r.self !== true && !sameName(r.by, m.owner?.name));
}

export function latestTeammateReceipt(m) {
  const list = teammateReceipts(m);
  return list.length ? list[list.length - 1] : null;
}

export function renderGuide(m) {
  const L = [];
  const owner = m.owner || {};
  const launch = m.launch || {};
  const tr = m.try || {};
  const data = m.data || {};
  const exit = m.exit || {};
  const access = Array.isArray(m.access) ? m.access.filter(Boolean) : [];
  const last = latestTeammateReceipt(m);

  L.push(`# ${isUnknown(m.name) ? 'This tool' : oneLine(m.name)}: handoff guide`);
  L.push('');
  L.push(`<!-- ${GENERATED}. Change handoff.json and run \`vibe-handoff render\`. -->`);
  L.push('');
  L.push(`**What it does:** ${val(m.purpose, 'what the tool does, in one line')}`);
  L.push('');
  L.push(`**Who it is for:** ${val(m.for, 'who should use it and for which task')}`);
  if (!isUnknown(m.not_for)) { L.push(''); L.push(`**Not for:** ${oneLine(m.not_for)}`); }
  L.push('');
  const bits = [];
  bits.push(isUnknown(m.status) ? 'status not set' : oneLine(m.status));
  bits.push(isUnknown(m.reliance) ? 'reliance not set' : `${oneLine(m.reliance)} tool`);
  if (!last) bits.push('no run by a teammate recorded yet');
  else bits.push(`last recorded run by a teammate: ${oneLine(last.result || '?')}, ${oneLine(last.by)} on ${oneLine(last.date || '?')}`);
  L.push(`**Where it stands:** ${bits.join(', ')}. Run \`vibe-handoff check\` for the current verdict.`);
  L.push('');

  L.push('## Try it');
  L.push('');
  if (launch.kind === 'url') {
    L.push(`Open ${val(launch.url, 'the address where the tool runs')}`);
  } else {
    if (launch.kind === 'dev-only') {
      L.push('This tool runs from a code checkout only. If you do not work with a terminal, ask the owner to run it for you.');
      L.push('');
    }
    let n = 1;
    L.push(`${n++}. Get the code and open a terminal in its folder.`);
    for (const step of known(launch.setup)) L.push(`${n++}. ${code(step)}`);
    L.push(`${n++}. Run it: ${isUnknown(launch.run) ? gap('the command that starts the tool') : code(launch.run)}`);
  }
  L.push('');
  L.push('**A safe first run, as described by the owner:**');
  L.push('');
  if (isUnknown(tr.command)) {
    L.push(gap('a command a newcomer can run, and what they should see'));
  } else {
    L.push('```');
    L.push(oneLine(tr.command).replace(/```/g, "'''"));
    L.push('```');
    L.push('');
    L.push(`You should see: ${val(tr.expect, 'the expected result')}`);
    if (!isUnknown(tr.fixture)) L.push(`Sample input: ${code(tr.fixture)}`);
  }
  L.push('');

  L.push('## What you need before you start');
  L.push('');
  if (!access.length) {
    L.push('No keys or accounts are declared for this tool.');
  } else {
    L.push('| You need | What it is | How to get it | Minimum scope | Who approves |');
    L.push('| --- | --- | --- | --- | --- |');
    for (const a of access) {
      L.push(`| ${code(a.name || '?')} | ${cell(val(a.what, 'what it is'))} | ${cell(val(a.get, 'how to get it'))} | ${cell(isUnknown(a.scope) ? '' : a.scope)} | ${cell(isUnknown(a.approver) ? '' : a.approver)} |`);
    }
    L.push('');
    L.push('Use your own credentials. Do not borrow the owner\'s.');
  }
  L.push('');

  L.push('## What it touches');
  L.push('');
  L.push(`- **Data sensitivity:** ${val(data.sensitivity, 'none, internal, personal or regulated')}`);
  const list = (items, label, empty) => {
    if (!Array.isArray(items)) return gap(label);
    if (!items.length) return empty;
    if (items.some((x) => isUnknown(x))) return gap(label);
    return items.map(oneLine).join('; ');
  };
  L.push(`- **Reads:** ${list(data.reads, 'what it reads', gap('what it reads'))}`);
  L.push(`- **Changes or sends:** ${list(data.writes, 'what it changes, creates, sends or deletes', 'nothing, according to the owner. It only reads.')}`);
  const services = Array.isArray(data.services) ? data.services.filter(Boolean) : [];
  if (services.length) {
    L.push('- **Outside services:**');
    for (const s of services) L.push(`  - ${code(s.host || '?')}: ${val(s.what, 'what goes there')}`);
  } else {
    L.push('- **Outside services:** none declared');
  }
  if (!isUnknown(data.human_review)) L.push(`- **Check by hand:** ${oneLine(data.human_review)}`);
  L.push('');

  L.push('## Known limits');
  L.push('');
  const limits = known(m.limits);
  if (limits.length) for (const x of limits) L.push(`- ${oneLine(x)}`);
  else L.push(gap('at least one case the tool gets wrong or does not cover'));
  L.push('');

  L.push('## Who owns it');
  L.push('');
  L.push(`- **Owner:** ${val(owner.name, 'a named person')}${isUnknown(owner.contact) ? '' : ` (${oneLine(owner.contact)})`}`);
  L.push(`- **Where to ask for help:** ${val(owner.support, 'a channel or queue')}`);
  if (!isUnknown(owner.backup)) L.push(`- **Backup:** ${oneLine(owner.backup)}`);
  if (!isUnknown(owner.if_owner_leaves)) L.push(`- **If the owner leaves:** ${oneLine(owner.if_owner_leaves)}`);
  L.push(`- **Next review:** ${val(m.review_by, 'a date')}`);
  L.push('');

  const stop = [];
  if (access.length) stop.push(`- **Give back access:** ${val(exit.revoke, 'how to revoke the keys or roles you requested')}`);
  if (!isUnknown(exit.undo)) stop.push(`- **Undo what it did:** ${oneLine(exit.undo)}`);
  if (!isUnknown(exit.delete)) stop.push(`- **Delete its data:** ${oneLine(exit.delete)}`);
  if (stop.length) { L.push('## Stopping'); L.push(''); L.push(...stop); L.push(''); }

  L.push('## Runs recorded by other people');
  L.push('');
  const receipts = Array.isArray(m.receipts) ? m.receipts.filter((r) => r && typeof r === 'object') : [];
  if (!receipts.length) {
    L.push('Nobody has recorded a run yet. If you try it, record how it went, pass or fail:');
  } else {
    L.push('| Who | When | Commit | Machine | Result | How | Needed the owner | Got own access | Notes |');
    L.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    const yn = (v) => (v === true ? 'yes' : (v === false ? 'no' : ''));
    for (const r of receipts) {
      const who = `${cell(r.by || '?')}${r.self === true || sameName(r.by, owner.name) ? ' (owner)' : ''}`;
      L.push(`| ${who} | ${cell(r.date || '')} | ${cell(r.commit || '')}${r.dirty ? ' +changes' : ''} | ${cell([r.os, r.runtime].filter(Boolean).join(', '))} | ${cell(r.result || '')}${r.reason ? `: ${cell(r.reason)}` : ''} | ${r.ran ? 'ran the safe first run' : 'reported by hand'} | ${yn(r.needed_owner)} | ${yn(r.own_access)} | ${cell(r.notes || '')} |`);
    }
    L.push('');
    L.push('Tried it yourself? Add your run, pass or fail:');
  }
  L.push('');
  L.push('```');
  L.push(`${INVOKE} receipt --by "Your Name" --run --needed-owner no`);
  L.push('```');
  L.push('');
  L.push('Say `--needed-owner yes` if you had to ask the owner for help. That is the most useful thing a receipt can tell the next person.');
  L.push('');
  return L.join('\n');
}

function splitNotes(text) {
  const m = /^<!-- handoff:notes[^\n]*-->[ \t]*$/m.exec(text);
  if (!m) return { head: text, notes: null };
  return { head: text.slice(0, m.index), notes: text.slice(m.index + m[0].length) };
}

const norm = (t) => t.replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim();

export function guideInSync(root, m) {
  const p = path.join(path.resolve(root), GUIDE);
  if (!fs.existsSync(p)) return { exists: false, inSync: false };
  const { head } = splitNotes(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
  return { exists: true, inSync: norm(head) === norm(renderGuide(m)) };
}

export function writeGuide(root, m) {
  const p = path.join(path.resolve(root), GUIDE);
  let notes = '\n';
  if (fs.existsSync(p) && !fs.lstatSync(p).isSymbolicLink()) {
    const s = splitNotes(fs.readFileSync(p, 'utf8'));
    if (s.notes != null) notes = s.notes;
    else if (!s.head.includes(GENERATED)) {
      // A hand written HANDOFF.md already exists. Keep every word of it.
      notes = `\n\n## Earlier notes\n\n${s.head.trim()}\n`;
    }
  }
  safeWrite(p, `${renderGuide(m)}\n${NOTES_MARKER}${notes.endsWith('\n') ? notes : `${notes}\n`}`);
  return p;
}
