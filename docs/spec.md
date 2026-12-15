# fleet — v1 specification

Status: v1 implemented, 2026-12-15; subscription value (0.2.0) and grill mode (0.3.0) the same day; the Orca panel (0.4.0); leader-based normalization (0.5.0); panel freeze mitigation (0.5.1, `docs/orca-panel-freeze.md`) (see "Open questions" for what was verified).

## Goal

Use every paid subscription and API key at once, from one place. `fleet` knows which
AI resources this machine can use, ranks them per kind of task from public benchmarks,
and starts the work on the best available one: a nested Orca session for subscription
agents, or a process with the right API key for pay-per-call providers.

## Non-goals (v1)

- Local evals on the user's own tasks (public benchmarks only).
- Quota tracking and automatic fallback on rate-limit errors (fallback order is manual).
- Integration with BMAD, Superpowers or any other workflow framework. Those get thin
  adapter plugins later; the core never references them (see [Adapters](#adapters)).
- Changing how existing projects load their own keys.
- Nothing planned is outstanding: [subscription value](#subscription-value) is implemented
  since 0.2.0, [grill mode](#grill-mode) since 0.3.0.

## Concepts

**Resource.** Anything that does AI work. Two kinds, one model:

| Field | Meaning |
| --- | --- |
| `id` | `claude`, `codex`, `antigravity`, `pixellab`, `openai`, `runware`, `replicate`, `retrodiffusion` |
| `kind` | `agent` (driven through Orca) or `api` (called by a process with a key) |
| `billing` | `subscription` (flat price, limits) or `pay-per-call` |
| `models` | model ids the resource accepts |
| `capabilities` | task classes it can serve, per model |
| `secrets` | env var names it needs (api kind only) |
| `tier` | plan name, set by hand when it cannot be detected (e.g. Antigravity base) |

A subscription agent may also cover non-text work: Codex generates images on the
subscription. Capabilities, not kind, decide what a resource can do.

**Task class.** A fixed vocabulary that routing keys on:

- Text/code: `plan`, `implement`, `review`, `debug`, `ui`, `research`, `docs`, `mechanical`.
- Media: `image.generate`, `image.edit`, `sprite.pixel`, `sprite.animate`.

Projects may add classes in their own config.

**Route.** For each class, an ordered list of candidates `resource/model[@effort]`.

## Routing rule

1. Keep candidates that have the capability and are available (detected, logged in / key present).
2. Rank by benchmark score for the class: each score is a ratio to its leaderboard's leader
   (`sources[].leader`, the board's real top row read on the page; else the best recorded score;
   inverted for `lowerIsBetter`), averaged over the class's sources.
3. Among candidates within a quality margin of the best, prefer `subscription` over `pay-per-call`;
   among those subscriptions, prefer the higher [subscription value](#subscription-value) for the
   user's plan and the model, where measured.
4. Apply config overrides (pin, deny, reorder) — global first, then project.

Example defaults: `image.generate` → codex (subscription) → openai → runware/replicate;
`sprite.pixel` → pixellab → retrodiffusion.

## Commands

| Command | Does |
| --- | --- |
| `fleet detect` | Builds `inventory.json`: agents from `orca agent installed` + `orca agent models --agent <id>`, login check per agent, key presence + a cheap liveness call per API. Reports new or vanished models. Capabilities that cannot be read from a model list (Codex image generation, Antigravity images) are confirmed by a probe run, not assumed. |
| `fleet bench refresh` | A research agent gathers current public leaderboards per class, writes `benchmarks.json` (score, source URL, date, and per source the `leader` `{ name, score }` — the board's top row). Uses `aliases` to map leaderboard names to Orca model ids; unmapped names are listed for the user. Validation warns on a source without `leader` and fails when a recorded score beats its leader. |
| `fleet route [--class <c>]` | Prints the resolved route(s) and why each candidate is where it is. |
| `fleet run --class <c> --title <t> --prompt-file <f> [--project <dir>]` | Resolves the route and starts a nested Orca worker of the current chat on the first candidate (generalised `orca_worker_session.py`). Image classes on an agent run as a worker told to save output to a given path. |
| `fleet exec --with <res>[,<res>] -- <cmd...>` | Runs a command with the named resources' secrets injected into its environment only. |
| `fleet plans [--model <id>]` | Subscription value table; `plans refresh` / `plans validate`. See [Subscription value](#subscription-value). |
| `fleet grill --input <file> …` | Multi-vendor review loop through nested Orca workers. See [Grill mode](#grill-mode). |
| `fleet inventory [--json]` | The stored `inventory.json` (null when none), without detecting again. |
| `fleet bench show [--json]` | Active benchmarks file: each source with date and score/stale counts, coverage per class (models, scores, stale, sources), classes with no scores. |
| `fleet config [show] [--json]` | The defaults and each config file (path, exists, text, parsed data, errors, warnings). Runs before the config is loaded, so a file that does not parse is shown, not fatal. |
| `fleet config validate --file <f>` / `config write --scope <global\|project> --from <f>` | Parse with fleet's TOML reader and check the shape of `routing`, `roles`, `routes.<c>.pin/deny`, `deny`, `resources.<id>.tier/models`, `grill`, `classes` (errors reject; unknown names warn). `write` validates, copies the old file to `<file>.bak`, then writes with LF. |
| `fleet work [--json]` | `fleet run` specs in `runs/` (name, time, class, route from the spec's first line) and grill logs under `<project>/.agents/fleet/grill/` (phase, round, stop reason). |

## Files

```
~/.agents/fleet/
  config.toml        # global: tiers, preferences, overrides, aliases
  secrets.env        # all API keys; user-only ACL; never in a repo
  inventory.json     # written by detect
  benchmarks.json    # written by bench refresh
  plans.json         # written by plans refresh
<project>/.agents/fleet.toml   # project overrides, extra classes, role → class map
```

Config layering: built-in defaults < global `config.toml` < project `fleet.toml`.

Project config example:

```toml
[roles]                        # project agent roles → task classes
architecture-reviewer = "review"
code-quality-reviewer = "review"

[routes."sprite.pixel"]
pin = ["pixellab"]

[deny]
models = ["claude/haiku-4-5"]
```

Secrets file: `KEY=value` lines, grouped by resource comments. `fleet` reads it; it is
never copied into project `.env` files.

## Packaging

- Core: Node.js CLI (CommonJS, `node:test`), no runtime dependencies beyond Node where possible.
- Claude Code: plugin in the `khmil-local` marketplace (MySkills, as a submodule) with a
  `fleet` skill and `/fleet` commands.
- Codex, Antigravity: the same skill, delivered by MySkills `sync-skills.js`.
- Agents only call the CLI; no routing logic lives in skill text.
- Orca: `orca-plugin.json` at the repository root (Orca installs plugins from a repository root,
  not a subfolder), code in `orca-plugin/`: a sidebar panel and a worker that calls the bundled
  `bin/fleet.js` with `--json`. Read-only views plus `detect`, `route`, `bench validate`,
  `plans validate` and config editing through `fleet config write`; never `run`, `grill` or
  `exec`, and it never reads `secrets.env`. Its version is fleet's version; releases are tagged
  `vX.Y.Z`.

## Adapters

A framework (BMAD, Superpowers, …) integrates through a separate plugin that maps its
agents/steps to task classes and calls `fleet run`. The dependency points one way:
adapter → core. Removing an adapter leaves the core untouched.

## Subscription value

Implemented 2026-12-15 (`src/plans.js`, tie-break in `src/route.js`).

**Idea.** A subscription's limit is worth a certain amount at API prices, and the amount differs
by plan and by model. Public measurements of "how much API spend fits in one month of plan X on
model Y" let routing pick, at equal quality, the subscription with the most headroom.

**File.** `~/.agents/fleet/plans.json`, seed in `data/plans.json` (pages and gaps in
`data/RESEARCH.md`). `fleet plans refresh [--from <file>]` validates and installs a file (default:
the seed); `fleet plans validate [--file <file>]` only checks.

```json
{
  "version": 1,
  "plans": [
    {
      "plan": "chatgpt-pro",
      "provider": "openai",
      "resource": "codex",
      "price_month_usd": 200,
      "model": "gpt-6.3-astra",
      "api_equivalent_usd": 10474,
      "multiplier": 52.4,
      "source": "https://…",
      "date": "YYYY-MM-DD",
      "method": "how the figure was measured: token counts × list price, window length, effort"
    }
  ]
}
```

Validation: every field required; `multiplier` must equal `api_equivalent_usd / price_month_usd`
within 0.05 (stored rounded, so a reader can check it); `source` a URL; `date` the page's date;
no duplicate (resource, plan, model, source). Same rules as benchmarks: only figures read on a
public page, gaps left out, entries older than `routing.maxAgeDays` ignored by routing.

**Use.**

- Routing rule, step 3 tie-break: subscription candidates within the quality margin of the best
  count as tied. Among them, those with a fresh measurement for the user's plan
  (`resources.<id>.tier`, which must equal the `plan` id, e.g. `tier = "claude-ultra"`) and the
  candidate's model swap places so the higher `multiplier` comes first. Candidates without data
  keep their places; with fewer than two measured candidates nothing moves. The candidate notes
  show `plan <tier>: x<multiplier> API value on <model> (<date>)` and, for a candidate moved up,
  whom it passed. Pins still apply after this.
- `fleet plans [--model <id>] [--json]`: a table of plans, models, price, API equivalent and
  multiplier, with date and source, sorted by multiplier (stale rows marked).

**Open questions.** Measurements use different methods (SemiAnalysis's full-quota ceilings run
2–3x above observed-traffic figures such as Wokey's); compare multipliers within one method only.
Limits change without notice. Whether a measured plan maps to the user's real tier is the user's
call (`tier` is set by hand). Per-plan figures without a model (Wokey, whichmodelhq) are not
stored yet: the format has no model-agnostic row.

## Grill mode

Implemented 2026-12-15 in 0.3.0 (`src/grill.js`). Each open question of the design was resolved
with the most conservative option; the choices are under "Decisions" below.

**Idea.** An idea, spec or piece of code goes round a panel of different agents and models,
**from at least two vendors**, until the critics stop finding anything material. Different
vendors catch different blind spots.

```
fleet grill --input <file> [--class <c>] [--rounds N] [--panel <ref>,<ref>,...] [--author <ref>]
            [--project <dir>] [--dry-run] [--yes]
fleet grill step --dir <log dir>        # run by the grill coordinator only
```

`--class` defaults to `docs`; only text classes are accepted.

**Start.** `fleet grill` prints the author, the reviewer pool, the reviewers per round and the
budget (`rounds × (reviewers + 1 author) + 1 coordinator` agent sessions). `--dry-run` stops
there with exit 0 and works outside Orca; without `--yes` it exits 1 and starts nothing. With
`--yes` it exits 3 outside Orca; otherwise it creates the log directory and starts one nested
Orca worker, the grill coordinator (`grill.coordinator`, default the first agent of
`fleet route --class mechanical`), through the same start path as `fleet run`. The user's chat
does nothing more.

**Round.**

1. One or two reviewers (`grill.reviewers`, default 2, capped at 2 and at the pool size), each a
   nested worker of the coordinator, read the current version and write
   `round-<N>/review-<k>.json`: `{ "findings": [{ "id", "severity", "title", "rationale",
   "new_argument" }] }`. The prompt carries a severity rubric (`blocker`, `major`, `minor`; the
   lower level when unsure) and every earlier finding with its status. New ids are
   `<round>.<reviewer>.<i>`; an earlier finding is raised again only under its id with a
   `new_argument`.
2. The author, from a vendor other than every reviewer, writes the full revised document to
   `v<N>.<ext>` and a decision per finding (`accepted`, or `rejected` with a reason) to
   `round-<N>/author.json`. It edits nothing else; the original input is never changed.
3. The round goes into `log.md`; `state.json` holds the machine-readable state (findings with
   status, history, workers started).

Log directory: `<project>/.agents/fleet/grill/<slug>/` (`<slug>` from the input's file name,
`-2`, `-3`, … when taken), holding `v0.<ext>` (copy of the input), `v<N>.<ext>`, `round-<N>/`,
`log.md`, `state.json`, the prompts and, at the end, `report.md` (open and rejected findings,
latest version path).

**Panel and roles.** By default the author is the first agent of `fleet route --class <c>` and
the reviewer pool is the best model of each other agent in `fleet route --class review` whose
vendor (`resources.<id>.vendor`) differs from the author's; so no round has author and reviewer
from the same vendor and the panel spans at least two. Reviewers rotate between rounds, distinct
vendors first. `--panel`/`--author` or config (`[grill] panel = [...]`, `author = "..."`,
`rounds = N`, `reviewers = N`, `coordinator = "..."`) override; a panel that shares the author's
vendor, or no other vendor available, is an error before anything starts.

**Stop.** Whichever comes first: `--rounds N` (default `grill.rounds` = 3; above
`grill.maxRounds` = 5 is refused); a round in which no reviewer reports a `blocker` or `major`;
a finding already accepted or rejected that comes back without a `new_argument`; a round whose
new version is identical to the previous one.

**Orchestration.** The coordinator loops: run `fleet grill step --dir <dir>`; on `WAIT` end its
turn and wait for the named workers' `worker_done` (no polling, no `orchestration check`); on
`DONE` send its own `worker_done` with the report; on a non-zero exit report failure. `step`
is a state machine (`review` → `reviewing` → `authoring` → next round or `done`): it starts the
next workers, never waits and never retries a failed start (the state becomes `failed`). Missing
or malformed reviewer/author output is an error that changes nothing. Exit code 3 outside Orca.

**Decisions** (the design's open questions, most conservative option each):

- Cost: the budget is always shown and `--yes` is required; reviewers per round capped at 2;
  rounds capped by `grill.maxRounds`. Subscription value is not used to choose the panel yet.
- "Material": a severity rubric in the reviewer prompt, reviewer-assigned. No judge model and no
  acceptance-share metric.
- Endless edits: rounds ceiling; finding ids carried across rounds with repeats detected;
  "rejected with reason" final; an unchanged version stops the run. No fuzzy minimum-diff
  threshold.
- Code inputs: the author only writes the next version file; it does not run tests, build or
  touch the worktree. A grill over code reviews text, not behaviour.
- Log: Markdown (`log.md`, `report.md`) and JSON (`state.json`, review and author files).

**Still open.** Subscription value for choosing the panel; a judge model for severity; running
tests for code inputs in a separate worktree; whether reviewers should see a diff instead of the
whole version after round 1. Not yet run end to end with real workers (tests are offline).

## Open questions

Verified while implementing v1 (2026-12-15):

- **Login status per agent CLI** — resolved. `claude auth status --json` (field `loggedIn`),
  `codex login status` (exit 0 = logged in), `agy login --status` (exit 0 signed in, 1 not).
  fleet keeps only yes/no/unknown, never the account details these print.
- **Orca agent catalogue** — `orca agent installed --json` lists `claude`, `codex`,
  `antigravity` and `opencode2` here; `opencode2` is not paid and is reported as ignored.
  `orca agent models --agent <id> --json` gives ids, the default and efforts; Claude's list
  includes bare aliases (`opus`, `sonnet`), which routing only uses if a benchmark maps to them.
  `worker-start` accepts `--effort`, so a pinned `@effort` reaches the worker.
- **API liveness** — one read-only call each, nothing generated: OpenAI `GET /v1/models`,
  Runware `POST /v1` `accountManagement/getDetails`, Replicate `GET /v1/account`, PixelLab
  `GET /v2/balance`, Retro Diffusion `GET /v2/inferences/credits` (`X-RD-Token`). All five
  answered 200 on this machine.
- **Public leaderboards** — v1 seed uses Terminal-Bench 4.1 (Vals, Snorkel) for
  implement/debug, Arena WebDev for ui, Arena Text and the Artificial Analysis Intelligence
  Index for plan/research/docs/review, Arena Creative Writing for docs, Arena Search for
  research, Arena and Artificial Analysis image boards for image.generate/image.edit
  (`data/RESEARCH.md`). SWE-bench Verified is saturated and BrowseComp aggregators are
  self-reported; both left out. Every source records its board's leader, so a partial read of a
  board does not inflate the models it did record.
  Staleness: scores older than `routing.maxAgeDays` (default 365) are ignored.

Still open:

- Whether Codex image generation works headless in an Orca worker, and where files land. v1
  takes the user's word that Codex draws on the subscription and scores it as `gpt-image-2`
  (`resources.codex.scoreAs`); which image model Codex really uses is unverified. No probe run
  exists yet.
- Whether Antigravity exposes image generation on the base tier (not assumed; no capability).
- No public leaderboard for `mechanical`, `sprite.pixel` or `sprite.animate`; those classes use
  default preference order or config pins.
- Which models Runware and Replicate should be offered with: none by default (unscored) until
  configured in `resources.<id>.models`.
- Leaderboards normalize differently (Elo vs. %); the ratio-to-leader normalization and the
  0.05 margin are a first guess to revisit after real use.
- Codex and Antigravity get the skill through MySkills `sync-skills.js`; not yet added to its
  config.
