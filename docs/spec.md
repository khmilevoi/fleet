# fleet — v1 specification

Status: v1 implemented, 2026-12-15 (see "Open questions" for what was verified).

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
- [Grill mode](#grill-mode-planned-v2): specified below, not implemented. [Subscription
  value](#subscription-value) is implemented since 0.2.0.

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
2. Rank by benchmark score for the class.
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
| `fleet bench refresh` | A research agent gathers current public leaderboards per class, writes `benchmarks.json` (score, source URL, date). Uses `aliases` to map leaderboard names to Orca model ids; unmapped names are listed for the user. |
| `fleet route [--class <c>]` | Prints the resolved route(s) and why each candidate is where it is. |
| `fleet run --class <c> --title <t> --prompt-file <f> [--project <dir>]` | Resolves the route and starts a nested Orca worker of the current chat on the first candidate (generalised `orca_worker_session.py`). Image classes on an agent run as a worker told to save output to a given path. |
| `fleet exec --with <res>[,<res>] -- <cmd...>` | Runs a command with the named resources' secrets injected into its environment only. |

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

## Grill mode (planned, v2)

Not implemented; design only.

**Idea.** An idea, spec or piece of code goes round a panel of different agents and models,
**from at least two vendors**, until the critics stop finding anything material. Different
vendors catch different blind spots.

```
fleet grill --input <file> [--class <c>] [--rounds N] [--panel <ref>,<ref>,...] [--project <dir>]
```

**Round.**

1. One or two reviewers (each a nested Orca worker, started like `fleet run`) read the current
   version and write a critique: a list of findings, each marked `blocker`, `major` or `minor`
   with a one-line rationale.
2. The author, a model other than the reviewers of that round, rewrites the input to answer the
   findings. It may reject a finding with a stated reason; rejections go in the log.
3. The round is appended to a log `<project>/.agents/fleet/grill/<slug>/log.md`. Each version is
   kept as `v<N>.<ext>`.

**Panel and roles.** By default the panel is taken from `fleet route --class <c>` (`review` for
critics; the input's class, such as `implement` or `docs`, for the author). fleet picks the
top candidates and enforces vendor diversity: no round has author and reviewer from the same
vendor, and the panel spans at least two vendors. `--panel` or the project config
(`[grill] panel = [...]`, `author = ...`, `rounds = ...`) override this. Reviewers rotate
between rounds.

**Stop.** Whichever comes first: `--rounds N` (default 3, hard ceiling in config); a round in
which no reviewer reports a `blocker` or `major` finding; or a repeat, where a finding already
answered or rejected comes back with no new argument. The final report lists open findings and
rejections for the user.

**Orchestration.** The grill coordinator does not run inside the user's chat. It is one nested
worker that starts the reviewer and author workers in turn and waits for their `worker_done`
notifications without polling, then reports one summary. Start failures are not retried, as in
`fleet run`. Exit code 3 outside Orca.

**Open questions.**

- Cost: each round runs 2–3 sessions on top models. It needs a budget (rounds × panel size)
  shown before the start and a confirmation, and later the subscription value data above for
  choosing the panel.
- How to measure "material": severity is set by the reviewer, so it is subjective. Options are
  a required severity rubric per class, a separate judge model that triages findings, or the
  share of findings the author accepts.
- How to avoid endless edits: the round ceiling; finding ids that carry across rounds, so a
  repeat is detectable; "rejected with reason" as a final state; a minimum diff, so a round that
  changes almost nothing stops the run; reviewers told to judge only the current diff after
  round 1.
- Code inputs: whether the author runs tests between rounds, and in which worktree.
- Whether the log should be machine-readable (JSON) as well as Markdown.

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
  Index for plan/research/docs/review, Arena and Artificial Analysis image boards for
  image.generate/image.edit (`data/RESEARCH.md`). SWE-bench Verified is saturated and left out.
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
