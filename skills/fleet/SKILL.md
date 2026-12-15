---
name: fleet
description: Use when work should go to the best available AI subscription or API key — to see which agents and API keys this machine has (detect), which model fits a task class such as implement, review, ui, image.generate or sprite.pixel (route), to start that work as a nested Orca worker (run), or to run a command with one provider's API key injected (exec). Also for refreshing the benchmark scores routing uses.
argument-hint: "[detect | route [--class <c>] | run --class <c> --title <t> --prompt-file <f> | grill --input <f> | plans | exec --with <res> -- <cmd> | bench refresh]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/fleet.js" *)
---

# fleet

`fleet` is a CLI. **All decisions live in the CLI: call it, read its output, act on it.** Never
rank models, pick a provider or read API keys yourself.

The CLI is `node "${CLAUDE_PLUGIN_ROOT}/bin/fleet.js"` in Claude Code. Where that variable is not
substituted (Codex, Antigravity), the CLI is `bin/fleet.js` two folders above this `SKILL.md`
(the plugin root): run `node "<plugin root>/bin/fleet.js"`. Below, `fleet` stands for whichever
applies.

If the user typed `/fleet <args>`, run `fleet $ARGUMENTS` and show the output. With no arguments,
run `fleet route` and summarise the first candidate per class.

## Commands

| Need | Command |
| --- | --- |
| What can this machine use? Refresh after installing/logging in to an agent or adding a key | `fleet detect` (`--offline` skips the API liveness calls) |
| Which resource for a task class (or a project role)? | `fleet route --class <class>` — omit `--class` for every class |
| Start the work on the best candidate as a nested Orca worker | `fleet run --class <class> --title "<title>" --prompt-file <file> [--project <dir>] [--out <dir>]` |
| Preview what `run` would start | add `--dry-run` |
| Grill an idea, spec or code with reviewers from several vendors | `fleet grill --input <file> [--class <c>]` shows the panel and budget; show them to the user and add `--yes` only after they agree |
| Run a command that needs a provider key | `fleet exec --with <resource>[,<resource>] -- <command> [args...]` |
| Compare what each subscription plan is worth at API prices | `fleet plans [--model <id>]`; install a plans file with `fleet plans refresh --from <file>` |
| Install a new benchmarks file | `fleet bench refresh --from <file>`; check one with `fleet bench validate --file <file>` |

Classes: `plan`, `implement`, `review`, `debug`, `ui`, `research`, `docs`, `mechanical`,
`image.generate`, `image.edit`, `sprite.pixel`, `sprite.animate`, plus any a project adds.
Resources: `claude`, `codex`, `antigravity` (agents via Orca), `openai`, `runware`, `replicate`,
`pixellab`, `retrodiffusion` (APIs with keys).

## Rules

- `fleet run` exits **3** outside an Orca session: then do the work with your own subagents or
  tell the user. It never retries a start; if it fails, report the error and do not run it again
  on your own.
- `fleet grill --yes` starts one coordinator worker and returns; the coordinator runs
  `fleet grill step` itself. Never run `grill step` from the user's chat. Results land in
  `<project>/.agents/fleet/grill/<slug>/report.md`.
- Write the task prompt to a file first; `run` prepends routing notes (API resource, output
  folder for media classes) and hands the file to the worker.
- Keys live only in `~/.agents/fleet/secrets.env`. Never read, print, copy or pass that file or
  any key; use `fleet exec`, which injects only the named resources' keys into one command.
- `route` and `run` need an inventory: if they say so, run `fleet detect` first.
- Overrides belong in config, not in your choices: `~/.agents/fleet/config.toml` (global) and
  `<project>/.agents/fleet.toml` (`[routes."<class>"] pin = [...]`, `[deny] models = [...]`,
  `[roles] <role> = "<class>"`). The user's plan per subscription is `[resources.<id>] tier =
  "<plan id from fleet plans>"`; routing uses it to break ties on subscription value.

## Refreshing benchmarks (research step)

When asked to refresh benchmark scores: read current public leaderboards per class (sources in
the fleet repo's `data/RESEARCH.md`), record only numbers you read on a page, each with its
source URL and date — leave gaps empty, never estimate. Write a file in the `data/benchmarks.json`
format (`sources` with each board's top row as `leader: { name, score }`, `aliases`, `scores`), then run `fleet bench refresh --from <file>` and add the
unmapped names it lists to `aliases`, mapping each to an Orca model id from `fleet detect --json`.

Subscription value works the same way: public measurements of a plan's limit at API prices,
per plan and model, with `source`, `date` and the `method` the page states, in the
`data/plans.json` format; install with `fleet plans refresh --from <file>`.
