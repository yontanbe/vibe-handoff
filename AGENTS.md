# Working on vibe-handoff

- Node 20 or newer, ESM, no dependencies. Do not add any.
- `npm test` runs everything. Add a test with every change in `src/`.
- `src/scan.mjs` must never install, import, source or run anything from the folder it scans, and must never put a secret value, or a guessed name, in its output. Tests guard this for the scan and for every CLI command. Keep them.
- Every write goes through `safeWrite` in `src/util.mjs`, which refuses symbolic links.
- `src/render.mjs` must depend on `handoff.json` only, so `check` can compare the guide with the manifest. Every manifest value passes through `oneLine` before it reaches the guide.
- Checks are gates with four states (verified, declared, missing, na). Do not add a numeric score. A gate may be `verified` only when the scan saw everything it needed.
- The command people are told to run is the `INVOKE` constant in `src/util.mjs`. Never write a bare `npx vibe-handoff`: that npm name is not ours.
- Secret shaped test data is built at runtime in `test/helpers.mjs`. Never commit a literal that looks like a real key. The one exception is the made up value in `examples/standup-digest/before/digest.js`, which exists so the scan has something to find.
- To use the tool on a repo, see `skills/vibe-handoff/SKILL.md`. For this repo's own handoff see `HANDOFF.md`.
