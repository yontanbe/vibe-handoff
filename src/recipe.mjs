// Sometimes the right thing to share is not the tool but how to build your
// own. RECIPE.md is that: enough for a colleague's agent to rebuild a version
// that fits their own workflow.

import { isUnknown, known } from './manifest.mjs';

export const RECIPE = 'RECIPE.md';

export function renderRecipe(m, scan) {
  const L = [];
  const flat = (x) => String(x).replace(/\s*[\r\n]+\s*/g, ' ').replace(/<!--/g, '&lt;!--').trim();
  const v = (x, label) => (isUnknown(x) ? `(fill in: ${label})` : flat(x));
  const data = m.data || {};
  L.push(`# Recipe: build your own ${isUnknown(m.name) ? 'version of this tool' : flat(m.name)}`);
  L.push('');
  L.push('This tool was shaped around one person\'s workflow. Rather than adopt it as is, hand this page to your coding agent and get a version shaped around yours.');
  L.push('');
  L.push('## What it is for');
  L.push('');
  L.push(v(m.purpose, 'what the tool does'));
  L.push('');
  L.push('## The job, step by step');
  L.push('');
  L.push('1. (fill in: where the input comes from)');
  L.push('2. (fill in: what happens to it)');
  L.push('3. (fill in: what comes out and where it goes)');
  L.push('');
  L.push('## What it talks to');
  L.push('');
  const services = Array.isArray(data.services) ? data.services : [];
  if (services.length) for (const s of services.filter(Boolean)) L.push(`- ${flat(s.host || '?')}: ${v(s.what, 'what goes there')}`);
  else L.push('- Nothing outside the machine it runs on.');
  L.push('');
  L.push('## Keys you will need of your own');
  L.push('');
  const access = Array.isArray(m.access) ? m.access : [];
  if (access.length) for (const a of access.filter(Boolean)) L.push(`- ${flat(a.name || '?')}: ${v(a.what, 'what it is')}. ${isUnknown(a.get) ? '' : `Get it: ${flat(a.get)}`}`.trim());
  else L.push('- None.');
  L.push('');
  L.push('## What the first version got wrong');
  L.push('');
  const limits = known(m.limits);
  if (limits.length) for (const x of limits) L.push(`- ${flat(x)}`);
  else L.push('- (fill in: the lessons worth passing on)');
  L.push('');
  L.push('## Prompt to start from');
  L.push('');
  L.push('```');
  L.push(`Build me a small ${scan?.stacks?.[0] || ''} tool that does the job described in RECIPE.md.`.replace('  ', ' '));
  L.push('Read keys from environment variables and never write them into files.');
  L.push('Include one sample input and a command that runs against it, so I can check it works before I point it at real data.');
  L.push('Ask me before adding anything that writes, sends or deletes.');
  L.push('```');
  L.push('');
  return L.join('\n');
}
