# fleet

Use all your AI subscriptions and API keys from one place. `fleet` detects which agents
(Claude, Codex, Antigravity via Orca) and API providers (image,
sprite and model APIs) are available, ranks them per task class from public benchmarks,
and dispatches work: nested Orca sessions for subscriptions, key-injected processes for
pay-per-call APIs.

Status: v1 plus subscription value and grill mode. See [docs/spec.md](docs/spec.md).

## Requirements

- Node.js 20+ (no npm dependencies).
- Orca for agents: its CLI from `ORCA_CLI_COMMAND`, else `orca` on PATH.
- Agent CLIs for login checks: `claude`, `codex`, `agy`.
- Keys in `~/.agents/fleet/secrets.env` (`KEY=value` lines). Never in a repository.

## Usage

```sh
node bin/fleet.js detect                 # writes ~/.agents/fleet/inventory.json
node bin/fleet.js bench refresh          # installs data/benchmarks.json as the active scores
node bin/fleet.js route                  # every class; or: route --class implement
node bin/fleet.js run --class implement --title "Fix login" --prompt-file task.md --dry-run
node bin/fleet.js exec --with pixellab -- node scripts/make-sprite.js
```

`npm link` puts `fleet` on PATH.

| Command | Does |
| --- | --- |
| `detect [--offline] [--json]` | Agents from `orca agent installed` and `orca agent models`, a login check per agent CLI (`claude auth status --json`, `codex login status`, `agy login --status`), key presence plus one read-only call per API. Reports new and vanished models. |
| `bench refresh [--from <file>]` | Validates a benchmarks file (default: the shipped seed) and makes it active; lists leaderboard names missing from `aliases`. `bench validate [--file <f>]` only checks. |
| `plans [--model <id>] [--json]` | Subscription value: what each plan's limit is worth at API prices per model, with multiplier, source and date. `plans refresh [--from <file>]` installs a plans file (default: the seed `data/plans.json`); `plans validate [--file <f>]` only checks. |
| `route [--class <class\|role>] [--json]` | Ranked candidates per class with the reason for each place, and the excluded resources with why. |
| `run --class <c> --title <t> --prompt-file <f> [--project <dir>] [--out <dir>] [--dry-run]` | Starts one nested Orca worker (`orca orchestration worker-start --worktree current --keep-open`) on the first candidate. API candidates run on the `run.apiDriver` agent, told to use `fleet exec`. Exit code 3 outside Orca; never retries. |
| `grill --input <file> [--class <c>] [--rounds N] [--panel <refs>] [--author <ref>] [--dry-run] [--yes]` | Multi-vendor review loop: reviewers from vendors other than the author's critique, the author revises, until no blocker/major finding, a repeat, an unchanged version or the round ceiling (default 3). Shows the budget; starts only with `--yes`, as one nested coordinator worker. Log in `<project>/.agents/fleet/grill/<slug>/`. Exit 3 outside Orca. |
| `inventory [--json]` | The last detect result, without detecting again. |
| `bench show [--json]` | Benchmark sources, dates, coverage per class, stale scores. |
| `config [show] [--json]` | Defaults and each config file (path, text, parsed data, errors). `config validate --file <f>` checks a file; `config write --scope <global\|project> --from <f>` validates, keeps `<file>.bak`, then writes. |
| `work [--json]` | `fleet run` specs in `runs/` and the project's grill logs. |
| `exec --with <res>[,<res>] -- <cmd...>` | Runs the command with only those resources' keys in its environment; every other known key is stripped. |

Files live in `FLEET_HOME` (default `~/.agents/fleet`): `config.toml`, `secrets.env`,
`inventory.json`, `benchmarks.json`, `plans.json`, `runs/` (worker specs).

### Routing

1. Keep resources that have the class capability and are available (installed and logged in, or
   key present and not rejected).
2. Score each model by its benchmark results for the class, each normalized to the leader of its
   leaderboard (the source's recorded `leader`, else its best recorded score) and averaged. Scores older than `routing.maxAgeDays` are ignored.
3. Within `routing.margin` (default 0.05) of the best, subscriptions go before pay-per-call.
   Among those subscriptions, a measured higher plan multiplier goes first: set your plan as
   `resources.<id>.tier` (a `plan` id from `fleet plans`, e.g. `claude-ultra`). No data, no change.
   Unscored candidates follow, in the class's `preference` order.
4. `deny` and `pin` overrides apply, global config first, then project.

### Config

```toml
# ~/.agents/fleet/config.toml or <project>/.agents/fleet.toml
classes = ["shader"]                 # project classes add to the built-in ones

[routing]
margin = 0.05
maxAgeDays = 365

[roles]                              # project agent roles -> classes (route/run accept roles)
architecture-reviewer = "review"

[routes."sprite.pixel"]
pin = ["pixellab"]                   # resource, resource/model or resource/model@effort

[deny]
resources = ["replicate"]
models = ["claude/claude-haiku-5-5"]

[resources.claude]
tier = "claude-ultra"                # your plan; matches a plan id in plans.json

[grill]
rounds = 3                           # default; maxRounds = 5 is the hard ceiling
reviewers = 2                        # per round, at most 2
# panel = ["codex", "antigravity"]   # reviewer refs; author = "claude/claude-opus-5-5"

[resources.runware]
models = ["seedream-5.5"]            # models an API resource is offered with
```

## Install the plugin

The repository is its own plugin marketplace (`fleet`) for Claude Code and Codex. Install from
GitHub, not from a local checkout:

### Claude Code

```sh
claude plugin marketplace add khmilevoi/fleet
claude plugin install fleet@fleet
```

### Codex

```sh
codex plugin marketplace add khmilevoi/fleet --ref main
codex plugin add fleet@fleet
```

Start a new Codex thread afterwards so it discovers the skill.

### Antigravity

`agy plugin install` takes a directory: install from a clone of this repository, or import the
Claude Code install with `agy plugin import claude`.

### Orca panel

```sh
orca plugin install khmilevoi/fleet
```

Orca installs the newest `vX.Y.Z` tag and asks once for approval: the plugin runs a worker
(Node, with your account's access to this machine) and reads your workspaces
(`workspace:read`) to find the focused project. Re-run the command with the `--approve
<fingerprint>` it prints. Then open the **fleet** panel in the right sidebar.

The panel calls the `bin/fleet.js` of its own install with `--json`, so panel and CLI always
have the same version; Node 20+ must be on PATH. It shows:

- **Inventory** — agents (installed, login, models, default) and APIs (key present/missing,
  liveness). Never a key value; the plugin never reads `secrets.env`.
- **Routes** — candidates per class with the reason for each place, and the excluded ones.
- **Benchmarks** — sources with dates, coverage per class, stale scores. **Plans** — the
  `fleet plans` table.
- **Work** — `fleet run` specs in `runs/` and the focused project's grill logs.
- **Config** — defaults, global `config.toml` and the project's `.agents/fleet.toml`. Edit
  either file (with snippets for pin, deny, tier, margin, roles): **Check** parses it with
  fleet's TOML reader and shows the diff; **Save** runs `fleet config write`, which validates
  again and keeps `<file>.bak`.

Buttons run `detect`, `detect --offline`, `route`, `bench validate` and `plans validate`.
Nothing in the panel starts workers or spends limits: no `run`, `grill` or `exec`.
If the panel shows "stopped responding and was suspended", the cause is in Orca; see
`docs/orca-panel-freeze.md`. Updates: `orca plugin update --all`. Plugin tests: `orca plugin test .` and
`orca plugin check .` from the repository root.

The Claude Code plugin has one skill, `fleet` (`/fleet <args>` in Claude Code), which only calls the CLI.
Updates: `claude plugin marketplace update fleet`, `codex plugin marketplace upgrade fleet`.

## Tests

```sh
npm test                 # the CLI
orca plugin test .       # the Orca panel and worker, and the CLI tests
```

All tests are offline: Orca, login checks and HTTP are injected.

License: MIT.
