#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { scan, scanSummary } from '../src/scan.mjs';
import { loadManifest, saveManifest, draftManifest, setPath, MANIFEST, isUnknown } from '../src/manifest.mjs';
import { check, formatCheck } from '../src/check.mjs';
import { writeGuide, GUIDE } from '../src/render.mjs';
import { buildReceipt } from '../src/receipt.mjs';
import { renderRecipe, RECIPE } from '../src/recipe.mjs';

const VERSION = '0.1.0';

const HELP = `vibe-handoff ${VERSION}
Drafts a runnable handoff for a small AI-built internal tool and shows what
the next person still needs to verify.

Usage: vibe-handoff [command] [folder] [options]

Commands
  draft      (default) scan, write ${MANIFEST} and ${GUIDE} if missing, then check
  scan       print what a static read of the folder shows. Runs nothing.
  check      print the gates and the verdict
  render     write ${GUIDE} again from ${MANIFEST}
  set        set one field:  vibe-handoff set owner.name "Dana Levi"
  receipt    record that someone tried it:  vibe-handoff receipt --by "Name" --run
  recipe     write ${RECIPE}, for sharing how to build it instead of the tool

Options
  --json                 machine readable output (scan, check)
  --all                  check: list every gate, not only the blockers
  --require <verdict>    check exits 1 below this verdict: draft, ready (default), tried
  --by <name>            receipt: who tried it
  --run                  receipt: run the try command from ${MANIFEST} now
  --result <pass|fail>   receipt: report the outcome without running anything
  --needed-owner <yes|no>  receipt: did you have to ask the owner for help
  --notes <text>         receipt: anything the next person should know
  --runtime <text>       receipt: for example "python 3.12"
  --force                recipe: overwrite an existing ${RECIPE}
  -h, --help   -v, --version

Nothing in the scanned folder is installed, imported or run, except the try
command when you pass --run to receipt. Secret values are never printed.`;

const VALUE_FLAGS = new Set(['--require', '--by', '--result', '--needed-owner', '--notes', '--runtime']);
const BOOL_FLAGS = new Set(['--json', '--all', '--run', '--force', '--help', '-h', '--version', '-v']);
const COMMANDS = new Set(['draft', 'scan', 'check', 'render', 'set', 'receipt', 'recipe', 'help']);

function parse(argv) {
  const opts = {}; const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (VALUE_FLAGS.has(a)) {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value.`);
      opts[a.slice(2)] = argv[++i];
    } else if (BOOL_FLAGS.has(a)) opts[a.replace(/^-+/, '')] = true;
    else if (a.startsWith('--') && a.includes('=') && VALUE_FLAGS.has(a.split('=')[0])) {
      const [k, ...rest] = a.split('='); opts[k.slice(2)] = rest.join('=');
    } else if (a.startsWith('-') && a.length > 1 && !/^-?\d/.test(a)) throw new Error(`Unknown option ${a}. Try --help.`);
    else pos.push(a);
  }
  return { opts, pos };
}

function requireManifest(root) {
  const m = loadManifest(root);
  if (!m) throw new Error(`No ${MANIFEST} in ${root}. Run vibe-handoff draft first.`);
  return m;
}

function questions(m) {
  const q = [];
  if (isUnknown(m.for) || isUnknown(m.purpose)) q.push('Who should use this, and for which task?');
  if (isUnknown(m.owner?.name) || isUnknown(m.owner?.contact)) q.push('Who owns it, and how do people reach them?');
  if ((m.access || []).some((a) => isUnknown(a.get))) q.push('Where does a teammate get each key, without borrowing yours?');
  if (!Array.isArray(m.data?.writes) || m.data.writes.some(isUnknown) || isUnknown(m.data?.sensitivity)) q.push('What can it change or send, and how sensitive is the data?');
  if (isUnknown(m.try?.command)) q.push('What is a safe command a newcomer can run first, and what should they see?');
  return q;
}

function main() {
  const { opts, pos } = parse(process.argv.slice(2));
  if (opts.help || opts.h) { console.log(HELP); return 0; }
  if (opts.version || opts.v) { console.log(VERSION); return 0; }
  let cmd = 'draft';
  if (pos.length && COMMANDS.has(pos[0])) cmd = pos.shift();
  if (cmd === 'help') { console.log(HELP); return 0; }
  const color = process.stdout.isTTY && !process.env.NO_COLOR;

  if (cmd === 'set') {
    if (pos.length < 2) throw new Error('Usage: vibe-handoff set <field> <value> [folder]');
    const [field, value, dir = '.'] = pos;
    const root = path.resolve(dir);
    const m = requireManifest(root);
    setPath(m, field, value);
    saveManifest(root, m);
    writeGuide(root, m);
    console.log(`Set ${field}. ${GUIDE} rendered again.`);
    return 0;
  }

  const root = path.resolve(pos[0] || '.');

  if (cmd === 'scan') {
    const s = scan(root, { ignore: loadManifest(root)?.scan_ignore || [] });
    console.log(opts.json ? JSON.stringify(s, null, 2) : scanSummary(s));
    return 0;
  }

  if (cmd === 'render') {
    const m = requireManifest(root);
    console.log(`Wrote ${path.relative(process.cwd(), writeGuide(root, m)) || GUIDE}`);
    return 0;
  }

  if (cmd === 'recipe') {
    const m = requireManifest(root);
    const p = path.join(root, RECIPE);
    if (fs.existsSync(p) && !opts.force) throw new Error(`${RECIPE} already exists. Pass --force to replace it.`);
    fs.writeFileSync(p, renderRecipe(m, scan(root, { ignore: m.scan_ignore || [] })));
    console.log(`Wrote ${RECIPE}. Fill in the steps marked (fill in: ...), then share the file.`);
    return 0;
  }

  if (cmd === 'receipt') {
    const m = requireManifest(root);
    const s = scan(root, { ignore: m.scan_ignore || [] });
    if (opts.run) console.error(`Running the try command on this machine, with your environment:\n  ${m.try?.command}\n`);
    const neededOwner = opts['needed-owner'] == null ? null : /^(y|yes|true|1)$/i.test(opts['needed-owner']);
    const { receipt, selfRun, output } = buildReceipt(m, s, {
      by: opts.by, run: opts.run, result: opts.result, notes: opts.notes, runtime: opts.runtime, neededOwner,
    });
    if (opts.run && output) console.error(output.trimEnd().split('\n').slice(-30).join('\n'), '\n');
    m.receipts = Array.isArray(m.receipts) ? m.receipts : [];
    m.receipts.push(receipt);
    saveManifest(root, m);
    writeGuide(root, m);
    console.log(`Recorded: ${receipt.result} by ${receipt.by} on ${receipt.date}${receipt.commit ? ` at ${receipt.commit}` : ''}.`);
    if (selfRun) console.log('Note: you are listed as the owner. This run is recorded, but only a run by someone else moves the verdict to tried.');
    if (receipt.dirty) console.log('Note: there were uncommitted changes, so this receipt does not point at an exact version.');
    console.log(`Commit ${MANIFEST} and ${GUIDE} so the owner and the next person can see it.`);
    return receipt.result === 'pass' ? 0 : 1;
  }

  // draft and check share the tail
  let m = loadManifest(root);
  const s = scan(root, { ignore: m?.scan_ignore || [] });
  if (cmd === 'draft') {
    if (!m) {
      m = draftManifest(s);
      saveManifest(root, m);
      console.log(`Wrote ${MANIFEST}, a first draft from what the files show. Unknowns are marked as unknown.`);
    }
    writeGuide(root, m);
    if (!opts.json) console.log(`Wrote ${GUIDE}.\n`);
  } else if (!m) {
    throw new Error(`No ${MANIFEST} in ${root}. Run vibe-handoff draft first.`);
  }
  const result = check(root, m, s);
  if (opts.json) {
    console.log(JSON.stringify({ verdict: result.verdict, levels: result.levels, gates: result.gates, warnings: result.warnings }, null, 2));
  } else {
    console.log(formatCheck(result, { color, all: Boolean(opts.all) }));
    if (cmd === 'draft') {
      const q = questions(m);
      if (q.length) {
        console.log('\nOnly a person can answer these:');
        q.forEach((x, i) => console.log(`  ${i + 1}. ${x}`));
        console.log(`\nAnswer in ${MANIFEST}, or with: vibe-handoff set <field> <value>`);
      }
    }
  }
  if (cmd === 'draft') return 0;
  const order = ['draft', 'ready', 'tried'];
  const need = opts.require || 'ready';
  if (!order.includes(need)) throw new Error('--require takes draft, ready or tried.');
  return order.indexOf(result.verdict) >= order.indexOf(need) ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (e) {
  console.error(`vibe-handoff: ${e.message}`);
  process.exitCode = 2;
}
