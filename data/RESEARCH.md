# Benchmark research log

`data/benchmarks.json` is the seed that `fleet bench refresh` installs when no other file is
given. Every score in it was read on the page listed here on 2026-12-15; none comes from memory.
A score without its own `date` takes its source's `fetched` date (the page showed no update date).

## Pages used

| Source id | Page | Page date | Classes |
| --- | --- | --- | --- |
| `vals-terminal-bench-4.1` | https://www.vals.ai/benchmarks/terminal-bench-4-1 | updated 2026-12-12 | implement, debug |
| `snorkel-terminal-bench-4.1` | https://snorkel.ai/leaderboard/terminal-bench/ | blog post 2026-11-09, no update date | implement, debug |
| `arena-webdev` | https://arena.ai/leaderboard/webdev | updated 2026-12-13 | ui |
| `arena-text` | https://arena.ai/leaderboard/text | updated 2026-11-22 | plan, research, docs, review |
| `aa-intelligence-index` | https://artificialanalysis.ai/leaderboards/models | none shown | plan, research, docs, review |
| `arena-text-to-image` | https://arena.ai/leaderboard/text-to-image | updated 2026-12-08 | image.generate |
| `aa-text-to-image` | https://artificialanalysis.ai/image/leaderboard/text-to-image | none shown | image.generate |
| `arena-image-edit` | https://arena.ai/leaderboard/image-edit | updated 2026-12-08 | image.edit |
| `aa-image-editing` | https://artificialanalysis.ai/image/leaderboard/editing | none shown | image.edit |

Scores were recorded under the leaderboard's own model name; `aliases` maps each name to an
Orca model id (or to an image-model id such as `gpt-image-2`). Effort suffixes in the names
(`(Max)`, `(xHigh)`) are kept: the score was measured at that effort.

## Considered and left out

- SWE-bench Verified (https://www.vals.ai/benchmarks/swebench, archived 2026-09-01; also
  https://www.llm-stats.com/benchmarks/swe-bench-verified): saturated, no rows for current
  models; its two old rows would distort per-source normalization.
- https://www.swebench.com/ and https://www.tbench.ai/leaderboard: tables render through
  JavaScript, no rows readable.
- https://labs.scale.com/leaderboard/swe_bench_pro_public: loaded, but its newest rows are
  older model generations.
- https://artificialanalysis.ai/models/capabilities/coding: chart values not readable.
- Arena WebDev and Arena Text show only their top rows without "View all"; models outside the
  top rows (Sonnet 5.5, Haiku 5.5, Gemini 4 Hydrogen on Text, etc.) have gaps there.

## Gaps

- `mechanical`: no leaderboard measures cost-efficient routine work; routing falls back to
  each agent's default model. Pin a cheap model in config if wanted.
- `sprite.pixel`, `sprite.animate`: no public pixel-art leaderboard found; the default
  preference order (pixellab, then retrodiffusion) applies.
- `image.edit`: `gpt-image-2` (fleet's default OpenAI image model) has no edit-board row.
- Imagen appears on no image leaderboard read.

# Subscription value research log

`data/plans.json` is the seed that `fleet plans refresh` installs when no other file is given.
Pages were read on 2026-12-15 by a research agent; each entry's `date` is the page's own date.

## Pages used

| Page | Page date | Entries |
| --- | --- | --- |
| https://noticias.ai/chatgpt-pro-200-gpt-6-3-astra-valor-limite-api-semianalysis/ | 2026-12-14 | chatgpt-pro on gpt-6.3-astra ($10 474), gpt-6.2-astra ($3 538), gpt-6.2-sol ($4 484, after the 2026-11-26 billing fix; $5 980 before); google-ai-ultra on gemini-4-neon ($10 436); claude-ultra on claude-opus-5-5 ($11 726), claude-fable-5-2 ($2 460) |
| https://www.ithome.com/1/036/497.htm | 2026-12-03 | google-ai-ultra on gemini-4-carbon ($3 477) |

Every figure is SemiAnalysis's, reported by these pages. Its own posts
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

Prices: the pages give $200 for all three plans (noticias.ai also gives €219.99 for Google AI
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

- No per-model measurement for ChatGPT Plus, Claude Pro/Max, Google AI Pro or Antigravity base.
- Methods differ: SemiAnalysis ceilings run about 2–3x above observed-traffic figures (Wokey).
  Compare multipliers only within one source and method.
