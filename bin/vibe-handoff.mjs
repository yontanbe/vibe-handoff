#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { scan, scanSummary } from '../src/scan.mjs';
import { loadManifest, saveManifest, draftManifest, setPath, MANIFEST, isUnknown, RELIANCE } from '../src/manifest.mjs';
import { check, formatCheck } from '../src/check.mjs';
import { writeGuide, GUIDE } from '../src/render.mjs';
import { buildReceipt, runTry } from '../src/receipt.mjs';
import { renderRecipe, RECIPE } from '../src/recipe.mjs';
import { safeWrite, INVOKE } from '../src/util.mjs';

const VERSION = '0.1.0';

const HELP = `vibe-handoff ${VERSION}
Drafts a runnable handoff for a small AI-built internal tool and shows what
the next person still needs to verify.

Usage
  vibe-handoff [folder]                      same as draft
  vibe-handoff <command> [folder] [options]
  vibe-handoff set <field> <value> [folder]

Commands
  draft      scan, write ${MANIFEST} if missing, render ${GUIDE}, then check
  scan       print what a static read of the folder shows
  check      print the verdict and what blocks
  render     write ${GUIDE} again from ${MANIFEST}
  set        set one field:  vibe-handoff set owner.name "Dana Levi"
  receipt    record that someone tried it, pass or fail
  recipe     write ${RECIPE}, for sharing how to build it instead of the tool

Options
  --json                   machine readable output (scan, check)
  --all                    check: list every gate, not only the blockers
  --require <verdict>      check exits 1 below this verdict: draft, ready (default), tried
  --by <name>              receipt: who tried it (required)
  --run                    receipt: run the safe first run from ${MANIFEST} now
  --result <pass|fail>     receipt: report the outcome without running anything
  --needed-owner <yes|no>  receipt: did you have to ask the owner for help (required)
  --got-access <yes|no>    receipt: did you get your own keys by following the guide
  --notes <text>           receipt: anything the next person should know
  --runtime <text>         receipt: for example "python 3.12"
  --force                  recipe: overwrite an existing ${RECIPE}
  -h, --help   -v, --version

Exit codes: 0 fine, 1 the check is below --require or a recorded run failed,
2 the command could not run.

None of your tool's code is installed, imported or run, except the safe first
run when you pass --run to receipt. git is asked read-only questions. Secret
values are never printed.`;

const VALUE_FLAGS = new Set(['--require', '--by', '--result', '--needed-owner', '--got-access', '--notes', '--runtime']);
const BOOL_FLAGS = new Set(['--json', '--all', '--run', '--force', '--help', '-h', '--version', '-v']);
const COMMANDS = new Set(['draft', 'scan', 'check', 'render', 'set', 'receipt', 'recipe', 'help']);

function parse(argv) {
  const opts = {}; const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { pos.push(...argv.slice(i + 1)); break; }
    if (VALUE_FLAGS.has(a)) {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value.`);
      opts[a.slice(2)] = argv[++i];
    } else if (BOOL_FLAGS.has(a)) opts[a.replace(/^-+/, '')] = true;
    else if (a.startsWith('--') && a.includes('=') && VALUE_FLAGS.has(a.split('=')[0])) {
      const [k, ...rest] = a.split('='); opts[k.slice(2)] = rest.join('=');
    } else if (a.startsWith('-') && a.length > 1) throw new Error(`Unknown option ${a}. Try --help.`);
    else pos.push(a);
  }
  return { opts, pos };
}

const yesNo = (flag, v) => {
  if (v == null) return null;
  if (/^(y|yes|true)$/i.test(v)) return true;
  if (/^(n|no|false)$/i.test(v)) return false;
  throw new Error(`${flag} takes yes or no.`);
};

function requireManifest(root) {
  const m = loadManifest(root);
  if (!m) throw new Error(`No ${MANIFEST} in ${root}. Run vibe-handoff draft there first.`);
  return m;
}

function questions(m, s) {
  const q = [];
  if (isUnknown(m.for) || isUnknown(m.purpose)) q.push('Who should use this, and for which task?  (purpose, for)');
  if (!RELIANCE.includes(m.reliance)) q.push('Who will depend on it: personal (take it or leave it), team, or official?  (reliance)');
  if (isUnknown(m.owner?.name) || isUnknown(m.owner?.contact)) q.push('Who owns it, and how do people reach them?  (owner.name, owner.contact)');
  if ((m.access || []).some((a) => isUnknown(a?.get))) q.push('Where does a teammate get each key, without borrowing yours?  (access)');
  if (!Array.isArray(m.data?.writes) || m.data.writes.some(isUnknown) || isUnknown(m.data?.sensitivity)) q.push('What does it read, what can it change or send, and how sensitive is the data?  (data)');
  if (isUnknown(m.try?.command)) q.push('What is a safe command a newcomer can run first, and what should they see?  (try)');
  if (s.unfollowedEnv.length) q.push(`Does it need keys the scan could not see? Look at ${s.unfollowedEnv.slice(0, 3).map((u) => `${u.file}:${u.line}`).join(', ')}.  (access)`);
  return q;
}

function main() {
  const argv = process.argv.slice(2);

  // set takes its value literally, so a value may start with a dash
  if (argv[0] === 'set') {
    const rest = argv.slice(1).filter((a) => a !== '--');
    if (rest.length < 2 || rest.length > 3) throw new Error('Usage: vibe-handoff set <field> <value> [folder]\nExample: vibe-handoff set owner.name "Dana Levi"');
    const [field, value, dir = '.'] = rest;
    const root = path.resolve(dir);
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`Not a folder: ${dir}. The folder comes last: vibe-handoff set <field> <value> [folder]`);
    const m = setPath(requireManifest(root), field, value);
    saveManifest(root, m);
    writeGuide(root, m);
    console.log(`Set ${field}. ${GUIDE} rendered again.`);
    return 0;
  }

  const { opts, pos } = parse(argv);
  if (opts.help || opts.h) { console.log(HELP); return 0; }
  if (opts.version || opts.v) { console.log(VERSION); return 0; }
  let cmd = 'draft';
  if (pos.length && COMMANDS.has(pos[0])) cmd = pos.shift();
  if (cmd === 'help') { console.log(HELP); return 0; }
  if (pos.length > 1) throw new Error(`Too many arguments: ${pos.join(' ')}. Try --help.`);
  if (pos[0] && !fs.existsSync(path.resolve(pos[0]))) {
    throw new Error(`"${pos[0]}" is neither a command nor a folder. Commands: ${[...COMMANDS].filter((c) => c !== 'help').join(', ')}.`);
  }
  const order = ['draft', 'ready', 'tried'];
  const need = opts.require || 'ready';
  if (!order.includes(need)) throw new Error('--require takes draft, ready or tried.');
  const color = process.stdout.isTTY && !process.env.NO_COLOR;
  const root = path.resolve(pos[0] || '.');

  if (cmd === 'scan') {
    const m = loadManifest(root, { strict: false });
    const s = scan(root, { ignore: Array.isArray(m?.scan_ignore) ? m.scan_ignore : [] });
    console.log(opts.json ? JSON.stringify(s, null, 2) : scanSummary(s));
    return 0;
  }

  if (cmd === 'render') {
    const m = requireManifest(root);
    console.log(`Wrote ${path.relative(process.cwd(), writeGuide(root, m)) || GUIDE}`);
    return 0;
  }

  if (cmd === 'recipe') {
    // Works without a manifest, so that choosing the recipe route leaves no
    // handoff files behind.
    const existing = loadManifest(root);
    const s = scan(root, { ignore: existing?.scan_ignore || [] });
    const p = path.join(root, RECIPE);
    if (fs.existsSync(p) && !opts.force) throw new Error(`${RECIPE} already exists. Pass --force to replace it.`);
    safeWrite(p, renderRecipe(existing || draftManifest(s), s));
    console.log(`Wrote ${RECIPE}. Fill in the parts marked (fill in: ...), then share the file.`);
    return 0;
  }

  if (cmd === 'receipt') {
    const m = requireManifest(root);
    const s = scan(root, { ignore: m.scan_ignore || [] });
    const neededOwner = yesNo('--needed-owner', opts['needed-owner']);
    const ownAccess = yesNo('--got-access', opts['got-access']);
    const runner = (command, cwd) => {
      console.error(`Running the safe first run on this machine, with your environment:\n  ${command}\n`);
      return runTry(command, cwd);
    };
    const { receipt, selfRun, output } = buildReceipt(m, s, {
      by: opts.by, run: opts.run, result: opts.result, notes: opts.notes, runtime: opts.runtime, neededOwner, ownAccess,
    }, { runner });
    if (opts.run && output) console.error(`${output.trimEnd().split('\n').slice(-30).join('\n')}\n`);
    m.receipts = Array.isArray(m.receipts) ? m.receipts : [];
    m.receipts.push(receipt);
    saveManifest(root, m);
    writeGuide(root, m);
    console.log(`Recorded: ${receipt.result} by ${receipt.by} on ${receipt.date}${receipt.commit ? ` at ${receipt.commit}` : ''}.`);
    if (receipt.reason) console.log(`Why it failed: ${receipt.reason}.`);
    if (selfRun) console.log('Note: you are listed as the owner. The run is recorded, but only a run by someone else can move the verdict to tried.');
    if (!receipt.ran) console.log('Note: reported by hand. Only a run through --run can move the verdict to tried.');
    if (receipt.dirty) console.log('Note: there were uncommitted changes, so this receipt does not point at an exact version and cannot move the verdict to tried. Commit first, then record again.');
    if (receipt.needed_owner) console.log('Note: you needed the owner, so the guide is not enough yet. Tell them what was missing.');
    console.log(`Commit ${MANIFEST} and ${GUIDE} so the owner and the next person can see it.`);
    return receipt.result === 'pass' ? 0 : 1;
  }

  // draft and check share the tail
  let m = loadManifest(root);
  const s = scan(root, { ignore: m?.scan_ignore || [] });
  const say = opts.json ? console.error : console.log;
  if (cmd === 'draft') {
    if (!m) {
      m = draftManifest(s);
      saveManifest(root, m);
      say(`Wrote ${MANIFEST}, a first draft from what the files show. What they do not show is marked unknown.`);
    }
    writeGuide(root, m);
    say(`Wrote ${GUIDE}.\n`);
  } else if (!m) {
    throw new Error(`No ${MANIFEST} in ${root}. Run vibe-handoff draft there first.`);
  }
  const result = check(root, m, s);
  if (opts.json) {
    console.log(JSON.stringify({ verdict: result.verdict, levels: result.levels, evidence: result.evidence, gates: result.gates, warnings: result.warnings }, null, 2));
  } else {
    console.log(formatCheck(result, { color, all: Boolean(opts.all) }));
    if (cmd === 'draft') {
      const q = questions(m, s);
      if (q.length) {
        console.log('\nOnly a person can answer these:');
        q.forEach((x, i) => console.log(`  ${i + 1}. ${x}`));
        console.log(`\nAnswer in ${MANIFEST} and run this again, or one field at a time:\n  ${INVOKE} set owner.name "Your Name"`);
      }
    }
  }
  if (cmd === 'draft') return 0;
  return order.indexOf(result.verdict) >= order.indexOf(need) ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (e) {
  console.error(`vibe-handoff: ${e.message}`);
  process.exitCode = 2;
}
