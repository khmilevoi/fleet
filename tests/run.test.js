const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadConfig } = require('../src/config')
const { runTask } = require('../src/run')
const { main, parseArgs } = require('../src/cli')
const { tempDir, write } = require('./helpers')

const now = new Date('2026-12-15T10:20:30Z')
const orcaEnv = { ORCA_AGENT_SESSION_ID: 's1', ORCA_CLI_COMMAND: 'orca-test' }
const inventory = {
  resources: {
    claude: { kind: 'agent', billing: 'subscription', available: true, models: [{ id: 'claude-opus-5-5', default: true }] },
  },
}

function setup() {
  const home = tempDir()
  const config = loadConfig({ home })
  const promptFile = write(path.join(tempDir(), 'prompt.md'), 'Do the thing.\n')
  return { home, config, promptFile }
}

const agentRoute = {
  class: 'implement',
  candidates: [{ ref: 'codex/gpt-6.3-astra', resource: 'codex', model: 'gpt-6.3-astra', kind: 'agent', effort: 'xhigh' }],
}

test('run exits 3 outside Orca and never calls Orca', async () => {
  const { config, promptFile } = setup()
  let called = false
  const result = await runTask({ config, route: agentRoute, inventory, title: 't', promptFile, env: {}, orcaCall: async () => { called = true } })
  assert.equal(result.code, 3)
  assert.equal(called, false)
})

test('run starts one nested worker with the route model and effort', async () => {
  const { config, promptFile } = setup()
  const calls = []
  const result = await runTask({
    config,
    route: agentRoute,
    inventory,
    title: 'Fix login',
    promptFile,
    projectDir: 'C:/proj',
    env: orcaEnv,
    now,
    orcaCall: async (args, opts) => {
      calls.push({ args, opts })
      return { dispatchId: 'd1', runId: 'r1' }
    },
  })
  assert.equal(result.code, 0)
  assert.equal(calls.length, 1)
  const { args, opts } = calls[0]
  assert.deepEqual(args.slice(0, 6), ['orchestration', 'worker-start', '--environment', 'local', '--worktree', 'current'])
  assert.deepEqual(args.slice(args.indexOf('--agent'), args.indexOf('--agent') + 2), ['--agent', 'codex'])
  assert.ok(args.includes('--keep-open'))
  assert.deepEqual(args.slice(-4), ['--model', 'gpt-6.3-astra', '--effort', 'xhigh'])
  assert.equal(opts.cwd, 'C:/proj')
  const specFile = args[args.indexOf('--spec-file') + 1]
  assert.match(path.basename(specFile), /^20261215T102030-fix-login\.md$/)
  assert.match(fs.readFileSync(specFile, 'utf8'), /route codex\/gpt-6\.3-astra[\s\S]*Do the thing\./)
  assert.match(result.message, /dispatch d1, run r1/)
})

test('run does not retry a failed start', async () => {
  const { config, promptFile } = setup()
  let count = 0
  const result = await runTask({
    config, route: agentRoute, inventory, title: 't', promptFile, env: orcaEnv,
    orcaCall: async () => { count += 1; throw new Error('orca orchestration worker-start failed: boom') },
  })
  assert.equal(count, 1)
  assert.equal(result.code, 1)
  assert.match(result.message, /Not retried/)
})

test('an API route runs on the driver agent with fleet exec and an output dir', async () => {
  const { config, promptFile } = setup()
  const route = { class: 'sprite.pixel', candidates: [{ ref: 'pixellab/pixellab', resource: 'pixellab', model: 'pixellab', kind: 'api' }] }
  const result = await runTask({ config, route, inventory, title: 'Hero sprite', promptFile, projectDir: 'C:/proj', env: orcaEnv, now, dryRun: true })
  assert.equal(result.code, 0)
  assert.deepEqual(result.args.slice(result.args.indexOf('--agent'), result.args.indexOf('--agent') + 2), ['--agent', 'claude'])
  assert.deepEqual(result.args.slice(-2), ['--model', 'claude-opus-5-5'])
  assert.match(result.spec, /fleet exec --with pixellab -- <command>/)
  assert.match(result.spec, /Save every produced file under/)
  assert.ok(!fs.existsSync(result.specFile), 'dry run writes nothing')
})

test('parseArgs splits flags, values and the exec tail', () => {
  const parsed = parseArgs(['exec', '--with', 'a,b', '--dry-run', '--', 'node', '--version'])
  assert.deepEqual(parsed.positional, ['exec'])
  assert.deepEqual(parsed.options, { with: 'a,b', 'dry-run': true })
  assert.deepEqual(parsed.rest, ['node', '--version'])
  assert.deepEqual(parseArgs(['route', '--class=ui']).options, { class: 'ui' })
  assert.throws(() => parseArgs(['run', '--title']), /Missing value/)
})

test('cli: route without inventory asks for detect; run outside Orca exits 3', async () => {
  const home = tempDir()
  const errors = []
  const env = { FLEET_HOME: home }
  assert.equal(await main(['route'], { env, stderr: (t) => errors.push(t), stdout: () => {}, cwd: tempDir() }), 1)
  assert.match(errors[0], /fleet detect/)
  write(path.join(home, 'inventory.json'), JSON.stringify(inventory))
  const prompt = write(path.join(tempDir(), 'p.md'), 'x')
  const code = await main(['run', '--class', 'implement', '--title', 't', '--prompt-file', prompt], {
    env, stderr: () => {}, stdout: () => {}, cwd: tempDir(),
  })
  assert.equal(code, 3)
})

test('cli: bench refresh writes the seed into FLEET_HOME', async () => {
  const home = tempDir()
  const lines = []
  const code = await main(['bench', 'refresh'], { env: { FLEET_HOME: home }, stdout: (t) => lines.push(t), stderr: (t) => lines.push(t), cwd: tempDir() })
  assert.equal(code, 0)
  assert.ok(fs.existsSync(path.join(home, 'benchmarks.json')))
  assert.match(lines.join('\n'), /Scores per class: implement/)
})
