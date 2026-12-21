# vibe-handoff

**Drafts a runnable handoff for a small AI-built internal tool, and shows what the next person still needs to verify.**

You built a tool with Claude Code, Codex or Cursor in an afternoon. It works for you. You demo it, drop a link in the team channel, and nobody uses it.

That is the normal outcome. In a December 2026 Hacker News thread, [Are you using your co-workers vibecoded tools?](https://news.ycombinator.com/item?id=50908326), a team described about ten such tools where every person uses only their own. The reasons people gave were not about code quality:

- Checking a colleague's tool takes longer than rebuilding it.
- There is no guide, for people or for their agents.
- It needs keys nobody else has, and no one knows where to get them.
- Nobody knows who owns it or whether it will exist next month.
- Nobody knows what it touches.

vibe-handoff closes those five gaps with one small file a colleague can read, and one piece of evidence the builder cannot fake: a teammate got it running without you.

## The two minute path

In the folder of your tool:

```
npx -y github:yontanbe/vibe-handoff
```

It reads your files without running anything and writes two files:

- `handoff.json`, the facts: what it is for, how to try it safely, which keys it needs and where to get them, what it touches, who owns it.
- `HANDOFF.md`, the same facts as a guide a colleague can follow.

Then it tells you what blocks, and asks the few questions only you can answer:

```
Verdict: DRAFT. Not ready to hand over yet.
Bar: level 1 of 3 (reliance: personal, risk: low)

To get out of draft (8):
  1. A safe first run with an expected result
     A newcomer needs one command they can run and what they should see.
  2. No secret looking values in the files
     digest.js:5 hardcoded credential
  3. No paths that exist only on the owner's machine
     digest.js:10
  ...

Only a person can answer these:
  1. Who should use this, and for which task?
  2. Who owns it, and how do people reach them?
  3. Where does a teammate get each key, without borrowing yours?
```

Answer in `handoff.json`, or one field at a time:

```
npx -y github:yontanbe/vibe-handoff set owner.name "Dana Levi"
```

Prefer to let your agent do it? Install the skill (below) and say: *prepare this tool for handoff*.

## Three verdicts, no score

A score lets a nice README make up for a leaked key. Gates do not. One missing blocker keeps the tool a draft.

| Verdict | What it means |
| --- | --- |
| **Draft** | Something a colleague cannot work around is missing. |
| **Ready to try** | Nothing blocks a teammate from trying it. Nobody else has confirmed it works. |
| **Tried by a teammate** | Someone other than the owner followed the guide and got the expected result, on a recorded commit. |

Each gate is shown with how much you can lean on it:

- `✓` checked against the files, or backed by a teammate's run
- `~` the owner says so, and nothing here can confirm it
- `✗` missing
- `-` does not apply

`vibe-handoff check --all` lists every gate. `vibe-handoff check` exits 1 below *ready*, so it can sit in CI. `--require tried` raises that.

## The bar depends on the tool

Two separate questions set how much is asked of you. The higher one wins.

| | 1 | 2 | 3 |
| --- | --- | --- | --- |
| **Reliance**: who depends on it | personal: take it if you want | team: a few people rely on it | official: everyone uses it |
| **Risk**: what it can touch | reads non sensitive data | internal data, or it writes or sends something | personal or regulated data |

A one person script that writes to payroll needs more care than a read only dashboard thirty people look at. That is why these are two axes and not one.

At level 1 you need: a purpose, a safe first run, how to get each key, an owner, what it reads and writes, no secrets in files, no paths from your laptop. Level 2 adds limits, a help channel, a review date, a described data path and how to give access back. Level 3 adds scopes and approvers, a backup owner, pinned dependencies, a runtime version, and what a person must check by hand.

## The receipt

The one thing the builder cannot produce alone. A teammate follows `HANDOFF.md` from a clean checkout, with their own access, and records it:

```
npx -y github:yontanbe/vibe-handoff receipt --by "Omar Haddad" --run --needed-owner no
```

With `--run` it runs the safe first run from the manifest and compares the output with what the owner said to expect. It records who, when, the commit, the machine, the result, and whether they had to ask the owner for help. A run by the owner is recorded but does not count. When the code changes after a receipt, the receipt goes stale and the verdict drops back to *ready to try*.

## Maybe do not share the tool

Sometimes the honest answer is that the tool is shaped around you. Building is cheap now. What a colleague needs is the idea and the lessons, not your app.

```
npx -y github:yontanbe/vibe-handoff recipe
```

writes `RECIPE.md`: what the tool is for, the steps, what it talks to, what the first version got wrong, and a prompt a colleague can give their own agent.

## Commands

| Command | What it does |
| --- | --- |
| `vibe-handoff` or `draft` | Scan, write the two files if missing, check. Never overwrites `handoff.json`. |
| `scan [--json]` | What a static read shows: stack, start command, env vars, outside hosts, secret shaped values, personal paths, lockfile, commit. |
| `check [--all] [--json] [--require draft\|ready\|tried]` | The gates and the verdict. |
| `render` | Write `HANDOFF.md` again from `handoff.json`. Notes you add below the marker line are kept. |
| `set <field> <value>` | Set one field, for example `set data.writes '[]'`. |
| `receipt --by <name> [--run \| --result pass\|fail]` | Record that someone tried it. |
| `recipe` | Write `RECIPE.md`. |

## The agent skill

`skills/vibe-handoff/SKILL.md` teaches a coding agent the whole flow: scan, decide whether to share at all, ask at most five questions, fill the manifest, close the gaps, and stop at the point where a second person is needed.

For Claude Code, copy the folder into your skills:

```
git clone https://github.com/yontanbe/vibe-handoff
cp -r vibe-handoff/skills/vibe-handoff ~/.claude/skills/
```

For other agents, point them at the same file from your `AGENTS.md`.

The skill has a section for the other side too: how a colleague's agent should treat a tool that has a `handoff.json`.

## What it will and will not do to your machine

- `scan`, `draft`, `check`, `render`, `set` and `recipe` read files and ask git read only questions. They never install dependencies, import your code, source `.env` or run your scripts. A test in this repo proves it.
- `receipt --run` runs one command, the `try.command` from `handoff.json`, on your machine with your environment. It prints the command first. Read `HANDOFF.md` before you pass `--run` on a tool you do not know.
- Secret values are never printed or written. Findings are reported as file, line and kind.
- It writes only `handoff.json`, `HANDOFF.md` and `RECIPE.md`, in the folder you point it at.

## Honest limits

- The scan is static. It sees env vars and hosts that appear in the code as text. It does not see names built at runtime, SDK defaults, or credentials your machine supplies on its own. The output says so, and marks names it guessed as inferred.
- Env and host detection is built for Node and Python. Other stacks get a partial scan, and the gates that depend on it drop from *checked* to *on the owner's word*.
- Most gates rest on what the owner declares. The tool tells you which. It cannot tell you whether the declaration is true.
- *Ready to try* and *tried by a teammate* are not a security review. A tool that handles personal or regulated data needs one, from a person.
- Outside a git repository a receipt cannot be tied to a version, so the verdict stops at *ready to try*.

## Example

[`examples/standup-digest`](examples/standup-digest) holds one small tool twice: `before`, the way it looked after the afternoon it was built, and `after`, with the handoff done. Try both:

```
node bin/vibe-handoff.mjs scan examples/standup-digest/before
node bin/vibe-handoff.mjs check examples/standup-digest/after --all
```

## Develop

```
npm test
```

Node 20 or newer. No dependencies.

## License

MIT
