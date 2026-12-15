const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { parseToml } = require('../src/toml')
const { DEFAULTS, deepMerge, loadConfig } = require('../src/config')
const { tempDir, write } = require('./helpers')

test('parseToml reads tables, quoted dotted keys, arrays and inline tables', () => {
  const doc = parseToml([
    '# comment',
    'title = "fleet" # trailing',
    'margin = 0.1',
    'count = 1_000',
    'on = true',
    "path = 'C:\\raw\\path'",
    '[roles]',
    'architecture-reviewer = "review"',
    '[routes."sprite.pixel"]',
    'pin = ["pixellab", "retrodiffusion"]',
    'deny = [',
    '  "a", # one',
    '  "b",',
    ']',
    '[resources.codex]',
    'scoreAs = { "image.generate" = "gpt-image-2", n = [1, 2] }',
    '[[extra]]',
    'id = 1',
    '[[extra]]',
    'id = 2',
  ].join('\n'))
  assert.equal(doc.title, 'fleet')
  assert.equal(doc.margin, 0.1)
  assert.equal(doc.count, 1000)
  assert.equal(doc.on, true)
  assert.equal(doc.path, 'C:\\raw\\path')
  assert.equal(doc.roles['architecture-reviewer'], 'review')
  assert.deepEqual(doc.routes['sprite.pixel'].pin, ['pixellab', 'retrodiffusion'])
  assert.deepEqual(doc.routes['sprite.pixel'].deny, ['a', 'b'])
  assert.deepEqual(doc.resources.codex.scoreAs, { 'image.generate': 'gpt-image-2', n: [1, 2] })
  assert.deepEqual(doc.extra, [{ id: 1 }, { id: 2 }])
})

test('parseToml rejects duplicates and junk with a line number', () => {
  assert.throws(() => parseToml('a = 1\na = 2', 'x.toml'), /x\.toml:2: duplicate key "a"/)
  assert.throws(() => parseToml('a = 1 b', 'x.toml'), /x\.toml:1/)
  assert.throws(() => parseToml('a = """x"""'), /multi-line strings/)
})

test('deepMerge merges tables and replaces arrays', () => {
  const merged = deepMerge({ a: { b: 1, c: [1, 2] }, d: 1 }, { a: { c: [3] }, e: 2 })
  assert.deepEqual(merged, { a: { b: 1, c: [3] }, d: 1, e: 2 })
})

test('loadConfig layers defaults < global < project', () => {
  const home = tempDir()
  const project = tempDir()
  write(path.join(home, 'config.toml'), [
    '[routing]',
    'margin = 0.1',
    '[resources.antigravity]',
    'tier = "base"',
    '[deny]',
    'models = ["claude/claude-haiku-5-5"]',
  ].join('\n'))
  write(path.join(project, '.agents', 'fleet.toml'), [
    'classes = ["shader"]',
    '[routing]',
    'margin = 0.02',
    '[roles]',
    'architecture-reviewer = "review"',
  ].join('\n'))
  const config = loadConfig({ home, projectDir: project })
  assert.equal(config.routing.margin, 0.02)
  assert.equal(config.routing.maxAgeDays, DEFAULTS.routing.maxAgeDays)
  assert.equal(config.resources.antigravity.tier, 'base')
  assert.equal(config.resources.antigravity.kind, 'agent')
  assert.ok(config.classes.includes('shader'))
  assert.ok(config.classes.includes('implement'))
  assert.equal(config.roles['architecture-reviewer'], 'review')
  assert.deepEqual(config.layers.map((l) => l.name), ['global', 'project'])
})

test('loadConfig works with no config files', () => {
  const config = loadConfig({ home: tempDir(), projectDir: tempDir() })
  assert.deepEqual(config.layers, [])
  assert.equal(config.resources.claude.kind, 'agent')
  assert.ok(!('opencode' in config.resources))
})
