const fs = require('node:fs')
const path = require('node:path')

const SEED_FILE = path.join(__dirname, '..', 'data', 'benchmarks.json')
const DATE = /^\d{4}-\d{2}-\d{2}$/

function benchFile(home) {
  return path.join(home, 'benchmarks.json')
}

// Checks a benchmarks document. Returns { errors, warnings, unmapped }.
function validateBenchmarks(bench, classes) {
  const errors = []
  const warnings = []
  if (!bench || typeof bench !== 'object') return { errors: ['not a JSON object'], warnings, unmapped: [] }
  if (bench.version !== 1) errors.push('version must be 1')
  if (!Array.isArray(bench.sources)) errors.push('sources must be an array')
  if (!Array.isArray(bench.scores)) errors.push('scores must be an array')
  if (bench.aliases && typeof bench.aliases !== 'object') errors.push('aliases must be an object')
  if (errors.length) return { errors, warnings, unmapped: [] }

  const sources = new Map()
  for (const [i, source] of bench.sources.entries()) {
    const where = `sources[${i}]`
    if (!source.id) errors.push(`${where}: id is required`)
    if (sources.has(source.id)) errors.push(`${where}: duplicate id ${source.id}`)
    if (!/^https?:\/\//.test(source.url ?? '')) errors.push(`${where}: url is required`)
    if (!DATE.test(source.fetched ?? '')) errors.push(`${where}: fetched must be YYYY-MM-DD`)
    if (!Array.isArray(source.classes) || !source.classes.length) errors.push(`${where}: classes is required`)
    for (const cls of source.classes ?? []) {
      if (classes && !classes.includes(cls)) warnings.push(`${where}: unknown class ${cls}`)
    }
    if (source.leader === undefined) {
      warnings.push(`${where}: no leader (the board's top row); scores normalize against the best recorded one`)
    } else if (!source.leader?.name || typeof source.leader.score !== 'number' || !Number.isFinite(source.leader.score)) {
      errors.push(`${where}: leader needs a name and a numeric score`)
    }
    sources.set(source.id, source)
  }
  const unmapped = new Set()
  for (const [i, score] of bench.scores.entries()) {
    const where = `scores[${i}]`
    if (!sources.has(score.source)) errors.push(`${where}: unknown source ${score.source}`)
    if (typeof score.score !== 'number' || !Number.isFinite(score.score)) errors.push(`${where}: score must be a number`)
    if (!score.name) errors.push(`${where}: name is required`)
    if (score.date && !DATE.test(score.date)) errors.push(`${where}: date must be YYYY-MM-DD`)
    if (!resolveModel(bench, score)) unmapped.add(score.name)
    const source = sources.get(score.source)
    const leader = validLeader(source)
    if (leader && typeof score.score === 'number' && isBetter(source, score.score, leader.score)) {
      errors.push(`${where}: ${score.name} ${score.score} beats leader ${leader.name} ${leader.score} of ${source.id}`)
    }
  }
  return { errors, warnings, unmapped: [...unmapped].sort() }
}

function validLeader(source) {
  const leader = source?.leader
  return leader?.name && typeof leader.score === 'number' && Number.isFinite(leader.score) ? leader : null
}

function isBetter(source, a, b) {
  return source.lowerIsBetter ? a < b : a > b
}

function resolveModel(bench, score) {
  return score.model || bench.aliases?.[score.name] || null
}

function loadBenchmarks(home) {
  const file = home && fs.existsSync(benchFile(home)) ? benchFile(home) : SEED_FILE
  return { file, bench: JSON.parse(fs.readFileSync(file, 'utf8')) }
}

function ageDays(date, now) {
  return (now.getTime() - Date.parse(`${date}T00:00:00Z`)) / 86400000
}

// Builds a lookup: class -> model -> [{ normalized, score, source, metric, url, date }].
// A score is normalized against the source's leader (its board's real top row) when
// recorded, else against the best recorded score of the same source, so 1.0 is the
// leader of that leaderboard (lowerIsBetter sources are inverted). Stale scores are
// dropped and reported.
function indexScores(bench, { now = new Date(), maxAgeDays = 365 } = {}) {
  const sources = new Map(bench.sources.map((s) => [s.id, s]))
  const best = new Map()
  const stale = []
  const fresh = []
  for (const score of bench.scores) {
    const source = sources.get(score.source)
    const model = resolveModel(bench, score)
    if (!source || !model) continue
    const date = score.date || source.fetched
    if (ageDays(date, now) > maxAgeDays) {
      stale.push({ ...score, model, date })
      continue
    }
    fresh.push({ score, source, model, date })
    const current = best.get(source.id)
    if (current === undefined || isBetter(source, score.score, current)) best.set(source.id, score.score)
  }
  const index = {}
  for (const { score, source, model, date } of fresh) {
    const top = validLeader(source)?.score ?? best.get(source.id)
    const normalized = source.lowerIsBetter ? top / score.score : score.score / top
    for (const cls of source.classes) {
      index[cls] ??= {}
      index[cls][model] ??= []
      index[cls][model].push({
        normalized,
        score: score.score,
        source: source.id,
        metric: source.metric,
        url: source.url,
        date,
      })
    }
  }
  return { index, stale }
}

// Validates an input document and writes it as the active benchmarks.json.
function refreshBenchmarks({ home, input, classes, write = true }) {
  const bench = JSON.parse(fs.readFileSync(input, 'utf8'))
  const report = validateBenchmarks(bench, classes)
  if (!report.errors.length && write) {
    fs.mkdirSync(home, { recursive: true })
    fs.writeFileSync(benchFile(home), `${JSON.stringify(bench, null, 2)}\n`)
  }
  return { bench, ...report }
}

function coverage(bench) {
  const out = {}
  const sources = new Map(bench.sources.map((s) => [s.id, s]))
  for (const score of bench.scores) {
    const source = sources.get(score.source)
    if (!source) continue
    for (const cls of source.classes) out[cls] = (out[cls] ?? 0) + 1
  }
  return out
}

module.exports = {
  SEED_FILE,
  benchFile,
  coverage,
  indexScores,
  loadBenchmarks,
  refreshBenchmarks,
  resolveModel,
  validateBenchmarks,
}
