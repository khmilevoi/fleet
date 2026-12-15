# fleet — repository guidelines

`fleet` is a Node.js CLI plus a thin Claude Code plugin. The spec is `docs/spec.md`; keep it in
step with behaviour changes.

## Layout

- `bin/fleet.js` — entry point; `src/cli.js` parses arguments and dispatches.
- `src/config.js` — built-in defaults (resources, classes, preference) and layering
  (defaults < `~/.agents/fleet/config.toml` < `<project>/.agents/fleet.toml`); `src/toml.js` is
  a minimal TOML reader (no dependency).
- `src/secrets.js`, `src/exec.js` — `secrets.env` reader and key injection into one child.
- `src/detect.js`, `src/providers.js`, `src/orca.js`, `src/proc.js` — inventory: Orca agents,
  login checks, one read-only liveness call per API.
- `src/bench.js`, `src/route.js` — benchmarks file, normalization, routing rule, overrides.
- `src/plans.js` — subscription value (`plans.json`): validation, lookup, `fleet plans` table;
  `route.js` uses it as the tie-break among subscriptions within the margin.
- `src/run.js` — starts one nested Orca worker for a route.
- `src/grill.js` — grill mode: panel and budget (`planGrill`), log directory, the `grill step`
  state machine run by the coordinator worker; starts workers through `run.js`.
- `data/benchmarks.json` — seed scores; `data/plans.json` — seed plan measurements; `data/RESEARCH.md` — every page used and every gap.
- `src/configfile.js`, `src/views.js` — read-only views (`inventory`, `bench show`, `config`,
  `work`) and validated config writes (`config write` keeps `<file>.bak`) for the Orca panel.
- `skills/fleet/SKILL.md`, `.claude-plugin/plugin.json` — the plugin. No routing logic in skill text.
- `orca-plugin.json` (at the root: Orca installs from a repository root) and `orca-plugin/src/` —
  the Orca panel (`panel.tsx`, `views.tsx`, `config.tsx`) and its worker (`worker.ts`), which runs
  the bundled `bin/fleet.js` through `fleet.ts` only. TypeScript/TSX with no build step, per the
  Orca guide (`orca skills get orca-plugin-authoring`). The panel shows data and runs only the
  commands `fleet.ts` allows: never `run`, `grill`, `exec` or anything that reads `secrets.env`.
  Missing data means a new read-only `--json` CLI command with tests, not fleet logic in the plugin.

## Style

CommonJS, two-space indent, no semicolons, no runtime dependencies. Small functions named by
behaviour. External effects (Orca, agent CLIs, HTTP, child spawn) are injectable for tests.

## Tests

`npm test` (`node --test "tests/*.test.js"`) from the repo root. Plugin: `orca plugin test .`,
`orca plugin check .`, `orca plugin validate .` and `npx -p typescript tsc -p .` (`orca plugin
types .` writes the gitignored `.orca/types` first). Tests are offline and use fake values only (write them as
`<fake-...>`). A new behaviour gets a test first.

## Secrets

- Keys exist only in `~/.agents/fleet/secrets.env`. Never print, log, store (inventory, specs,
  tests) or commit a key value; detect stores only `present`/`missing` and a liveness status.
- Before every commit run `npm run scan` (`scripts/scan-secrets.js`, a `git grep` over staged
  and tracked files for key-like patterns); it must report clean.

## Benchmarks and plans

Only numbers read on a public page, each with URL and date; gaps stay empty. Update
`data/RESEARCH.md` with the pages used when a seed changes.

## Commits

Concise imperative English subject, body when useful, ending with a `Co-Authored-By` line
when an agent wrote the change. Bump the versions together (a test checks they match):
`package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`,
`.codex-plugin/plugin.json` and `orca-plugin.json`. Tag each release `vX.Y.Z` and push the tag:
`orca plugin install` takes the newest version tag.
