# vibe-handoff: handoff guide

<!-- Rendered from handoff.json by vibe-handoff. Change handoff.json and run `vibe-handoff render`. -->

**What it does:** Drafts a handoff guide for a small AI-built internal tool and checks what still blocks a colleague from using it.

**Who it is for:** Anyone who built an internal tool with an AI coding agent and wants a teammate to be able to run it without them.

**Not for:** A security review, or a tool that serves customers. It checks whether a handoff is complete, not whether the tool is safe.

**Where it stands:** experimental, personal tool, not tried by a teammate yet.

## Try it

1. Get the code and open a terminal in its folder.
2. Run it: `node bin/vibe-handoff.mjs --help`

**A safe first run:**

```
node bin/vibe-handoff.mjs scan examples/standup-digest/before
```

You should see: Secret looking values in files: 1
Sample input: `examples/standup-digest/before`

## What you need before you start

No keys or accounts are declared for this tool.

## What it touches

- **Data sensitivity:** none
- **Reads:** The text files in the folder you point it at; Read only facts from git: the current commit, whether there are uncommitted changes, the list of tracked files
- **Changes or sends:** handoff.json, HANDOFF.md and, when asked, RECIPE.md in the folder you point it at. Nothing leaves your machine.
- **Outside services:** none declared
- **Check by hand:** Read the drafted HANDOFF.md before you share it. The draft holds only what the files show.

## Known limits

- The scan is static: env vars built at runtime, SDK defaults and credentials supplied by the machine are not seen.
- Env and host detection is built for Node and Python. Other stacks get a partial scan.
- Most gates rest on what the owner declares. The check cannot tell whether a declaration is true.
- Outside a git repository a receipt cannot be tied to a version, so the verdict stops at ready to try.

## Who owns it

- **Owner:** yontanbe (Open an issue on the GitHub repository)
- **Where to ask for help:** GitHub issues on the repository
- **Next review:** 2027-03-31

## Stopping

- **Give back access:** _Not filled in yet: how to revoke the keys or roles you requested._
- **Undo what it did:** Delete handoff.json, HANDOFF.md and RECIPE.md from the folder.
- **Delete its data:** It stores nothing outside those files.

## Proof that someone else got it running

Nobody besides the owner has recorded a run yet. If you try it, record it:

```
npx vibe-handoff receipt --by "Your Name" --run
```

<!-- handoff:notes Anything below this line is yours and is kept when the guide is rendered again. -->
