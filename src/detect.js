const fs = require('node:fs')
const path = require('node:path')
const { orca } = require('./orca')
const { runCommand } = require('./proc')
const { checkLiveness } = require('./providers')

// Reads a login check's output. Only a yes/no/unknown leaves this function: account
// details printed by the agent CLI are never stored.
function parseLogin(parse, reply) {
  if (reply.code === null) return { login: 'unknown', reason: `login check did not run (${reply.error})` }
  if (parse === 'claude-json') {
    try {
      const json = JSON.parse(reply.stdout)
      if (typeof json.loggedIn === 'boolean') return { login: json.loggedIn ? 'yes' : 'no' }
    } catch {
      // fall through
    }
    return { login: 'unknown', reason: 'unreadable `claude auth status` output' }
  }
  if (parse === 'exit-code') {
    if (reply.code === 0) return { login: 'yes' }
    if (reply.code === 1) return { login: 'no' }
    return { login: 'unknown', reason: `login check exited ${reply.code}` }
  }
  return { login: 'unknown', reason: 'no login check defined' }
}

async function checkLogin(resource, { run = runCommand, env = process.env } = {}) {
  if (!resource.login) return { login: 'unknown', reason: 'no login check defined' }
  const reply = await run(resource.login.command, resource.login.args, { env, timeoutMs: 30000 })
  return parseLogin(resource.login.parse, reply)
}

function normalizeModels(result) {
  return (result.models ?? []).map((model) => ({
    id: model.id,
    default: Boolean(model.isDefault),
    efforts: (model.efforts ?? []).map((effort) => effort.value).filter(Boolean),
  }))
}

async function detectAgents(config, deps) {
  const agentIds = Object.entries(config.resources).filter(([, r]) => r.kind === 'agent')
  const out = {}
  let installed
  try {
    installed = (await orca(['agent', 'installed'], deps)).agents ?? []
  } catch (error) {
    for (const [id, resource] of agentIds) {
      out[id] = baseEntry(resource, { available: false, reason: `Orca unavailable: ${error.message}` })
    }
    return { agents: out, ignored: [] }
  }
  const installedIds = new Set(installed.map((agent) => agent.id))
  const known = new Set(agentIds.map(([, r]) => r.orcaAgent || r.id))
  const ignored = [...installedIds].filter((id) => !known.has(id))

  await Promise.all(agentIds.map(async ([id, resource]) => {
    const orcaId = resource.orcaAgent || id
    if (!installedIds.has(orcaId)) {
      out[id] = baseEntry(resource, { available: false, reason: `not installed in Orca (${orcaId})` })
      return
    }
    const [models, login] = await Promise.all([
      orca(['agent', 'models', '--agent', orcaId], deps).then(normalizeModels, (error) => ({ error: error.message })),
      checkLogin(resource, deps),
    ])
    const entry = baseEntry(resource, { orcaAgent: orcaId, login: login.login })
    if (login.reason) entry.loginNote = login.reason
    if (models.error) {
      entry.models = []
      entry.modelsError = models.error
    } else {
      entry.models = models
    }
    entry.available = login.login !== 'no' && entry.models.length > 0
    if (login.login === 'no') entry.reason = 'not logged in'
    else if (!entry.models.length) entry.reason = 'no models listed'
    out[id] = entry
  }))
  return { agents: out, ignored }
}

async function detectApis(config, secrets, { fetchImpl, network = true } = {}) {
  const out = {}
  const apis = Object.entries(config.resources).filter(([, r]) => r.kind === 'api')
  await Promise.all(apis.map(async ([id, resource]) => {
    const keys = {}
    for (const name of resource.secrets ?? []) keys[name] = secrets[name] ? 'present' : 'missing'
    const missing = Object.values(keys).includes('missing')
    const entry = baseEntry(resource, { keys, models: (resource.models ?? []).map((m) => ({ id: m })) })
    if (missing) {
      entry.available = false
      entry.reason = 'key missing'
    } else if (!network) {
      entry.liveness = { status: 'unchecked', detail: 'network checks skipped' }
      entry.available = true
    } else {
      const key = secrets[(resource.secrets ?? [])[0]]
      entry.liveness = await checkLiveness(id, key, { fetchImpl })
      entry.available = entry.liveness.status !== 'invalid'
      if (!entry.available) entry.reason = 'key rejected'
    }
    out[id] = entry
  }))
  return out
}

function baseEntry(resource, extra) {
  return { kind: resource.kind, billing: resource.billing, ...(resource.tier ? { tier: resource.tier } : {}), ...extra }
}

function diffModels(previous, current) {
  const added = {}
  const removed = {}
  for (const [id, entry] of Object.entries(current)) {
    const before = previous?.resources?.[id]
    if (!before || !Array.isArray(before.models) || !Array.isArray(entry.models)) continue
    const old = new Set(before.models.map((m) => m.id))
    const now = new Set(entry.models.map((m) => m.id))
    const plus = [...now].filter((m) => !old.has(m))
    const minus = [...old].filter((m) => !now.has(m))
    if (plus.length) added[id] = plus
    if (minus.length) removed[id] = minus
  }
  return { added, removed }
}

function inventoryFile(home) {
  return path.join(home, 'inventory.json')
}

function readInventory(home) {
  const file = inventoryFile(home)
  if (!fs.existsSync(file)) return null
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

async function detect({ config, secrets, deps = {}, now = new Date(), write = true }) {
  const [{ agents, ignored }, apis] = await Promise.all([
    detectAgents(config, deps),
    detectApis(config, secrets, deps),
  ])
  const resources = {}
  for (const id of Object.keys(config.resources)) resources[id] = agents[id] ?? apis[id]
  const previous = readInventory(config.home)
  const inventory = {
    version: 1,
    detectedAt: now.toISOString(),
    resources,
    ignoredAgents: ignored,
    changes: diffModels(previous, resources),
  }
  if (write) {
    fs.mkdirSync(config.home, { recursive: true })
    fs.writeFileSync(inventoryFile(config.home), `${JSON.stringify(inventory, null, 2)}\n`)
  }
  return inventory
}

function formatInventory(inventory) {
  const lines = [`Inventory (${inventory.detectedAt})`]
  for (const [id, entry] of Object.entries(inventory.resources)) {
    const mark = entry.available ? 'ok ' : '-- '
    const bits = [`${entry.kind}/${entry.billing}`]
    if (entry.login) bits.push(`login: ${entry.login}`)
    if (entry.keys) bits.push(`keys: ${Object.entries(entry.keys).map(([k, v]) => `${k} ${v}`).join(', ')}`)
    if (entry.liveness) bits.push(`liveness: ${entry.liveness.status}${entry.liveness.http ? ` (${entry.liveness.http})` : ''}`)
    if (entry.kind === 'agent' && entry.models?.length) {
      const def = entry.models.find((m) => m.default)
      bits.push(`${entry.models.length} models${def ? `, default ${def.id}` : ''}`)
    }
    if (entry.reason) bits.push(entry.reason)
    lines.push(`${mark}${id.padEnd(15)} ${bits.join('; ')}`)
  }
  if (inventory.ignoredAgents.length) lines.push(`Ignored Orca agents (not configured): ${inventory.ignoredAgents.join(', ')}`)
  for (const [label, map] of [['New models', inventory.changes.added], ['Vanished models', inventory.changes.removed]]) {
    for (const [id, models] of Object.entries(map)) lines.push(`${label} on ${id}: ${models.join(', ')}`)
  }
  return lines.join('\n')
}

module.exports = {
  checkLogin,
  detect,
  detectAgents,
  detectApis,
  diffModels,
  formatInventory,
  inventoryFile,
  parseLogin,
  readInventory,
}
