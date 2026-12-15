const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadConfig } = require('../src/config')
const { detect, diffModels, formatInventory, parseLogin } = require('../src/detect')
const { checkLiveness } = require('../src/providers')
const { fakeRun, okJson, tempDir } = require('./helpers')

const orcaEnv = { ORCA_CLI_COMMAND: 'orca-test' }

function orcaTable(overrides = {}) {
  return {
    'orca-test agent installed': okJson({
      agents: [
        { id: 'claude', default: true },
        { id: 'codex' },
        { id: 'opencode2' },
        { id: 'antigravity' },
      ],
    }),
    'agent models --agent claude': okJson({
      models: [{ id: 'claude-opus-5-5', isDefault: true, efforts: [{ value: 'high' }] }, { id: 'claude-sonnet-5-5' }],
    }),
    'agent models --agent codex': okJson({ models: [{ id: 'gpt-6.3-astra', isDefault: true }] }),
    'agent models --agent antigravity': okJson({ models: [{ id: 'gemini-4-hydrogen', isDefault: true }] }),
    'claude auth status --json': { code: 0, stdout: JSON.stringify({ loggedIn: true, email: 'x@example.invalid' }) },
    'codex login status': { code: 0, stdout: 'Logged in using ChatGPT' },
    'agy login --status': { code: 1, stdout: 'Not signed in' },
    ...overrides,
  }
}

function fakeFetch(statusById) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    const id = Object.keys(statusById).find((k) => url.includes(k))
    const status = statusById[id] ?? 500
    return { status, json: async () => ({}) }
  }
  fetchImpl.calls = calls
  return fetchImpl
}

test('parseLogin reads claude JSON and exit codes without keeping output', () => {
  assert.deepEqual(parseLogin('claude-json', { code: 0, stdout: '{"loggedIn":true,"email":"a@b"}' }), { login: 'yes' })
  assert.deepEqual(parseLogin('claude-json', { code: 1, stdout: '{"loggedIn":false}' }), { login: 'no' })
  assert.equal(parseLogin('claude-json', { code: 0, stdout: 'garbage' }).login, 'unknown')
  assert.deepEqual(parseLogin('exit-code', { code: 0 }), { login: 'yes' })
  assert.deepEqual(parseLogin('exit-code', { code: 1 }), { login: 'no' })
  assert.equal(parseLogin('exit-code', { code: 2 }).login, 'unknown')
  assert.equal(parseLogin('exit-code', { code: null, error: 'ENOENT' }).login, 'unknown')
})

test('detect builds the inventory from injected orca, login and HTTP calls', async () => {
  const home = tempDir()
  const config = loadConfig({ home })
  const run = fakeRun(orcaTable())
  const fetchImpl = fakeFetch({ 'api.openai.com': 200, 'api.replicate.com': 401, 'api.pixellab.ai': 200, 'retrodiffusion': 200 })
  const secrets = { OPENAI_API_KEY: '<fake>', REPLICATE_API_TOKEN: '<fake>', PIXELLAB_API_KEY: '<fake>', RD_API_KEY: '<fake>' }
  const inventory = await detect({ config, secrets, deps: { env: orcaEnv, run, fetchImpl }, now: new Date('2026-12-15T00:00:00Z') })

  const r = inventory.resources
  assert.equal(r.claude.available, true)
  assert.equal(r.claude.login, 'yes')
  assert.deepEqual(r.claude.models[0], { id: 'claude-opus-5-5', default: true, efforts: ['high'] })
  assert.equal(r.codex.available, true)
  assert.equal(r.antigravity.available, false)
  assert.equal(r.antigravity.reason, 'not logged in')
  assert.deepEqual(inventory.ignoredAgents, ['opencode2'])

  assert.equal(r.openai.available, true)
  assert.equal(r.openai.liveness.status, 'ok')
  assert.equal(r.replicate.available, false)
  assert.equal(r.replicate.liveness.status, 'invalid')
  assert.equal(r.runware.available, false)
  assert.equal(r.runware.reason, 'key missing')
  assert.equal(fetchImpl.calls.length, 4)

  const written = JSON.parse(fs.readFileSync(path.join(home, 'inventory.json'), 'utf8'))
  assert.equal(written.detectedAt, '2026-12-15T00:00:00.000Z')
  const text = JSON.stringify(written)
  assert.ok(!text.includes('<fake>'), 'inventory never holds key values')
  assert.ok(!text.includes('example.invalid'), 'inventory never holds account details')
  assert.match(formatInventory(written), /opencode2/)
})

test('detect --offline skips liveness calls', async () => {
  const config = loadConfig({ home: tempDir() })
  const fetchImpl = fakeFetch({})
  const inventory = await detect({
    config,
    secrets: { PIXELLAB_API_KEY: '<fake>' },
    deps: { env: orcaEnv, run: fakeRun(orcaTable()), fetchImpl, network: false },
    write: false,
  })
  assert.equal(fetchImpl.calls.length, 0)
  assert.equal(inventory.resources.pixellab.liveness.status, 'unchecked')
  assert.equal(inventory.resources.pixellab.available, true)
})

test('detect marks every agent unavailable when Orca cannot be reached', async () => {
  const config = loadConfig({ home: tempDir() })
  const inventory = await detect({ config, secrets: {}, deps: { env: orcaEnv, run: fakeRun({}), network: false }, write: false })
  assert.equal(inventory.resources.claude.available, false)
  assert.match(inventory.resources.claude.reason, /Orca unavailable/)
})

test('diffModels reports new and vanished models', () => {
  const previous = { resources: { claude: { models: [{ id: 'a' }, { id: 'b' }] } } }
  const current = { claude: { models: [{ id: 'b' }, { id: 'c' }] } }
  assert.deepEqual(diffModels(previous, current), { added: { claude: ['c'] }, removed: { claude: ['a'] } })
  assert.deepEqual(diffModels(null, current), { added: {}, removed: {} })
})

test('checkLiveness sends the key in the provider header and reads Runware errors', async () => {
  let seen
  const fetchImpl = async (url, init) => {
    seen = { url, init }
    return { status: 200, json: async () => ({ errors: [{ code: 'invalidApiKey' }] }) }
  }
  const result = await checkLiveness('runware', '<fake>', { fetchImpl })
  assert.equal(result.status, 'invalid')
  assert.equal(seen.init.method, 'POST')
  assert.equal(seen.init.headers.Authorization, 'Bearer <fake>')
  assert.equal(JSON.parse(seen.init.body)[0].taskType, 'accountManagement')

  await checkLiveness('retrodiffusion', '<fake>', { fetchImpl: async (url, init) => { seen = { url, init }; return { status: 200 } } })
  assert.equal(seen.init.headers['X-RD-Token'], '<fake>')
  const failed = await checkLiveness('openai', '<fake>', { fetchImpl: async () => { throw new TypeError('fetch failed') } })
  assert.equal(failed.status, 'error')
  assert.equal((await checkLiveness('unknown', '<fake>')).status, 'unchecked')
})
