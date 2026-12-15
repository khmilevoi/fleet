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
