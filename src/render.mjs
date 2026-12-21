// Renders HANDOFF.md from handoff.json. The output depends on the manifest
// only, so `check` can tell whether the guide and the manifest still agree.

import fs from 'node:fs';
import path from 'node:path';
import { isUnknown, known } from './manifest.mjs';

export const GUIDE = 'HANDOFF.md';
export const NOTES_MARKER = '<!-- handoff:notes Anything below this line is yours and is kept when the guide is rendered again. -->';

const gap = (label) => `_Not filled in yet: ${label}._`;
const val = (v, label) => (isUnknown(v) ? gap(label) : String(v).trim());
const oneLine = (v) => String(v).replace(/\s*\n\s*/g, ' ').trim();
const code = (v) => `\`${oneLine(v).replace(/`/g, "'")}\``;
const cell = (v) => oneLine(v).replace(/\|/g, '\\|');

export function currentReceipt(m) {
  const list = Array.isArray(m.receipts) ? m.receipts : [];
  const owner = (m.owner?.name || '').trim().toLowerCase();
  const others = list.filter((r) => r && r.result === 'pass' && (r.by || '').trim() && (r.by || '').trim().toLowerCase() !== owner);
  return others.length ? others[others.length - 1] : null;
}

export function renderGuide(m) {
  const L = [];
  const owner = m.owner || {};
  const launch = m.launch || {};
  const tr = m.try || {};
  const data = m.data || {};
  const exit = m.exit || {};
  const access = Array.isArray(m.access) ? m.access : [];
  const receipt = currentReceipt(m);

  L.push(`# ${isUnknown(m.name) ? 'This tool' : m.name}: handoff guide`);
  L.push('');
  L.push('<!-- Rendered from handoff.json by vibe-handoff. Change handoff.json and run `vibe-handoff render`. -->');
  L.push('');
  L.push(`**What it does:** ${val(m.purpose, 'what the tool does, in one line')}`);
  L.push('');
  L.push(`**Who it is for:** ${val(m.for, 'who should use it and for which task')}`);
  if (!isUnknown(m.not_for)) { L.push(''); L.push(`**Not for:** ${m.not_for.trim()}`); }
  L.push('');
  const statusBits = [];
  statusBits.push(isUnknown(m.status) ? 'status not set' : m.status);
  statusBits.push(isUnknown(m.reliance) ? 'reliance not set' : `${m.reliance} tool`);
  statusBits.push(receipt
    ? `tried by ${receipt.by} on ${receipt.date}${receipt.commit ? ` at commit ${receipt.commit}` : ''}`
    : 'not tried by a teammate yet');
  L.push(`**Where it stands:** ${statusBits.join(', ')}.`);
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
    const setup = known(launch.setup);
    let n = 1;
    L.push(`${n++}. Get the code and open a terminal in its folder.`);
    for (const step of setup) L.push(`${n++}. ${code(step)}`);
    L.push(`${n++}. Run it: ${isUnknown(launch.run) ? gap('the command that starts the tool') : code(launch.run)}`);
  }
  L.push('');
  L.push('**A safe first run:**');
  L.push('');
  if (isUnknown(tr.command)) {
    L.push(gap('a command a newcomer can run, and what they should see'));
  } else {
    L.push('```');
    L.push(oneLine(tr.command));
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
  L.push(`- **Reads:** ${list(data.reads, 'what it reads', 'nothing declared')}`);
  L.push(`- **Changes or sends:** ${list(data.writes, 'what it changes, creates, sends or deletes', 'nothing. It only reads.')}`);
  const services = Array.isArray(data.services) ? data.services : [];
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

  L.push('## Stopping');
  L.push('');
  L.push(`- **Give back access:** ${val(exit.revoke, 'how to revoke the keys or roles you requested')}`);
  if (!isUnknown(exit.undo)) L.push(`- **Undo what it did:** ${oneLine(exit.undo)}`);
  if (!isUnknown(exit.delete)) L.push(`- **Delete its data:** ${oneLine(exit.delete)}`);
  L.push('');

  L.push('## Proof that someone else got it running');
  L.push('');
  const receipts = Array.isArray(m.receipts) ? m.receipts.filter(Boolean) : [];
  if (!receipts.length) {
    L.push('Nobody besides the owner has recorded a run yet. If you try it, record it:');
    L.push('');
    L.push('```');
    L.push('npx vibe-handoff receipt --by "Your Name" --run');
    L.push('```');
  } else {
    L.push('| Who | When | Commit | Machine | Result | Needed the owner | Notes |');
    L.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const r of receipts) {
      L.push(`| ${cell(r.by || '?')} | ${cell(r.date || '')} | ${cell(r.commit || '')}${r.dirty ? ' +changes' : ''} | ${cell([r.os, r.runtime].filter(Boolean).join(', '))} | ${cell(r.result || '')}${r.ran ? '' : ' (reported)'} | ${r.needed_owner == null ? '' : (r.needed_owner ? 'yes' : 'no')} | ${cell(r.notes || '')} |`);
    }
  }
  L.push('');
  return `${L.join('\n')}`;
}

function splitNotes(text) {
  const i = text.indexOf('<!-- handoff:notes');
  if (i === -1) return { head: text, notes: null };
  const end = text.indexOf('-->', i);
  return { head: text.slice(0, i), notes: end === -1 ? '' : text.slice(end + 3) };
}

const norm = (t) => t.replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim();

export function guideInSync(root, m) {
  const p = path.join(path.resolve(root), GUIDE);
  if (!fs.existsSync(p)) return { exists: false, inSync: false };
  const { head } = splitNotes(fs.readFileSync(p, 'utf8'));
  return { exists: true, inSync: norm(head) === norm(renderGuide(m)) };
}

export function writeGuide(root, m) {
  const p = path.join(path.resolve(root), GUIDE);
  let notes = '\n';
  if (fs.existsSync(p)) {
    const s = splitNotes(fs.readFileSync(p, 'utf8'));
    if (s.notes != null) notes = s.notes;
    else if (!s.head.includes('Rendered from handoff.json by vibe-handoff')) {
      // A hand written HANDOFF.md already exists. Keep every word of it.
      notes = `\n\n## Earlier notes\n\n${s.head.trim()}\n`;
    }
  }
  fs.writeFileSync(p, `${renderGuide(m)}\n${NOTES_MARKER}${notes.endsWith('\n') ? notes : `${notes}\n`}`);
  return p;
}
