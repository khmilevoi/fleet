# Benchmark research log

`data/benchmarks.json` is the seed that `fleet bench refresh` installs when no other file is
given. Every score in it was read on the page listed here on 2026-12-15; none comes from memory.
A score without its own `date` takes its source's `fetched` date (the page showed no update date).

## Pages used

| Source id | Page | Page date | Classes | Leader (top row, normalization reference) |
| --- | --- | --- | --- | --- |
| `vals-terminal-bench-4.1` | https://www.vals.ai/benchmarks/terminal-bench-4-1 | updated 2026-12-12 | implement, debug | GPT-6.3 Astra 71.72 |
| `snorkel-terminal-bench-4.1` | https://snorkel.ai/leaderboard/terminal-bench/ (heading and version selector: 4.1) | blog post 2026-11-09, no update date | implement, debug | Copilot Fusion (GitHub Copilot, effort max) 71.2 |
| `arena-webdev` | https://arena.ai/leaderboard/webdev | 2026-12-13 | ui | GPT-6.3 Astra (Max) 1951 |
| `arena-text` | https://arena.ai/leaderboard/text | 2026-11-22 | plan, research, docs, review | Gemini 4 Carbon (High) 1527 |
| `arena-creative-writing` | https://arena.ai/leaderboard/text/creative-writing | 2026-11-22 | docs | Claude Fable 5.2 (Max) 1525 |
| `arena-search` | https://arena.ai/leaderboard/search | 2026-11-20 | research | Amazon-Web-Search-Agent 1266 |
| `aa-intelligence-index` | https://artificialanalysis.ai/leaderboards/models | none shown | plan, research, docs, review | Claude Fable 5.2 Max, Default Fallback 65 |
| `arena-text-to-image` | https://arena.ai/leaderboard/text-to-image | 2026-12-08 | image.generate | GPT-Image-2.5 Sunburst 1429 |
| `aa-text-to-image` | https://artificialanalysis.ai/image/leaderboard/text-to-image | none shown | image.generate | GPT Image 2.6 Sunburst (max) 1264 |
| `arena-image-edit` | https://arena.ai/leaderboard/image-edit | 2026-12-08 | image.edit | GPT-Image-2.5 Sunburst 1518 |
| `aa-image-editing` | https://artificialanalysis.ai/image/leaderboard/editing | none shown | image.edit | MAI-Image-2.7 1218 |

Each source's `leader` is the board's real top row read on the page, whether or not it maps to a
model fleet can use; scores are normalized against it, so a board read only in part does not make
its best recorded row look like 100%. `fleet bench validate` warns on a source without `leader`
and fails when a recorded score beats it.

Scores were recorded under the leaderboard's own model name; `aliases` maps each name to an
Orca model id (or to an image-model id such as `gpt-image-2`). Effort suffixes in the names
(`(Max)`, `(xHigh)`) are kept: the score was measured at that effort.

## Cross-check 2026-12-15

An independent research run the same day (no access to this file or the seed; its output is kept
outside the repository) recorded 35 scores that overlap this seed: all 35 matched exactly.
Changes made from it, each re-read on the live page on 2026-12-15:

- `leader` added to every source (see the table). Before, normalization used the best recorded
  row, which was wrong where the top row was missing: Arena Text (Gemini 4 Carbon (High) 1527,
  not Claude Opus 5.5 (High) 1507), AA Image Editing (MAI-Image-2.7 1218, not GPT Image 2.6
  Sunburst (max) 1212) and Snorkel (Copilot Fusion 71.2, not GPT-6.3 Astra (Codex) 68.2).
- New rows: Arena Text Gemini 4 Carbon (High) 1527; Arena Image Edit GPT-Image-2 (Medium) 1461
  (rank 6); AA Image Editing MAI-Image-2.7 1218 and GPT Image 2 (high) 1145 (rank 16).
  `gpt-image-2` now has image.edit scores.
- New sources: Arena Creative Writing (docs; 6 rows) and Arena Search (research; 6 rows below
  the leader, none for Fable 5.2, Sonnet 5.5 or any Gemini 4).
- Not taken: SWE-bench Verified (saturated, see below) and BrowseComp from
  https://www.benchlm.ai/benchmarks/browsecomp (an aggregator of lab self-reported scores).
- The independent run's 404 on `snorkel.ai/leaderboard/terminal-bench-4-1/` is a different URL;
  ours (`/leaderboard/terminal-bench/`) shows Terminal-Bench 4.1.

## Considered and left out

- SWE-bench Verified (https://www.vals.ai/benchmarks/swebench, archived 2026-09-01; also
  https://www.llm-stats.com/benchmarks/swe-bench-verified): saturated, no rows for current
  models; its two old rows would distort per-source normalization.
- https://www.swebench.com/ and https://www.tbench.ai/leaderboard: tables render through
  JavaScript, no rows readable.
- https://labs.scale.com/leaderboard/swe_bench_pro_public: loaded, but its newest rows are
  older model generations.
- https://artificialanalysis.ai/models/capabilities/coding: chart values not readable.
- Arena WebDev, Text, Creative Writing and Search show only their top 15 rows without "View
  all"; models outside them (Sonnet 5.5, Haiku 5.5, Gemini 4 Hydrogen on Text, every GPT-6.x on
  Text and Creative Writing, Fable 5.2 on Search, etc.) have gaps there.
- Arena Text rows for Gemini 4 Argon (High) and Gemini 4 Neon (xHigh) (the independent run read
  1520 and 1512) were not re-read and are not stored; no fleet resource offers those models.

## Gaps

- `mechanical`: no leaderboard measures cost-efficient routine work; routing falls back to
  each agent's default model. Pin a cheap model in config if wanted.
- `sprite.pixel`, `sprite.animate`: no public pixel-art leaderboard found; the default
  preference order (pixellab, then retrodiffusion) applies.
- Imagen appears on no image leaderboard read.

# Subscription value research log

`data/plans.json` is the seed that `fleet plans refresh` installs when no other file is given.
Pages were read on 2026-12-15 by research agents; each entry's `date` is the page's own date.

## Pages used

| Page | Page date | Entries |
| --- | --- | --- |
| https://noticias.ai/chatgpt-pro-200-gpt-6-3-astra-valor-limite-api-semianalysis/ | 2026-12-14 | chatgpt-pro on gpt-6.3-astra ($10 474), gpt-6.2-astra ($3 538), gpt-6.2-sol ($4 484, after the 2026-11-26 billing fix; $5 980 before); google-ai-ultra on gemini-4-neon ($10 436); claude-ultra on claude-opus-5-5 ($11 726), claude-fable-5-2 ($2 460) |
| https://www.ithome.com/1/036/497.htm | 2026-12-03 | google-ai-ultra on gemini-4-carbon ($3 477) |

Added 2026-12-15 from the cross-check, each page re-read that day. Every row is per model, so
routing uses it only for that model (none is a current Claude model):

| Page | Page date | Entries |
| --- | --- | --- |
| https://ml0x.com/research/claude-max-vs-api-cost.html | undated; measured 2026-07-29..08-28, prices verified 2026-08-28 | claude-max-20x on claude-opus-5 ($26 187) and claude-sonnet-5 ($10 475, a repricing of the same traffic); one seat's observed traffic, not a ceiling. The page also sells the author's products. |
| https://botfarm.run/blog/claude-max-true-price/ | 2026-03-20 | claude-max-20x ($4 730) and claude-max-5x ($2 250) on claude-opus-4-6; lower-bound ceilings: weekly estimates (~$1 100, ~$523) x 4.3 |
| https://newsletter.semianalysis.com/p/anthropic-subscriptions-offer-5x | 2026-10-05 | chatgpt-pro on gpt-6-astra ($2 897; the text says "equivalent OAI plan" to Claude's $200 one). Primary page, free part only. |

Every figure in the first table is SemiAnalysis's, reported by these pages; only reposts were
readable for the December posts. Its own posts
(https://x.com/SemiAnalysis_/status/2128294227326926985, 2026-12-03, and
https://x.com/SemiAnalysis_/status/2132309660434571639, 2026-12-14) could not be read (x.com
402, xcancel 451); its method article https://newsletter.semianalysis.com/p/anthropic-subscriptions-offer-5x
(2026-10-05) is paywalled and was read only in part. Corroborating pages with the same figures:
https://en.kocpc.com.tw/archives/29242 (2026-12-14), https://worldattention.com/stories/semianalysis-ai-subscription-value-analysis-december-2026-a16ee6b608
(2026-12-03).

Method, as those pages state it: one token type at a time, measuring how far the plan's usage
meter moves (about ±5%); monthly capacity bounded by the weekly limit with the weekly quota fully
used; dollars at API list price for a typical agentic-coding token mix; cache reads free when the
meter does not move after 500M tokens; effort not stated. These are ceilings, not observed use.

Claude plans on https://claude.com/pricing (read 2026-12-15, undated): Pro $20/month billed
monthly ($17 annual), Max $100 ("5x Pro usage" per 5 hours and per week), Ultra $200 ("10x Pro
usage every week", no 5-hour limit; its button links to `plan=max_20x`). No plan is named
"Max 20x" there. Plan ids in `plans.json`: `claude-max-5x` (Max $100), `claude-ultra` (Ultra
$200), and `claude-max-20x` for measurements that name "Max 20x" ($200; older pages). Whether
Ultra simply renamed Max 20x is unconfirmed, so those rows keep the name the source used.

The user's plan is Max 5x (`claude auth status`: `planTier: max_5x`), set as
`resources.claude.tier = "claude-max-5x"` in `~/.agents/fleet/config.toml`.

Prices: the SemiAnalysis-based pages give $200 for all three plans (noticias.ai also gives €219.99 for Google AI
Ultra; whichmodelhq lists $199.99). The seed uses $200.

Model ids: `gemini-4-neon` and `gemini-4-carbon` are guesses at the Orca ids; Orca lists only
`gemini-4-hydrogen` for Antigravity on this machine, so those two entries do not affect routing
until Antigravity offers those models.

## Considered and left out

- https://wokey.ai/codex-usage-limits and https://wokey.ai/coding-plan-comparison (updated
  2026-12-14): observed traffic priced at API rates including cache reads and writes, per plan
  (for example Claude Ultra about $1 974/week, ChatGPT Pro about $919/week), but **no model per
  plan**, so they do not fit the per-model format. Worth a model-agnostic field later.
- https://whichmodelhq.com/guides/plan-multiples-compared (2026-12-14): medians per plan, no
  model; partly attributed to Wokey.
- https://github.com/openai/codex/issues/67942 (2026-12-14): one user's account (≈$4 800/month
  on GPT-6.3 at a credit-weighted token mix); a single anecdote.
- https://finopsllm.com/research/codex-usage-limits-chatgpt-pro (2026-10-10): Plus measured,
  Pro tiers projected (×5/×20), not measured; older model generation.
- https://voyager.so/blog/is-chatgpt-pro-worth-it (2026-10-20): no own measurements.
- FourWeekMBA (403), officechai.com (522), redes-sociales.com (seen in a search snippet only).

## Gaps

- **Max 5x on current models: none found.** No page read gives a Max 5x ($100) dollar figure
  per model for claude-opus-5-5, claude-fable-5-2 or claude-sonnet-5-5. What exists: plan-wide
  observed-traffic medians with no model split (https://wokey.ai/coding-plan-comparison, data
  2026-12-14: Claude Max about $785/week, n=10; https://whichmodelhq.com/guides/plan-multiples-compared,
  2026-12-14: $844/week median, n=14, the same Wokey series), one user's Max 5x logs on Opus 5 /
  Sonnet 5 (https://finopsllm.com/research/claude-max-vs-chatgpt-pro-codex-200, updated
  2026-10-10: $1 461 for the week of 2026-09-04, mixed models), and a multiple without dollars
  (whichmodelhq: "Pro, Max and Ultra all measure 57–59× on Opus 5.5", SemiAnalysis ceiling).
  None fits the per-model format, so the Max 5x tier changes no route yet.
- No per-model measurement for ChatGPT Plus, Claude Pro, Google AI Pro or Antigravity base.
- Codex and Antigravity plan tiers on this machine are unknown; `resources.codex.tier` and
  `resources.antigravity.tier` stay unset.
- Methods differ: SemiAnalysis ceilings run about 2–3x above observed-traffic figures (Wokey).
  Compare multipliers only within one source and method.
