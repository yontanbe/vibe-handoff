# Working on vibe-handoff

- Node 20 or newer, ESM, no dependencies. Do not add any.
- `npm test` runs everything. Add a test with every change in `src/`.
- `src/scan.mjs` must never install, import, source or run anything from the folder it scans, and must never put a secret value in its output. Two tests guard this. Keep them.
- `src/render.mjs` must depend on `handoff.json` only, so `check` can compare the guide with the manifest.
- Checks are gates with four states (verified, declared, missing, na). Do not add a numeric score.
- Secret shaped test data is built at runtime in `test/helpers.mjs`. Never commit a literal that looks like a key.
- To use the tool on a repo, see `skills/vibe-handoff/SKILL.md`. For this repo's own handoff see `HANDOFF.md`.
