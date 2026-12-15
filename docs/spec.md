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
3. Among candidates within a quality margin of the best, prefer `subscription` over `pay-per-call`.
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
