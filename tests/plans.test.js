const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadConfig } = require('../src/config')
const { formatPlans, loadPlans, multiplierFor, PLANS_SEED, validatePlans } = require('../src/plans')
const { buildRoute } = require('../src/route')
const { main } = require('../src/cli')
const { tempDir, write } = require('./helpers')

const now = new Date('2026-12-15T00:00:00Z')

function entry(extra = {}) {
  return {
    plan: 'chatgpt-pro',
    provider: 'openai',
    resource: 'codex',
    price_month_usd: 200,
    model: 'gpt-6.3-astra',
    api_equivalent_usd: 10000,
    multiplier: 50,
    source: 'https://example.invalid/plans',
    date: '2026-12-01',
    method: 'token counts x list price over one 5-hour window, scaled to a month',
    ...extra,
  }
}

test('validatePlans checks fields and the stored multiplier', () => {
  assert.deepEqual(validatePlans({ version: 1, plans: [entry()] }).errors, [])
  assert.deepEqual(validatePlans({ version: 1, plans: [entry({ multiplier: 50.04 })] }).errors, [])
  const wrong = validatePlans({ version: 1, plans: [entry({ multiplier: 60 })] })
  assert.match(wrong.errors[0], /multiplier 60 != api_equivalent_usd/)
  const bad = validatePlans({ version: 1, plans: [{ plan: 'x', price_month_usd: -1, source: 'nope', date: '2026' }] })
  assert.ok(bad.errors.length >= 6)
  assert.deepEqual(validatePlans({ version: 2, plans: [] }).errors, ['version must be 1'])
  const dup = validatePlans({ version: 1, plans: [entry(), entry()] })
  assert.match(dup.errors[0], /duplicate/)
  const unknown = validatePlans({ version: 1, plans: [entry({ resource: 'nope' })] }, { resources: ['codex'] })
  assert.match(unknown.warnings[0], /unknown resource nope/)
})

test('the shipped seed plans file is valid and every entry has a public source', () => {
  const { file, plans } = loadPlans(null)
  assert.equal(file, PLANS_SEED)
  const config = loadConfig({ home: tempDir() })
  const report = validatePlans(plans, { resources: Object.keys(config.resources) })
  assert.deepEqual(report.errors, [])
  assert.deepEqual(report.warnings, [])
  for (const e of plans.plans) assert.match(e.source, /^https:\/\//)
})

test('multiplierFor takes the newest fresh entry for resource, plan and model', () => {
  const doc = {
    version: 1,
    plans: [
      entry({ date: '2026-10-01', api_equivalent_usd: 8000, multiplier: 40 }),
      entry({ date: '2026-12-01', source: 'https://example.invalid/b' }),
      entry({ date: '2020-01-01', model: 'gpt-6.2-sol', source: 'https://example.invalid/c' }),
    ],
  }
  assert.equal(multiplierFor(doc, { resource: 'codex', plan: 'chatgpt-pro', model: 'gpt-6.3-astra', now }).multiplier, 50)
  assert.equal(multiplierFor(doc, { resource: 'codex', plan: 'chatgpt-pro', model: 'gpt-6.2-sol', now }), null, 'stale')
  assert.equal(multiplierFor(doc, { resource: 'codex', plan: 'chatgpt-plus', model: 'gpt-6.3-astra', now }), null)
  assert.equal(multiplierFor(doc, { resource: 'codex', plan: undefined, model: 'gpt-6.3-astra', now }), null)
})

test('formatPlans prints a table sorted by multiplier and filters by model', () => {
  const doc = { version: 1, plans: [entry(), entry({ plan: 'claude-max', resource: 'claude', provider: 'anthropic', model: 'claude-opus-5-5', api_equivalent_usd: 12000, multiplier: 60 })] }
  const text = formatPlans(doc, { now })
  const lines = text.split('\n')
  assert.match(lines[0], /^plan\s+resource\s+model\s+price\/mo\s+API equiv\/mo\s+multiplier\s+date\s+source$/)
  assert.match(lines[1], /^claude-max .*\$12,000\s+x60\.0/)
  assert.match(lines[2], /^chatgpt-pro .*\$200\s+\$10,000\s+x50\.0\s+2026-12-01\s+https:\/\/example\.invalid\/plans$/)
  assert.equal(formatPlans(doc, { model: 'claude-opus-5-5', now }).split('\n').length, 2)
  assert.match(formatPlans(doc, { model: 'none', now }), /No plan measurements for model none/)
  assert.match(formatPlans({ version: 1, plans: [] }), /No plan measurements yet/)
})

// Routing tie-break: subscriptions within the margin, ordered by the user's plan multiplier.
const bench = {
  version: 1,
  sources: [{ id: 'tb', url: 'https://example.invalid/tb', metric: '%', fetched: '2026-12-10', classes: ['implement'] }],
  aliases: {},
  scores: [
    { source: 'tb', name: 'astra', model: 'gpt-6.3-astra', score: 70 },
    { source: 'tb', name: 'opus', model: 'claude-opus-5-5', score: 69 },
    { source: 'tb', name: 'neon', model: 'gemini-4-neon', score: 68.5 },
    { source: 'tb', name: 'sol', model: 'gpt-6.2-sol', score: 40 },
  ],
}

function agent(models) {
  return { kind: 'agent', billing: 'subscription', available: true, models: models.map((id, i) => ({ id, default: i === 0 })) }
}

const inventory = {
  resources: {
    claude: agent(['claude-opus-5-5']),
    codex: agent(['gpt-6.3-astra', 'gpt-6.2-sol']),
    antigravity: agent(['gemini-4-neon']),
  },
}

const plans = {
  version: 1,
  plans: [
    entry(),
    entry({ plan: 'claude-max', resource: 'claude', provider: 'anthropic', model: 'claude-opus-5-5', api_equivalent_usd: 12000, multiplier: 60 }),
    entry({ plan: 'google-ai-ultra', resource: 'antigravity', provider: 'google', model: 'gemini-4-neon', price_month_usd: 250, api_equivalent_usd: 20000, multiplier: 80 }),
    entry({ model: 'gpt-6.2-sol', api_equivalent_usd: 40000, multiplier: 200 }),
  ],
}

function tiers(toml) {
  const home = tempDir()
  if (toml) write(path.join(home, 'config.toml'), toml)
  return loadConfig({ home })
}

test('route: without plans data the order is unchanged', () => {
  const cfg = tiers('[resources.codex]\ntier = "chatgpt-pro"\n[resources.claude]\ntier = "claude-max"')
  const base = buildRoute({ config: cfg, inventory, bench, cls: 'implement', now })
  const empty = buildRoute({ config: cfg, inventory, bench, cls: 'implement', now, plans: { version: 1, plans: [] } })
  const order = ['codex/gpt-6.3-astra', 'claude/claude-opus-5-5', 'antigravity/gemini-4-neon', 'codex/gpt-6.2-sol']
  assert.deepEqual(base.candidates.map((c) => c.ref), order)
  assert.deepEqual(empty.candidates.map((c) => c.ref), order)
  assert.ok(!empty.candidates.some((c) => c.notes.some((n) => /multiplier|API value/.test(n))))
})

test('route: tied subscriptions are ordered by the multiplier of the user plan', () => {
  const cfg = tiers('[resources.codex]\ntier = "chatgpt-pro"\n[resources.claude]\ntier = "claude-max"')
  const route = buildRoute({ config: cfg, inventory, bench, cls: 'implement', now, plans })
  // antigravity has no tier set: no data, so it keeps its slot; sol is outside the margin.
  assert.deepEqual(route.candidates.map((c) => c.ref), ['claude/claude-opus-5-5', 'codex/gpt-6.3-astra', 'antigravity/gemini-4-neon', 'codex/gpt-6.2-sol'])
  const notes = route.candidates[0].notes.join('; ')
  assert.match(notes, /plan claude-max: x60\.0 API value on claude-opus-5-5 \(2026-12-01\)/)
  assert.match(notes, /ahead of codex\/gpt-6\.3-astra on subscription value/)
  assert.ok(!route.candidates[3].notes.some((n) => /API value/.test(n)), 'outside the margin: no tie-break')
})

test('route: every tier known reorders the whole tied block; one known pair changes nothing', () => {
  const all = tiers('[resources.codex]\ntier = "chatgpt-pro"\n[resources.claude]\ntier = "claude-max"\n[resources.antigravity]\ntier = "google-ai-ultra"')
  const refs = buildRoute({ config: all, inventory, bench, cls: 'implement', now, plans }).candidates.map((c) => c.ref)
  assert.deepEqual(refs, ['antigravity/gemini-4-neon', 'claude/claude-opus-5-5', 'codex/gpt-6.3-astra', 'codex/gpt-6.2-sol'])
  const one = tiers('[resources.claude]\ntier = "claude-max"')
  const oneRefs = buildRoute({ config: one, inventory, bench, cls: 'implement', now, plans }).candidates.map((c) => c.ref)
  assert.deepEqual(oneRefs, ['codex/gpt-6.3-astra', 'claude/claude-opus-5-5', 'antigravity/gemini-4-neon', 'codex/gpt-6.2-sol'])
})

test('cli: plans refresh, validate and table', async () => {
  const home = tempDir()
  const lines = []
  const deps = { env: { FLEET_HOME: home }, stdout: (t) => lines.push(t), stderr: (t) => lines.push(t), cwd: tempDir() }
  const input = write(path.join(tempDir(), 'plans.json'), JSON.stringify(plans))
  assert.equal(await main(['plans', 'refresh', '--from', input], deps), 0)
  assert.ok(fs.existsSync(path.join(home, 'plans.json')))
  assert.equal(await main(['plans', 'validate'], deps), 0)
  lines.length = 0
  assert.equal(await main(['plans', '--model', 'claude-opus-5-5'], deps), 0)
  assert.match(lines.join('\n'), /claude-max/)
  lines.length = 0
  assert.equal(await main(['plans', '--json'], deps), 0)
  assert.equal(JSON.parse(lines.join('\n')).length, 4)
  const bad = write(path.join(tempDir(), 'bad.json'), JSON.stringify({ version: 1, plans: [entry({ multiplier: 1 })] }))
  lines.length = 0
  assert.equal(await main(['plans', 'refresh', '--from', bad], deps), 1)
  assert.match(lines.join('\n'), /error: plans\[0\]: multiplier/)
})
