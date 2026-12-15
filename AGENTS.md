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
- `skills/fleet/SKILL.md`, `.claude-plugin/plugin.json` — the plugin. No routing logic in skill text.

## Style

CommonJS, two-space indent, no semicolons, no runtime dependencies. Small functions named by
behaviour. External effects (Orca, agent CLIs, HTTP, child spawn) are injectable for tests.

## Tests

`node --test` from the repo root. Tests are offline and use fake values only (write them as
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
when an agent wrote the change. Bump `package.json` and `.claude-plugin/plugin.json` versions
together (a test checks they match), and the `khmil-local` marketplace entry in MySkills.
