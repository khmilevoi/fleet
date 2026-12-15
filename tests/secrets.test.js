const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { DEFAULTS } = require('../src/config')
const { buildChildEnv, parseEnv, readSecrets } = require('../src/secrets')
const { execWithSecrets } = require('../src/exec')
const { tempDir, write } = require('./helpers')

const config = { resources: DEFAULTS.resources }
const fake = {
  OPENAI_API_KEY: '<fake-openai>',
  OPENAI_IMAGE_MODEL: '<fake-model>',
  RUNWARE_API_KEY: '<fake-runware>',
  REPLICATE_API_TOKEN: '<fake-replicate>',
  PIXELLAB_API_KEY: '<fake-pixellab>',
  RD_API_KEY: '<fake-rd>',
}

test('parseEnv reads KEY=value lines, skips comments, strips quotes', () => {
  const text = [
    '# openai',
    'OPENAI_API_KEY=<fake-openai>',
    '',
    'export RD_API_KEY=<fake-rd>',
    'DOUBLE_QUOTED="<fake-double>"',
    "SINGLE_QUOTED='<fake-single>'",
    'not a pair',
  ].join('\r\n')
  assert.deepEqual(parseEnv(text), {
    OPENAI_API_KEY: '<fake-openai>',
    RD_API_KEY: '<fake-rd>',
    DOUBLE_QUOTED: '<fake-double>',
    SINGLE_QUOTED: '<fake-single>',
  })
})

test('readSecrets returns {} when the file is missing', () => {
  assert.deepEqual(readSecrets(tempDir()), {})
  const home = tempDir()
  write(path.join(home, 'secrets.env'), 'PIXELLAB_API_KEY=<fake-pixellab>\n')
  assert.equal(readSecrets(home).PIXELLAB_API_KEY, '<fake-pixellab>')
})

test('buildChildEnv injects only the named resources and strips the others', () => {
  const baseEnv = { PATH: '/bin', OPENAI_API_KEY: '<leaked-from-parent>', runware_api_key: '<lower>' }
  const { env, missing } = buildChildEnv({ config, secrets: fake, resourceIds: ['pixellab'], baseEnv })
  assert.deepEqual(missing, [])
  assert.equal(env.PATH, '/bin')
  assert.equal(env.PIXELLAB_API_KEY, '<fake-pixellab>')
  assert.ok(!('OPENAI_API_KEY' in env))
  assert.ok(!('runware_api_key' in env))
  assert.ok(!('RD_API_KEY' in env))
})

test('buildChildEnv carries optional env and reports missing keys', () => {
  const { env } = buildChildEnv({ config, secrets: fake, resourceIds: ['openai'], baseEnv: {} })
  assert.equal(env.OPENAI_IMAGE_MODEL, '<fake-model>')
  const result = buildChildEnv({ config, secrets: {}, resourceIds: ['openai', 'retrodiffusion'], baseEnv: {} })
  assert.deepEqual(result.missing, ['openai: OPENAI_API_KEY', 'retrodiffusion: RD_API_KEY'])
  assert.throws(() => buildChildEnv({ config, secrets: fake, resourceIds: ['nope'], baseEnv: {} }), /Unknown resource/)
})

test('execWithSecrets hands the filtered env to the child and returns its code', async () => {
  let seen
  const code = await execWithSecrets({
    config,
    secrets: fake,
    resourceIds: ['runware', 'replicate'],
    command: 'node',
    args: ['script.js'],
    baseEnv: { HOME: '/h' },
    spawnImpl: async (command, args, env) => {
      seen = { command, args, env }
      return 7
    },
  })
  assert.equal(code, 7)
  assert.equal(seen.command, 'node')
  assert.deepEqual(seen.args, ['script.js'])
  assert.deepEqual(Object.keys(seen.env).sort(), ['HOME', 'REPLICATE_API_TOKEN', 'RUNWARE_API_KEY'])
})

test('execWithSecrets refuses to run when a secret is missing', async () => {
  await assert.rejects(
    execWithSecrets({ config, secrets: {}, resourceIds: ['openai'], command: 'x', args: [], spawnImpl: async () => 0 }),
    /Missing secrets in secrets.env: openai: OPENAI_API_KEY/,
  )
  await assert.rejects(
    execWithSecrets({ config, secrets: fake, resourceIds: [], command: 'x', args: [] }),
    /needs --with/,
  )
})
