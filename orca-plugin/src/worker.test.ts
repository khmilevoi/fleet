// Runs src/worker.ts's activate(orca) over a mock host, with the fleet CLI replaced by a fake,
// and the real bundled CLI once to prove the path to bin/fleet.js resolves.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { assertAllowed, joinPath, lineDiff, nodeRunner, type Runner } from './fleet.ts'
import * as main from './worker.ts'

const PROJECT = 'C:/work/game'

function host(focused = true) {
  return mockHost({
    capabilities: ['workspace:read'],
    results: {
      'workspace.readContext': focused ? { workspaceId: 'w1', branch: 'main', displayName: 'game', terminals: [] } : null,
      'workspace.list': {
        workspaces: [{ id: 'w1', kind: 'folder', name: 'game', path: PROJECT, branch: 'main', hostId: 'local' }],
        truncated: false
      }
    }
  })
}

const CONFIG_VIEW = {
  home: 'H',
  projectDir: PROJECT,
  layers: [
    { name: 'defaults', file: null, exists: true, data: {} },
    { name: 'global', file: 'H/config.toml', exists: true, text: '[routing]\nmargin = 0.05\n' },
    { name: 'project', file: `${PROJECT}/.agents/fleet.toml`, exists: false }
  ]
}

function fakeRunner(answers: Record<string, { code?: number; stdout: string; stderr?: string }>) {
  const calls: { args: string[]; cwd: string }[] = []
  const run: Runner = async (args, { cwd }) => {
    calls.push({ args, cwd })
    const key = Object.keys(answers).find((k) => args.join(' ').startsWith(k))
    const answer = key ? answers[key] : { code: 1, stdout: '', stderr: `no fake for ${args.join(' ')}` }
    return { code: answer.code ?? 0, stdout: answer.stdout, stderr: answer.stderr ?? '' }
  }
  return { run, calls }
}

test('load runs only read-only JSON commands, with the focused project', async () => {
  const fake = fakeRunner({
    inventory: { stdout: 'null' },
    route: { stdout: '[]' },
    'bench show': { stdout: '{"sources":[]}' },
    plans: { code: 1, stdout: '', stderr: 'broken plans' },
    'config show': { stdout: JSON.stringify(CONFIG_VIEW) },
    work: { stdout: '{"runs":[],"grills":[]}' }
  })
  main.deps.run = fake.run
  const worker = await mountWorker(main, { host: host() })
  const snap = await worker.request('fleet.load')
  assert.deepEqual(snap.project, { path: PROJECT, name: 'game' })
  assert.equal(snap.inventory.data, null)
  assert.equal(snap.plans.error, 'broken plans')
  assert.equal(snap.config.data?.layers.length, 3)
  for (const call of fake.calls) {
    assert.ok(['inventory', 'route', 'bench', 'plans', 'config', 'work'].includes(call.args[0]))
    assert.deepEqual(call.args.slice(-3), ['--json', '--project', PROJECT])
    assert.equal(call.cwd, PROJECT)
  }
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('actions map to the safe commands only', async () => {
  const fake = fakeRunner({ detect: { stdout: 'Inventory (x)' }, bench: { code: 1, stdout: '', stderr: 'error: bad' } })
  main.deps.run = fake.run
  const worker = await mountWorker(main, { host: host(false) })
  assert.deepEqual(await worker.request('fleet.action', { action: 'detect-offline' }), {
    ok: true,
    command: 'fleet detect --offline',
    output: 'Inventory (x)'
  })
  assert.deepEqual(fake.calls[0].args, ['detect', '--offline'])
  assert.notEqual(fake.calls[0].cwd, PROJECT)
  const bad = await worker.request('fleet.action', { action: 'bench-validate' })
  assert.equal(bad.ok, false)
  assert.equal(bad.output, 'error: bad')
  await assert.rejects(worker.request('fleet.action', { action: 'run' as never }))
  await worker.deactivate()
})

test('config check validates a draft and diffs it; save writes through fleet config write', async () => {
  const fake = fakeRunner({
    'config show': { stdout: JSON.stringify(CONFIG_VIEW) },
    'config validate': { stdout: '{"ok":true,"errors":[],"warnings":[]}' },
    'config write': { stdout: '{"ok":true,"file":"H/config.toml","written":true,"backup":"H/config.toml.bak","errors":[],"warnings":[]}' }
  })
  main.deps.run = fake.run
  const worker = await mountWorker(main, { host: host() })
  const text = '[routing]\nmargin = 0.1\n'
  const check = await worker.request('fleet.config.check', { scope: 'global', text })
  assert.deepEqual(check, {
    ok: true,
    file: 'H/config.toml',
    errors: [],
    warnings: [],
    diff: '  [routing]\n- margin = 0.05\n+ margin = 0.1',
    changed: true
  })
  const validate = fake.calls.find((c) => c.args[1] === 'validate')
  assert.ok(validate && validate.args[2] === '--file' && validate.args[3].endsWith('draft.toml'))
  const saved = await worker.request('fleet.config.save', { scope: 'global', text })
  assert.deepEqual(saved, { ok: true, file: 'H/config.toml', backup: 'H/config.toml.bak', errors: [] })
  const write = fake.calls.find((c) => c.args[1] === 'write')
  assert.deepEqual(write?.args.slice(0, 4), ['config', 'write', '--scope', 'global'])
  await worker.deactivate()
})

test('config check reports fleet rejecting a draft', async () => {
  main.deps.run = fakeRunner({
    'config show': { stdout: JSON.stringify(CONFIG_VIEW) },
    'config validate': { code: 1, stdout: '{"ok":false,"errors":["routing.margin must be a number from 0 to 1"],"warnings":[]}' }
  }).run
  const worker = await mountWorker(main, { host: host() })
  const check = await worker.request('fleet.config.check', { scope: 'project', text: '[routing]\nmargin = 9\n' })
  assert.equal(check.ok, false)
  assert.deepEqual(check.errors, ['routing.margin must be a number from 0 to 1'])
  assert.equal(check.diff, '+ [routing]\n+ margin = 9')
  await worker.deactivate()
})

test('project config needs a focused workspace', async () => {
  main.deps.run = fakeRunner({}).run
  const worker = await mountWorker(main, { host: host(false) })
  await assert.rejects(worker.request('fleet.config.save', { scope: 'project', text: '' }), /No local workspace/)
  await worker.deactivate()
})

test('the runner refuses run, grill and exec', () => {
  for (const command of ['run', 'grill', 'exec', 'nonsense']) {
    assert.throws(() => assertAllowed([command]), /not allowed/)
  }
  assert.throws(() => assertAllowed(['config', 'delete']), /not allowed/)
  assert.throws(() => assertAllowed(['bench', 'refresh']), /not allowed/)
  assert.throws(() => assertAllowed(['plans', 'refresh']), /not allowed/)
  assert.throws(() => assertAllowed(['constructor']), /not allowed/)
  assertAllowed(['config', '--json'])
  assertAllowed(['detect', '--offline'])
})

test('lineDiff marks removed and added lines', () => {
  assert.equal(lineDiff('a\nb\nc\n', 'a\nc\nd\n'), '  a\n- b\n  c\n+ d')
  assert.equal(lineDiff('', 'x\n'), '+ x')
})

test('the bundled fleet CLI answers JSON', async () => {
  const home = await mkdtemp(joinPath(tmpdir(), 'fleet-orca-test-'))
  const before = process.env.FLEET_HOME
  process.env.FLEET_HOME = home
  try {
    const config = await nodeRunner(['config', 'show', '--json'], { cwd: home, timeoutMs: 30_000 })
    assert.equal(config.code, 0, config.stderr)
    assert.deepEqual(JSON.parse(config.stdout).layers.map((l: { name: string }) => l.name), ['defaults', 'global', 'project'])
    const inventory = await nodeRunner(['inventory', '--json'], { cwd: home, timeoutMs: 30_000 })
    assert.equal(inventory.stdout.trim(), 'null')
  } finally {
    if (before === undefined) delete process.env.FLEET_HOME
    else process.env.FLEET_HOME = before
    await rm(home, { recursive: true, force: true })
  }
})
