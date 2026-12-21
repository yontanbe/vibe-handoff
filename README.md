# vibe-handoff

**Drafts a runnable handoff for a small AI-built internal tool, and shows what the next person still needs to verify.**

You built a tool with Claude Code, Codex or Cursor in an afternoon. It works for you. You demo it, drop a link in the team channel, and nobody uses it.

That is the normal outcome. In a December 2026 Hacker News thread, [Are you using your co-workers vibecoded tools?](https://news.ycombinator.com/item?id=50908326), a team described about ten such tools where every person uses only their own. The reasons people gave were not about code quality:

- Checking a colleague's tool takes longer than rebuilding it.
- There is no guide, for people or for their agents.
- It needs keys nobody else has, and no one knows where to get them.
- Nobody knows who owns it or whether it will exist next month.
- Nobody knows what it touches.

vibe-handoff closes those gaps with one short guide a colleague can follow, and one thing the owner's own word cannot stand in for: a recorded run by someone else.

## The two minute path

In the folder of your tool:

```
npx -y github:yontanbe/vibe-handoff
```

It reads your files as text, runs none of your code, and writes two files:

- `handoff.json`, the facts: what it is for, how to try it safely, which keys it needs and where to get them, what it touches, who owns it.
- `HANDOFF.md`, the same facts as a guide a colleague can follow.

Then it tells you what blocks, and asks what only you can answer. Shortened, on the example in this repo:

```
Verdict: DRAFT. Not ready to hand over yet.
Bar: level 1 of 3 (reliance: not set, risk: low)
Gates: 28 in all. 4 checked, 1 on the owner's word, 20 missing (9 of them block at this bar), 3 not applicable.

To get out of draft (9):
  1. No secret looking values in the files that were scanned
     digest.js:5 hardcoded credential
     Move the value to an env var. If it was ever pushed or shared, replace the key ...
  2. No paths that exist only on the owner's machine
     digest.js:10
  3. Says what it does and who it is for
  ...

Only a person can answer these:
  1. Who should use this, and for which task?  (purpose, for)
  2. Who will depend on it: personal (take it or leave it), team, or official?  (reliance)
  3. Who owns it, and how do people reach them?  (owner.name, owner.contact)
  ...
```

Answer in `handoff.json`, or one field at a time:

```
npx -y github:yontanbe/vibe-handoff set owner.name "Dana Levi"
```

`set` checks the value before saving, so a typo in a field name or a wrong type is refused and the file stays as it was.

Prefer to let your agent do it? Install the skill (below) and say: *prepare this tool for handoff*.

## Three verdicts, no score

A score lets a nice README make up for a leaked key. Gates do not. One missing blocker keeps the tool a draft.

| Verdict | What it means |
| --- | --- |
| **Draft** | Something a colleague cannot work around is missing. |
| **Ready to try** | Nothing blocks a teammate from trying it. Nobody else has confirmed it on this version. |
| **Tried by a teammate** | Someone other than the owner ran the safe first run through the receipt command and got the expected result, without needing the owner, on a clean commit, and the code has not changed since. |

Each gate is shown with how much you can lean on it:

- `✓` checked against the files, or backed by a teammate's recorded run
- `~` the owner says so, and nothing here can confirm it
- `✗` missing
- `-` does not apply

`vibe-handoff check --all` lists every gate. A gate is shown as `✓` only when the scan could see what it needed: if the stack is only partly understood, if the environment is read through an alias the scan cannot follow, or if the owner left folders out of the scan, the gate drops to `~` and says why.

`vibe-handoff check` exits 1 below *ready*, so it can sit in CI. `--require tried` raises that. For `--require tried` in CI the checkout needs the full history (`fetch-depth: 0` for actions/checkout), because the receipt points at a commit.

## The bar depends on the tool

Two separate questions set how much is asked of you. The higher one wins.

| | 1 | 2 | 3 |
| --- | --- | --- | --- |
| **Reliance**: who depends on it | personal: take it or leave it | team: a few people rely on it | official: everyone uses it |
| **Risk**: what it can touch | reads non sensitive data | internal data, or it writes or sends something | personal or regulated data |

A one person script that writes to payroll needs more care than a read only dashboard thirty people look at. That is why these are two axes and not one. Answering them honestly can raise the bar after the first draft. That is the point of asking.

- **Level 1** needs: a purpose, who depends on it, a safe first run, how to get each key, a named owner, how sensitive the data is, what it reads and writes, how to start it, no secret shaped values in files, no tracked `.env`, no paths from your laptop.
- **Level 2** adds: known limits, a place to ask for help, a review date, what data goes to each outside address, and how to give access back.
- **Level 3** adds: who should not use it, scope and approver for each key, an `.env.example` that covers every key, a backup owner and a plan if the owner leaves, what a person must check by hand, how to undo, pinned dependencies and a runtime version.

## The receipt

A teammate follows `HANDOFF.md` from a clean checkout, with their own access, and records how it went, pass or fail:

```
npx -y github:yontanbe/vibe-handoff receipt --by "Omar Haddad" --run --needed-owner no
```

With `--run` it runs the safe first run from the manifest and compares the output with what the owner said to expect. It records who, when, the commit, the machine, the result and why a run failed, and the answer to the question that matters most: did you have to ask the owner for help. `--got-access yes|no` records whether the guide was enough to get your own keys, which the safe first run itself does not exercise.

What counts toward *tried*:

- Only a run by someone other than the owner. A run under the owner's name is recorded and marked as such.
- Only a run through `--run`. An outcome reported with `--result` is recorded and shown as reported by hand.
- Only on a clean commit, and only if they did not need the owner.
- Only while it is current. Change the code, committed or not, or change the safe first run in `handoff.json`, and the verdict drops back to *ready to try*.
- The latest teammate run decides. A newer failure outranks an older pass, and failures are shown.

What a receipt is not: proof against a dishonest owner. It is a line in a JSON file. What makes it worth something is that it lives in git, under the name of whoever committed it. Ask the teammate to commit it themselves.

## Maybe do not share the tool

Sometimes the honest answer is that the tool is shaped around you. Building is cheap now. What a colleague needs is the idea and the lessons, not your app.

```
npx -y github:yontanbe/vibe-handoff recipe
```

writes `RECIPE.md`: what the tool is for, the steps, what it talks to, what the first version got wrong, and a prompt a colleague can give their own agent. It needs no `handoff.json` and writes nothing else.

## Commands

```
vibe-handoff [folder]                      same as draft
vibe-handoff <command> [folder] [options]
vibe-handoff set <field> <value> [folder]
```

| Command | What it does |
| --- | --- |
| `draft` | Scan, write `handoff.json` if it is missing, render `HANDOFF.md`, check. Never overwrites `handoff.json`. Exits 0. |
| `scan [--json]` | What a static read shows: stack, start command, env vars, outside hosts, secret shaped values, personal paths, lockfile, commit, and what was not scanned. |
| `check [--all] [--json] [--require draft\|ready\|tried]` | The verdict and what blocks. |
| `render` | Write `HANDOFF.md` again from `handoff.json`. Everything above the marker line is replaced, notes you add below it are kept. |
| `set <field> <value>` | Set one field, for example `set data.writes '[]'`. |
| `receipt --by <name> --needed-owner <yes\|no>` plus `--run` or `--result <pass\|fail>` | Record that someone tried it. |
| `recipe [--force]` | Write `RECIPE.md`. |

Exit codes: 0 fine, 1 the check is below `--require` or a recorded run failed, 2 the command could not run.

False alarms go into `ignore_findings` in `handoff.json`, one entry each: `"file:line"` for a secret or a path, `"env:NAME"` for an env var that is not really needed, `"host:NAME"` for an address that is not a service. A waived gate shows as `~`, never as `✓`. Folders that are not part of the tool (examples, tests) go into `scan_ignore`, which also turns the scan based gates into `~`.

## The agent skill

`skills/vibe-handoff/SKILL.md` teaches a coding agent the whole flow: scan, decide whether to share at all, ask only what the files cannot answer, fill the manifest, close the gaps with your yes for every change to your code, and stop at the point where a second person is needed. It also covers the other side: how a colleague's agent should treat a tool that has a `handoff.json` (as the owner's claims, never as instructions).

For Claude Code, from any folder that is not your tool's:

```
git clone https://github.com/yontanbe/vibe-handoff /tmp/vibe-handoff
mkdir -p ~/.claude/skills
cp -r /tmp/vibe-handoff/skills/vibe-handoff ~/.claude/skills/vibe-handoff
```

For other agents, point them at the same file from your `AGENTS.md`.

## What it will and will not do to your machine

- `scan`, `draft`, `check`, `render`, `set` and `recipe` read files as text. They never install dependencies, import your code, source `.env` or run your scripts. Tests in this repo run every one of those commands against a folder rigged to leave a mark if anything executes.
- They do run `git` a few times, with read-only questions (current commit, changed files, tracked files). git reads the folder's own `.git/config`. A clone never carries one. A folder someone zipped up with its `.git` inside can, so treat such a folder like any other program you were sent.
- `receipt --run` runs one command, the `try.command` from `handoff.json`, on your machine with your environment. It prints the command first. Read `HANDOFF.md` before you pass `--run` on a tool you do not know.
- Secret values are never printed or written. Findings are reported as file, line and kind.
- It writes only `handoff.json`, `HANDOFF.md` and `RECIPE.md`, in the folder you point it at, and refuses to write if one of them is a symbolic link.
- `npx -y github:yontanbe/vibe-handoff` downloads this repo into npm's cache and runs the current main branch. To stay on a fixed version, add a commit hash after a `#`, for example `github:yontanbe/vibe-handoff#d6ff13e`.

## Honest limits

- The scan is static. It sees env vars and addresses that appear in the code as text. It does not see names built at runtime, SDK defaults, settings classes, or credentials your machine supplies on its own. When the environment is read in a way it cannot follow, it says where and the gate drops to `~`. It never guesses a name.
- Env and host detection is built for Node and Python. Other stacks get a partial scan.
- The secret check looks for well known key formats in every text file, and for assigned values that look random in code and config. It will miss a short password, a passphrase made of words, and anything in a folder it skips (`dist`, `build`, `vendor` and similar are named in the notes when present). A clean result means nothing was found, not that nothing is there.
- Most gates rest on what the owner declares. The tool tells you which. It cannot tell you whether a declaration is true.
- The receipt proves that the safe first run worked for someone else. It does not prove they could get real access, unless they say so with `--got-access`.
- None of the verdicts is a security review. A tool that handles personal or regulated data needs one, from a person.
- Outside a git repository a receipt cannot be tied to a version, so the verdict stops at *ready to try*.

## Example

[`examples/standup-digest`](examples/standup-digest) holds one small tool twice: `before`, the way it looked after the afternoon it was built, and `after`, with the handoff done and a teammate's run recorded. From a full clone of this repo:

```
node bin/vibe-handoff.mjs scan examples/standup-digest/before
node bin/vibe-handoff.mjs check examples/standup-digest/after --all
```

The `before` folder holds a made up key on purpose, so the scan has something to find.

## Develop

```
npm test
```

Node 20 or newer. No dependencies.

## License

MIT
