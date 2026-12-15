const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { parseToml } = require('./toml')

const TEXT_CLASSES = ['plan', 'implement', 'review', 'debug', 'ui', 'research', 'docs', 'mechanical']
const MEDIA_CLASSES = ['image.generate', 'image.edit', 'sprite.pixel', 'sprite.animate']

// Built-in defaults. Global config.toml and the project fleet.toml are layered on top.
// `scoreAs` names the model whose benchmark score stands for a resource on a class when the
// resource serves that class with a different model than it runs as (Codex draws images with
// OpenAI's image model while the worker runs a GPT text model).
const DEFAULTS = {
  classes: [...TEXT_CLASSES, ...MEDIA_CLASSES],
  routing: {
    margin: 0.05,
    maxAgeDays: 365,
  },
  run: {
    apiDriver: 'claude',
  },
  // fleet grill: rounds default and hard ceiling, reviewers per round, optional fixed panel
  // (reviewer refs), author and coordinator refs. Empty means "taken from fleet route".
  grill: {
    rounds: 3,
    maxRounds: 5,
    reviewers: 2,
    panel: [],
    author: '',
    coordinator: '',
  },
  resources: {
    claude: {
      vendor: 'anthropic',
      kind: 'agent',
      billing: 'subscription',
      orcaAgent: 'claude',
      login: { command: 'claude', args: ['auth', 'status', '--json'], parse: 'claude-json' },
      capabilities: [...TEXT_CLASSES],
    },
    codex: {
      vendor: 'openai',
      kind: 'agent',
      billing: 'subscription',
      orcaAgent: 'codex',
      login: { command: 'codex', args: ['login', 'status'], parse: 'exit-code' },
      capabilities: [...TEXT_CLASSES, 'image.generate', 'image.edit'],
      scoreAs: { 'image.generate': 'gpt-image-2', 'image.edit': 'gpt-image-2' },
    },
    antigravity: {
      vendor: 'google',
      kind: 'agent',
      billing: 'subscription',
      orcaAgent: 'antigravity',
      login: { command: 'agy', args: ['login', '--status'], parse: 'exit-code' },
      capabilities: [...TEXT_CLASSES],
    },
    openai: {
      vendor: 'openai',
      kind: 'api',
      billing: 'pay-per-call',
      secrets: ['OPENAI_API_KEY'],
      optionalEnv: ['OPENAI_IMAGE_MODEL'],
      capabilities: ['image.generate', 'image.edit'],
      models: ['gpt-image-2'],
    },
    runware: {
      vendor: 'runware',
      kind: 'api',
      billing: 'pay-per-call',
      secrets: ['RUNWARE_API_KEY'],
      capabilities: ['image.generate', 'image.edit'],
      models: [],
    },
    replicate: {
      vendor: 'replicate',
      kind: 'api',
      billing: 'pay-per-call',
      secrets: ['REPLICATE_API_TOKEN'],
      capabilities: ['image.generate', 'image.edit'],
      models: [],
    },
    pixellab: {
      vendor: 'pixellab',
      kind: 'api',
      billing: 'pay-per-call',
      secrets: ['PIXELLAB_API_KEY'],
      optionalEnv: ['PIXELLAB_USD_PER_GENERATION'],
      capabilities: ['sprite.pixel', 'sprite.animate'],
      models: ['pixellab'],
    },
    retrodiffusion: {
      vendor: 'retrodiffusion',
      kind: 'api',
      billing: 'pay-per-call',
      secrets: ['RD_API_KEY'],
      capabilities: ['sprite.pixel'],
      models: ['retrodiffusion'],
    },
  },
  // Default order for classes no benchmark covers: earlier wins among equals.
  preference: {
    'sprite.pixel': ['pixellab', 'retrodiffusion'],
    'sprite.animate': ['pixellab'],
    'image.generate': ['codex', 'openai', 'runware', 'replicate'],
    'image.edit': ['codex', 'openai', 'runware', 'replicate'],
  },
  routes: {},
  deny: { resources: [], models: [] },
  roles: {},
}

function fleetHome(env = process.env) {
  return env.FLEET_HOME || path.join(os.homedir(), '.agents', 'fleet')
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// Tables merge key by key; arrays and scalars from the later layer replace the earlier ones.
function deepMerge(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return structuredClone(override)
  }
  const out = structuredClone(base)
  for (const [key, value] of Object.entries(override)) {
    out[key] = key in out ? deepMerge(out[key], value) : structuredClone(value)
  }
  return out
}

function readTomlIfExists(file) {
  if (!file || !fs.existsSync(file)) return null
  return parseToml(fs.readFileSync(file, 'utf8'), file)
}

// Returns the merged config plus the raw override layers (routes/deny are applied per layer,
// global first, then project).
function loadConfig({ home = fleetHome(), projectDir } = {}) {
  const globalFile = path.join(home, 'config.toml')
  const projectFile = projectDir ? path.join(projectDir, '.agents', 'fleet.toml') : null
  const layers = []
  const globalLayer = readTomlIfExists(globalFile)
  if (globalLayer) layers.push({ name: 'global', file: globalFile, data: globalLayer })
  const projectLayer = readTomlIfExists(projectFile)
  if (projectLayer) layers.push({ name: 'project', file: projectFile, data: projectLayer })

  let merged = structuredClone(DEFAULTS)
  for (const layer of layers) {
    const data = { ...layer.data }
    // Extra classes add to the vocabulary rather than replace it.
    if (Array.isArray(data.classes)) {
      data.classes = [...new Set([...merged.classes, ...data.classes])]
    }
    merged = deepMerge(merged, data)
  }
  merged.layers = layers
  merged.home = home
  return merged
}

module.exports = {
  DEFAULTS,
  MEDIA_CLASSES,
  TEXT_CLASSES,
  deepMerge,
  fleetHome,
  loadConfig,
}
