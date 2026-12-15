const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { main } = require('../src/cli')
const { validateConfigText, writeConfigLayer } = require('../src/configfile')
const { describeBench, listGrills, listRuns } = require('../src/views')
const { tempDir, write } = require('./helpers')

function cli(home, cwd = tempDir()) {
  const lines = []
  const errors = []
  const deps = { env: { FLEET_HOME: home }, stdout: (t) => lines.push(t), stderr: (t) => errors.push(t), cwd }
  return { deps, lines, errors, json: () => JSON.parse(lines.join('\n')) }
}

test('validateConfigText accepts pin, deny, tier, margin and roles', () => {
  const report = validateConfigText([
    '[routing]',
    'margin = 0.1',
    '[roles]',
    'architecture-reviewer = "review"',
    '[routes."sprite.pixel"]',
    'pin = ["pixellab"]',
    '[deny]',
    'resources = ["replicate"]',
    'models = ["claude/claude-haiku-5-5"]',
    '[resources.claude]',
    'tier = "claude-ultra"',
  ].join('\n'))
  assert.deepEqual(report.errors, [])
  assert.deepEqual(report.warnings, [])
  assert.equal(report.data.routing.margin, 0.1)
})

test('validateConfigText rejects bad TOML and bad shapes, warns on unknown names', () => {
  assert.match(validateConfigText('[routing\nmargin = 1').errors[0], /./)
  const report = validateConfigText([
    'colour = "red"',
    '[routing]',
    'margin = 2',
    '[roles]',
    'x = "nope"',
    '[routes.implement]',
    'pin = "claude"',
    '[deny]',
    'resources = "replicate"',
    '[resources.claude]',
    'tier = 3',
  ].join('\n'))
  assert.deepEqual(report.errors, [
    'routing.margin must be a number from 0 to 1',
    'routes."implement".pin must be a list of refs',
    'deny.resources must be a list of names',
    'resources.claude.tier must be a plan id',
  ])
  assert.deepEqual(report.warnings, ['unknown key "colour"', 'roles.x: unknown class "nope"'])
})

test('writeConfigLayer keeps a .bak and refuses an invalid file', () => {
  const file = path.join(tempDir(), '.agents', 'fleet.toml')
  const first = writeConfigLayer({ file, text: '[routing]\nmargin = 0.1\n' })
  assert.equal(first.written, true)
  assert.equal(first.backup, null)
  const second = writeConfigLayer({ file, text: '[routing]\r\nmargin = 0.2\r\n' })
  assert.equal(second.backup, `${file}.bak`)
  assert.equal(fs.readFileSync(`${file}.bak`, 'utf8'), '[routing]\nmargin = 0.1\n')
  assert.equal(fs.readFileSync(file, 'utf8'), '[routing]\nmargin = 0.2\n')
  const bad = writeConfigLayer({ file, text: '[routing]\nmargin = "a lot"\n' })
  assert.equal(bad.written, false)
  assert.equal(fs.readFileSync(file, 'utf8'), '[routing]\nmargin = 0.2\n')
})

test('cli: config show lists layers even when one does not parse', async () => {
  const home = tempDir()
  const project = tempDir()
  write(path.join(home, 'config.toml'), '[routing\n')
  write(path.join(project, '.agents', 'fleet.toml'), '[deny]\nresources = ["replicate"]\n')
  const run = cli(home, project)
  assert.equal(await main(['config', '--json'], run.deps), 0)
  const view = run.json()
  assert.deepEqual(view.layers.map((l) => l.name), ['defaults', 'global', 'project'])
  assert.equal(view.layers[1].data, null)
  assert.equal(view.layers[1].errors.length, 1)
  assert.deepEqual(view.layers[2].data.deny.resources, ['replicate'])
  assert.equal(view.layers[2].text, '[deny]\nresources = ["replicate"]\n')
})

test('cli: config validate and write', async () => {
  const home = tempDir()
  const project = tempDir()
  const good = write(path.join(tempDir(), 'good.toml'), '[resources.claude]\ntier = "claude-max"\n')
  const bad = write(path.join(tempDir(), 'bad.toml'), '[routing]\nmargin = -1\n')
  let run = cli(home, project)
  assert.equal(await main(['config', 'validate', '--file', good], run.deps), 0)
  run = cli(home, project)
  assert.equal(await main(['config', 'validate', '--file', bad, '--json'], run.deps), 1)
  assert.equal(run.json().ok, false)
  run = cli(home, project)
  assert.equal(await main(['config', 'write', '--scope', 'project', '--from', good, '--json'], run.deps), 0)
  assert.equal(run.json().written, true)
  assert.equal(fs.readFileSync(path.join(project, '.agents', 'fleet.toml'), 'utf8'), '[resources.claude]\ntier = "claude-max"\n')
  run = cli(home, project)
  assert.equal(await main(['config', 'write', '--scope', 'global', '--from', bad], run.deps), 1)
  assert.equal(fs.existsSync(path.join(home, 'config.toml')), false)
})

test('cli: inventory prints the stored inventory or null', async () => {
  const home = tempDir()
  let run = cli(home)
  assert.equal(await main(['inventory', '--json'], run.deps), 0)
  assert.equal(run.json(), null)
  write(path.join(home, 'inventory.json'), JSON.stringify({ version: 1, detectedAt: 'x', resources: {}, ignoredAgents: [], changes: { added: {}, removed: {} } }))
  run = cli(home)
  assert.equal(await main(['inventory', '--json'], run.deps), 0)
  assert.equal(run.json().detectedAt, 'x')
})

test('describeBench reports sources, coverage and stale scores', () => {
  const home = tempDir()
  write(path.join(home, 'benchmarks.json'), JSON.stringify({
    version: 1,
    sources: [
      { id: 'new', url: 'https://example.test/a', fetched: '2026-12-01', classes: ['implement'] },
      { id: 'old', url: 'https://example.test/b', fetched: '2020-01-01', classes: ['review'] },
    ],
    scores: [
      { source: 'new', name: 'A', model: 'a', score: 10 },
      { source: 'new', name: 'B', model: 'b', score: 5 },
      { source: 'old', name: 'A', model: 'a', score: 3 },
    ],
  }))
  const view = describeBench({ home, classes: ['implement', 'review', 'ui'], now: new Date('2026-12-15T00:00:00Z') })
  assert.equal(view.seed, false)
  assert.deepEqual(view.sources.map((s) => [s.id, s.scores, s.stale]), [['new', 2, 0], ['old', 1, 1]])
  assert.deepEqual(view.coverage.implement, { models: 2, scores: 2, stale: 0, sources: ['new'] })
  assert.deepEqual(view.coverage.review, { models: 0, scores: 0, stale: 1, sources: ['old'] })
  assert.deepEqual(view.uncovered, ['review', 'ui'])
  assert.equal(view.stale, 1)
})

test('listRuns and listGrills read specs and grill states', () => {
  const home = tempDir()
  const project = tempDir()
  write(path.join(home, 'runs', '20261201T101500-fix-login.md'), '<!-- fleet: class implement, route claude/claude-opus-5-5 -->\n\nFix it.\n')
  write(path.join(home, 'runs', 'notes.txt'), 'ignored')
  const runs = listRuns(home)
  assert.deepEqual(runs.map((r) => [r.name, r.created, r.cls, r.route]), [['fix-login', '2026-12-01T10:15:00Z', 'implement', 'claude/claude-opus-5-5']])
  write(path.join(project, '.agents', 'fleet', 'grill', 'spec', 'state.json'), JSON.stringify({
    slug: 'spec', created: '2026-12-02T00:00:00Z', cls: 'docs', author: { ref: 'claude/x' }, round: 2, rounds: 3, phase: 'revise', stopReason: null, workers: [{}, {}],
  }))
  fs.mkdirSync(path.join(project, '.agents', 'fleet', 'grill', 'broken'), { recursive: true })
  const grills = listGrills(project)
  assert.deepEqual(grills.map((g) => g.slug).sort(), ['broken', 'spec'])
  const spec = grills.find((g) => g.slug === 'spec')
  assert.deepEqual([spec.cls, spec.author, spec.round, spec.phase, spec.workers], ['docs', 'claude/x', 2, 'revise', 2])
  assert.equal(grills.find((g) => g.slug === 'broken').error, 'no readable state.json')
})

test('cli: work and bench show answer JSON', async () => {
  const home = tempDir()
  let run = cli(home)
  assert.equal(await main(['work', '--json'], run.deps), 0)
  assert.deepEqual(run.json().runs, [])
  run = cli(home)
  assert.equal(await main(['bench', 'show', '--json'], run.deps), 0)
  assert.equal(run.json().seed, true)
})
