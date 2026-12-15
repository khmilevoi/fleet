# fleet

Use all your AI subscriptions and API keys from one place. `fleet` detects which agents
(Claude, Codex, Antigravity via Orca) and API providers (image,
sprite and model APIs) are available, ranks them per task class from public benchmarks,
and dispatches work: nested Orca sessions for subscriptions, key-injected processes for
pay-per-call APIs.

Status: design. See [docs/spec.md](docs/spec.md).

Secrets live outside any repository, in `~/.agents/fleet/secrets.env`.

License: MIT.
