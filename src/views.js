const fs = require('node:fs')
const path = require('node:path')
const { indexScores, loadBenchmarks, SEED_FILE, validateBenchmarks } = require('./bench')

// Benchmarks as the panel shows them: each source with its date and score counts, coverage
// per class (scores, models, stale) and the classes no source covers.
function describeBench({ home, classes, now = new Date(), maxAgeDays = 365 }) {
  const { file, bench } = loadBenchmarks(home)
  const report = validateBenchmarks(bench, classes)
  const { index, stale } = indexScores(bench, { now, maxAgeDays })
  const staleBySource = {}
  for (const s of stale) staleBySource[s.source] = (staleBySource[s.source] ?? 0) + 1
  const sources = (bench.sources ?? []).map((s) => ({
    id: s.id,
    url: s.url,
    fetched: s.fetched,
    metric: s.metric ?? null,
    classes: s.classes ?? [],
    lowerIsBetter: Boolean(s.lowerIsBetter),
    scores: (bench.scores ?? []).filter((x) => x.source === s.id).length,
    stale: staleBySource[s.id] ?? 0,
  }))
  const coverage = {}
  for (const cls of classes) {
    const models = index[cls] ?? {}
    const clsSources = sources.filter((s) => s.classes.includes(cls))
    coverage[cls] = {
      models: Object.keys(models).length,
      scores: Object.values(models).reduce((n, list) => n + list.length, 0),
      stale: clsSources.reduce((n, s) => n + s.stale, 0),
      sources: clsSources.map((s) => s.id),
    }
  }
  return {
    file,
    seed: file === SEED_FILE,
    maxAgeDays,
    sources,
    coverage,
    uncovered: classes.filter((cls) => !coverage[cls].scores),
    stale: stale.length,
    errors: report.errors,
    warnings: report.warnings,
    unmapped: report.unmapped,
  }
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

// fleet run specs in <home>/runs: name, time, class and route from the first line.
function listRuns(home) {
  const dir = path.join(home, 'runs')
  return listDir(dir)
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => {
      const file = path.join(dir, e.name)
      const first = fs.readFileSync(file, 'utf8').split(/\r?\n/, 1)[0]
      const head = first.match(/^<!-- fleet: class (\S+), route (\S+) -->$/)
      const stamp = e.name.match(/^(\d{8}T\d{6})-(.*)\.md$/)
      return {
        file,
        name: stamp ? stamp[2] : e.name.replace(/\.md$/, ''),
        created: stamp
          ? `${stamp[1].slice(0, 4)}-${stamp[1].slice(4, 6)}-${stamp[1].slice(6, 8)}T${stamp[1].slice(9, 11)}:${stamp[1].slice(11, 13)}:${stamp[1].slice(13, 15)}Z`
          : fs.statSync(file).mtime.toISOString(),
        cls: head ? head[1] : null,
        route: head ? head[2] : null,
      }
    })
    .sort((a, b) => b.created.localeCompare(a.created))
}

// Grill logs in <project>/.agents/fleet/grill: one entry per state.json.
function listGrills(projectDir) {
  if (!projectDir) return []
  const root = path.join(projectDir, '.agents', 'fleet', 'grill')
  const out = []
  for (const e of listDir(root)) {
    if (!e.isDirectory()) continue
    const dir = path.join(root, e.name)
    let state
    try {
      state = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'))
    } catch {
      out.push({ slug: e.name, dir, error: 'no readable state.json' })
      continue
    }
    out.push({
      slug: state.slug ?? e.name,
      dir,
      created: state.created ?? null,
      input: state.input ?? null,
      cls: state.cls ?? null,
      author: state.author?.ref ?? null,
      round: state.round ?? null,
      rounds: state.rounds ?? null,
      phase: state.phase ?? null,
      stopReason: state.stopReason ?? null,
      workers: Array.isArray(state.workers) ? state.workers.length : 0,
    })
  }
  return out.sort((a, b) => String(b.created).localeCompare(String(a.created)))
}

function describeWork({ home, projectDir }) {
  return {
    runsDir: path.join(home, 'runs'),
    grillDir: projectDir ? path.join(projectDir, '.agents', 'fleet', 'grill') : null,
    runs: listRuns(home),
    grills: listGrills(projectDir),
  }
}

module.exports = { describeBench, describeWork, listGrills, listRuns }
