const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { loadConfig } = require('../src/config')
const { indexScores, loadBenchmarks, SEED_FILE, validateBenchmarks } = require('../src/bench')
const { buildRoute, formatRoute, parseRef, resolveClass } = require('../src/route')
const { tempDir, write } = require('./helpers')

const now = new Date('2026-12-15T00:00:00Z')

const bench = {
  version: 1,
  sources: [
    { id: 'tb', url: 'https://example.invalid/tb', metric: '%', fetched: '2026-12-10', classes: ['implement'] },
    { id: 'img', url: 'https://example.invalid/img', metric: 'Elo', fetched: '2026-12-10', classes: ['image.generate'] },
    { id: 'old', url: 'https://example.invalid/old', metric: '%', fetched: '2020-01-01', classes: ['implement'] },
  ],
  aliases: { 'Opus': 'claude-opus-5-5', 'Astra': 'gpt-6.3-astra', 'Sol': 'gpt-6.2-sol', 'GI2': 'gpt-image-2', 'SD': 'seedream-5.5' },
  scores: [
    { source: 'tb', name: 'Astra', score: 70 },
    { source: 'tb', name: 'Opus', score: 68 },
    { source: 'tb', name: 'Sol', score: 50 },
    { source: 'img', name: 'GI2', score: 1400 },
    { source: 'img', name: 'SD', score: 1300 },
    { source: 'old', name: 'Sol', score: 99 },
    { source: 'tb', name: 'Mystery', score: 10 },
  ],
}

function agent(models, extra = {}) {
  return { kind: 'agent', billing: 'subscription', available: true, models: models.map((id, i) => ({ id, default: i === 0 })), ...extra }
}

function api(extra = {}) {
  return { kind: 'api', billing: 'pay-per-call', available: true, ...extra }
}

const inventory = {
  resources: {
    claude: agent(['claude-opus-5-5', 'claude-haiku-5-5']),
    codex: agent(['gpt-6.3-astra', 'gpt-6.2-sol']),
    antigravity: agent(['gemini-4-hydrogen'], { available: false, reason: 'not logged in' }),
    openai: api(),
    runware: api(),
    replicate: api({ available: false, reason: 'key missing' }),
    pixellab: api(),
    retrodiffusion: api(),
  },
}

function config(globalToml = '', projectToml = '') {
  const home = tempDir()
  const project = tempDir()
  if (globalToml) write(path.join(home, 'config.toml'), globalToml)
  if (projectToml) write(path.join(project, '.agents', 'fleet.toml'), projectToml)
  return loadConfig({ home, projectDir: project })
}

test('validateBenchmarks lists unmapped names and rejects bad entries', () => {
  const report = validateBenchmarks(bench, ['implement', 'image.generate'])
  assert.deepEqual(report.errors, [])
  assert.deepEqual(report.unmapped, ['Mystery'])
  const bad = validateBenchmarks({ version: 1, sources: [{ id: 'x' }], scores: [{ source: 'y', score: 'a' }] })
  assert.ok(bad.errors.length >= 4)
})

test('the shipped seed benchmarks file is valid and fully mapped', () => {
  const seed = loadBenchmarks(null).bench
  assert.equal(loadBenchmarks(null).file, SEED_FILE)
  const report = validateBenchmarks(seed, loadConfig({ home: tempDir() }).classes)
  assert.deepEqual(report.errors, [])
  assert.deepEqual(report.warnings, [])
  assert.deepEqual(report.unmapped, [])
  for (const source of seed.sources) assert.match(source.url, /^https:\/\//)
})

test('indexScores normalizes per source and drops stale scores', () => {
  const { index, stale } = indexScores(bench, { now, maxAgeDays: 365 })
  assert.equal(index.implement['gpt-6.3-astra'][0].normalized, 1)
  assert.equal(index.implement['gpt-6.2-sol'].length, 1)
  assert.equal(stale.length, 1)
})

test('route ranks by score, prefers subscription within margin, explains each candidate', () => {
  const route = buildRoute({ config: config(), inventory, bench, cls: 'implement', now })
  assert.deepEqual(route.candidates.map((c) => c.ref), ['codex/gpt-6.3-astra', 'claude/claude-opus-5-5', 'codex/gpt-6.2-sol'])
  assert.match(route.candidates[0].notes.join(' '), /within 5% margin/)
  assert.deepEqual(route.excluded, [{ ref: 'antigravity', reason: 'not logged in' }])
  assert.equal(route.staleScores, 1)
  assert.match(formatRoute(route), /x antigravity — not logged in/)
})

test('image.generate: Codex scored as its image model beats the same model pay-per-call', () => {
  const route = buildRoute({ config: config(), inventory, bench, cls: 'image.generate', now })
  const refs = route.candidates.map((c) => c.ref)
  assert.deepEqual(refs, ['codex/gpt-6.3-astra', 'openai/gpt-image-2', 'runware'])
  assert.match(route.candidates[0].notes.join(' '), /scored as gpt-image-2/)
  assert.ok(route.excluded.some((x) => x.ref === 'replicate'))
})

test('margin decides whether a cheaper subscription may outrank a better API', () => {
  const tight = config('[routing]\nmargin = 0.0\n[resources.openai]\nmodels = ["seedream-5.5", "gpt-image-2"]\n[resources.codex]\nscoreAs = { "image.generate" = "seedream-5.5" }')
  const refs = buildRoute({ config: tight, inventory, bench, cls: 'image.generate', now }).candidates.map((c) => c.ref)
  assert.equal(refs[0], 'openai/gpt-image-2')
  const loose = config('[routing]\nmargin = 0.1\n[resources.codex]\nscoreAs = { "image.generate" = "seedream-5.5" }')
  assert.equal(buildRoute({ config: loose, inventory, bench, cls: 'image.generate', now }).candidates[0].ref, 'codex/gpt-6.3-astra')
})

test('unscored classes follow the default preference order', () => {
  const route = buildRoute({ config: config(), inventory, bench, cls: 'sprite.pixel', now })
  assert.deepEqual(route.candidates.map((c) => c.ref), ['pixellab', 'retrodiffusion'])
  assert.match(route.candidates[0].notes[0], /default preference #1/)
})

test('agents with no scored model offer their default model', () => {
  const route = buildRoute({ config: config(), inventory, bench, cls: 'mechanical', now })
  assert.deepEqual(route.candidates.map((c) => c.ref), ['claude/claude-opus-5-5', 'codex/gpt-6.3-astra'])
})

test('overrides: deny and pin apply global first, then project', () => {
  const cfg = config(
    '[deny]\nmodels = ["codex/gpt-6.2-sol"]\n[routes.implement]\npin = ["claude"]',
    '[routes.implement]\npin = ["codex/gpt-6.3-astra@xhigh"]',
  )
  const route = buildRoute({ config: cfg, inventory, bench, cls: 'implement', now })
  assert.deepEqual(route.candidates.map((c) => c.ref), ['codex/gpt-6.3-astra', 'claude/claude-opus-5-5'])
  assert.equal(route.candidates[0].effort, 'xhigh')
  assert.ok(route.excluded.some((x) => x.ref === 'codex/gpt-6.2-sol' && /global/.test(x.reason)))
  const denyAll = config('', '[deny]\nresources = ["codex"]')
  const refs = buildRoute({ config: denyAll, inventory, bench, cls: 'implement', now }).candidates.map((c) => c.ref)
  assert.deepEqual(refs, ['claude/claude-opus-5-5'])
})

test('resolveClass accepts a project role and parseRef splits refs', () => {
  const cfg = config('', '[roles]\narchitecture-reviewer = "review"')
  assert.deepEqual(resolveClass(cfg, 'architecture-reviewer'), { cls: 'review', role: 'architecture-reviewer' })
  assert.throws(() => resolveClass(cfg, 'nope'), /Unknown class or role/)
  assert.deepEqual(parseRef('codex/gpt-6.3-astra@max'), { resource: 'codex', model: 'gpt-6.3-astra', effort: 'max' })
  assert.deepEqual(parseRef('pixellab'), { resource: 'pixellab', model: null, effort: null })
})
