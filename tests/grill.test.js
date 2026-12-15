const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadConfig } = require('../src/config')
const { initGrill, pickReviewers, planGrill, readState, reviewerPrompt, stepGrill } = require('../src/grill')
const { main } = require('../src/cli')
const { tempDir, write } = require('./helpers')

const now = new Date('2026-12-15T10:00:00Z')
const orcaEnv = { ORCA_AGENT_SESSION_ID: 's1', ORCA_CLI_COMMAND: 'orca-test' }

const bench = {
  version: 1,
  sources: [{ id: 'txt', url: 'https://example.invalid/txt', metric: 'Elo', fetched: '2026-12-10', classes: ['docs', 'review', 'implement'] }],
  aliases: {},
  scores: [
    { source: 'txt', name: 'opus', model: 'claude-opus-5-5', score: 1500 },
    { source: 'txt', name: 'astra', model: 'gpt-6.3-astra', score: 1490 },
    { source: 'txt', name: 'hydrogen', model: 'gemini-4-hydrogen', score: 1400 },
  ],
}

function agent(models, extra = {}) {
  return { kind: 'agent', billing: 'subscription', available: true, models: models.map((id, i) => ({ id, default: i === 0 })), ...extra }
}

const inventory = {
  resources: {
    claude: agent(['claude-opus-5-5']),
    codex: agent(['gpt-6.3-astra']),
    antigravity: agent(['gemini-4-hydrogen']),
  },
}

function config(toml = '') {
  const home = tempDir()
  if (toml) write(path.join(home, 'config.toml'), toml)
  return loadConfig({ home })
}

function fakeOrca({ failAt } = {}) {
  const calls = []
  const call = async (args) => {
    calls.push(args)
    if (failAt && calls.length === failAt) throw new Error('orca orchestration worker-start failed: boom')
    return { dispatchId: `d${calls.length}`, runId: `r${calls.length}` }
  }
  call.calls = calls
  return call
}

test('planGrill: author from the class route, reviewers from other vendors, budget', () => {
  const plan = planGrill({ config: config(), inventory, bench, cls: 'docs', now })
  assert.equal(plan.author.ref, 'claude/claude-opus-5-5')
  assert.deepEqual(plan.pool.map((c) => c.ref), ['codex/gpt-6.3-astra', 'antigravity/gemini-4-hydrogen'])
  assert.equal(plan.perRound, 2)
  assert.equal(plan.rounds, 3)
  assert.equal(plan.budget.sessions, 10)
  assert.deepEqual(plan.vendors, ['anthropic', 'openai', 'google'])
  for (const refs of plan.schedule) assert.ok(!refs.some((r) => r.startsWith('claude/')))
})

test('planGrill enforces vendor diversity, the rounds ceiling and text classes', () => {
  const cfg = config()
  assert.throws(() => planGrill({ config: cfg, inventory, bench, cls: 'docs', panel: ['claude/claude-opus-5-5'], now }), /Vendor diversity: reviewer claude/)
  const lonely = { resources: { claude: inventory.resources.claude, codex: agent(['gpt-6.3-astra'], { available: false, reason: 'not logged in' }) } }
  assert.throws(() => planGrill({ config: cfg, inventory: lonely, bench, cls: 'docs', now }), /no available reviewer from a vendor other than anthropic/)
  assert.throws(() => planGrill({ config: cfg, inventory, bench, cls: 'docs', rounds: 9, now }), /ceiling grill\.maxRounds = 5/)
  assert.throws(() => planGrill({ config: cfg, inventory, bench, cls: 'image.generate', now }), /text classes only/)
  const pinned = planGrill({ config: config('[grill]\nauthor = "codex"\nreviewers = 1\nrounds = 2'), inventory, bench, cls: 'docs', now })
  assert.equal(pinned.author.ref, 'codex/gpt-6.3-astra')
  assert.equal(pinned.rounds, 2)
  assert.deepEqual(pinned.schedule, [['claude/claude-opus-5-5'], ['antigravity/gemini-4-hydrogen']], 'reviewers rotate')
})

test('pickReviewers prefers distinct vendors', () => {
  const pool = [{ ref: 'a1', vendor: 'a' }, { ref: 'a2', vendor: 'a' }, { ref: 'b1', vendor: 'b' }]
  assert.deepEqual(pickReviewers(pool, 2, 0).map((c) => c.ref), ['a1', 'b1'])
  assert.deepEqual(pickReviewers(pool, 2, 1).map((c) => c.ref), ['b1', 'a1'])
})

function setup({ rounds = 3, toml = '' } = {}) {
  const cfg = config(toml)
  const project = tempDir()
  const input = write(path.join(project, 'idea.md'), 'An idea.\n')
  const plan = planGrill({ config: cfg, inventory, bench, cls: 'docs', rounds, now })
  const { dir } = initGrill({ plan, inputFile: input, projectDir: project, now })
  return { cfg, project, input, dir }
}

function review(dir, round, k, findings) {
  write(path.join(dir, `round-${round}`, `review-${k}.json`), JSON.stringify({ findings }))
}

test('grill state machine: review, author, next round, stop on a repeat; never retries', async () => {
  const { cfg, input, dir } = setup()
  assert.ok(fs.existsSync(path.join(dir, 'v0.md')))
  assert.match(dir.replace(/\\/g, '/'), /\.agents\/fleet\/grill\/idea$/)
  const orcaCall = fakeOrca()
  const step = () => stepGrill({ config: cfg, inventory, dir, env: orcaEnv, now, orcaCall })

  let result = await step()
  assert.equal(result.code, 0)
  assert.match(result.message, /^WAIT: started grill idea r1 review 1, grill idea r1 review 2/)
  assert.equal(orcaCall.calls.length, 2)
  assert.equal(readState(dir).phase, 'reviewing')

  result = await step()
  assert.equal(result.code, 1, 'reviews missing: no new start')
  assert.match(result.message, /review-1\.json: missing/)
  assert.equal(orcaCall.calls.length, 2)

  review(dir, 1, 1, [{ id: '1.1.1', severity: 'major', title: 'No goal', rationale: 'r' }])
  review(dir, 1, 2, [{ id: '1.2.1', severity: 'minor', title: 'Typo', rationale: 'r' }])
  result = await step()
  assert.match(result.message, /started grill idea r1 author/)
  assert.equal(orcaCall.calls.length, 3)
  const authorArgs = orcaCall.calls[2]
  assert.deepEqual(authorArgs.slice(authorArgs.indexOf('--agent'), authorArgs.indexOf('--agent') + 2), ['--agent', 'claude'])

  write(path.join(dir, 'v1.md'), 'An idea with a goal.\n')
  write(path.join(dir, 'round-1', 'author.json'), JSON.stringify({ decisions: [
    { id: '1.1.1', action: 'accepted', reason: 'added a goal' },
    { id: '1.2.1', action: 'rejected', reason: 'not a typo' },
  ] }))
  result = await step()
  assert.match(result.message, /started grill idea r2 review 1/)
  assert.equal(orcaCall.calls.length, 5)

  review(dir, 2, 1, [{ id: '1.2.1', severity: 'major', title: 'Typo', rationale: 'r' }])
  review(dir, 2, 2, [])
  result = await step()
  assert.equal(result.code, 0)
  assert.match(result.message, /^DONE: grill stopped \(repeated finding\(s\) without a new argument: 1\.2\.1\)/)
  assert.equal(orcaCall.calls.length, 5)
  const report = fs.readFileSync(path.join(dir, 'report.md'), 'utf8')
  assert.match(report, /## Rejected findings\n- 1\.2\.1 \[minor, rejected: not a typo\] Typo/)
  assert.match(report, /Latest version: `.*v1\.md`/)
  assert.equal(fs.readFileSync(input, 'utf8'), 'An idea.\n', 'the input is never edited')
  const log = fs.readFileSync(path.join(dir, 'log.md'), 'utf8')
  assert.match(log, /## Round 1[\s\S]*1\.1\.1 accepted: added a goal[\s\S]*## Round 2[\s\S]*repeat[\s\S]*## Stop/)
  assert.equal((await step()).done, true)
})

test('grill stops when a round has no blocker or major finding', async () => {
  const { cfg, dir } = setup()
  const orcaCall = fakeOrca()
  await stepGrill({ config: cfg, inventory, dir, env: orcaEnv, now, orcaCall })
  review(dir, 1, 1, [{ id: '1.1.1', severity: 'minor', title: 'Style', rationale: 'r' }])
  review(dir, 1, 2, [])
  const result = await stepGrill({ config: cfg, inventory, dir, env: orcaEnv, now, orcaCall })
  assert.match(result.message, /round 1 has no blocker or major finding/)
  assert.equal(orcaCall.calls.length, 2)
  assert.match(fs.readFileSync(path.join(dir, 'report.md'), 'utf8'), /## Open findings\n- 1\.1\.1 \[minor, open\] Style/)
})

test('grill stops on the rounds ceiling and on an unchanged version', async () => {
  const one = setup({ rounds: 1 })
  const orcaCall = fakeOrca()
  const step = (s) => stepGrill({ config: s.cfg, inventory, dir: s.dir, env: orcaEnv, now, orcaCall })
  await step(one)
  review(one.dir, 1, 1, [{ id: '1.1.1', severity: 'blocker', title: 'Broken', rationale: 'r' }])
  review(one.dir, 1, 2, [])
  await step(one)
  write(path.join(one.dir, 'v1.md'), 'Fixed.\n')
  write(path.join(one.dir, 'round-1', 'author.json'), JSON.stringify({ decisions: [{ id: '1.1.1', action: 'accepted' }] }))
  assert.match((await step(one)).message, /rounds ceiling \(1\) reached/)

  const same = setup()
  await step(same)
  review(same.dir, 1, 1, [{ id: '1.1.1', severity: 'major', title: 'X', rationale: 'r' }])
  review(same.dir, 1, 2, [])
  await step(same)
  write(path.join(same.dir, 'v1.md'), 'An idea.\n')
  write(path.join(same.dir, 'round-1', 'author.json'), JSON.stringify({ decisions: [{ id: '1.1.1', action: 'rejected', reason: 'no' }] }))
  assert.match((await step(same)).message, /round 1 did not change the document/)
})

test('grill: a failed start is not retried and outside Orca exits 3', async () => {
  const { cfg, dir } = setup()
  const orcaCall = fakeOrca({ failAt: 2 })
  const result = await stepGrill({ config: cfg, inventory, dir, env: orcaEnv, now, orcaCall })
  assert.equal(result.code, 1)
  assert.match(result.message, /Not retried/)
  assert.equal(orcaCall.calls.length, 2)
  assert.equal(readState(dir).phase, 'failed')
  const again = await stepGrill({ config: cfg, inventory, dir, env: orcaEnv, now, orcaCall })
  assert.equal(again.code, 1)
  assert.equal(orcaCall.calls.length, 2)
  const outside = await stepGrill({ config: cfg, inventory, dir, env: {}, now, orcaCall })
  assert.equal(outside.code, 3)
})

test('reviewer prompt carries the severity rubric, earlier findings and the output file', () => {
  const { dir } = setup()
  const state = readState(dir)
  state.round = 2
  state.findings['1.1.1'] = { id: '1.1.1', severity: 'major', title: 'No goal', status: 'accepted', reason: 'added' }
  const prompt = reviewerPrompt({ state, dir, k: 1 })
  assert.match(prompt, /blocker: the input fails its stated goal/)
  assert.match(prompt, /- 1\.1\.1 \[major, accepted: added\] No goal/)
  assert.match(prompt, /round-2[\\/]review-1\.json/)
  assert.match(prompt, /ids `2\.1\.<i>`/)
})

test('cli grill: budget first, --yes required, dry run starts nothing, exit 3 outside Orca', async () => {
  const home = tempDir()
  write(path.join(home, 'inventory.json'), JSON.stringify(inventory))
  write(path.join(home, 'benchmarks.json'), JSON.stringify(bench))
  const project = tempDir()
  const input = write(path.join(project, 'idea.md'), 'x')
  const lines = []
  const deps = (env) => ({ env: { FLEET_HOME: home, ...env }, stdout: (t) => lines.push(t), stderr: (t) => lines.push(t), cwd: project, orcaCall: fakeOrca() })
  assert.equal(await main(['grill', '--input', input, '--dry-run'], deps({})), 0)
  assert.match(lines.join('\n'), /Budget: up to 3 round\(s\) x \(2 reviewer\(s\) \+ 1 author\) \+ 1 coordinator = 10 agent sessions[\s\S]*Dry run: nothing started/)
  lines.length = 0
  const noYes = deps(orcaEnv)
  assert.equal(await main(['grill', '--input', input], noYes), 1)
  assert.match(lines.join('\n'), /re-run with --yes/)
  assert.equal(noYes.orcaCall.calls.length, 0)
  assert.ok(!fs.existsSync(path.join(project, '.agents')))
  assert.equal(await main(['grill', '--input', input, '--yes'], deps({})), 3)
  lines.length = 0
  const yes = deps(orcaEnv)
  assert.equal(await main(['grill', '--input', input, '--yes'], yes), 0)
  assert.equal(yes.orcaCall.calls.length, 1, 'only the coordinator is started')
  const spec = fs.readFileSync(yes.orcaCall.calls[0][yes.orcaCall.calls[0].indexOf('--spec-file') + 1], 'utf8')
  assert.match(spec, /grill step --dir/)
  assert.match(spec, /Do not poll/)
  assert.match(lines.join('\n'), /Grill log: .*idea/)
})
