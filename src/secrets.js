const fs = require('node:fs')
const path = require('node:path')

// Parses KEY=value lines. Comments (#) and blank lines are skipped; one pair of matching
// surrounding quotes is removed. Values are never logged by fleet.
function parseEnv(text) {
  const out = {}
  for (const rawLine of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!match) continue
    let value = match[2]
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.endsWith(value[0])) {
      value = value.slice(1, -1)
    }
    out[match[1]] = value
  }
  return out
}

function secretsFile(home) {
  return path.join(home, 'secrets.env')
}

function readSecrets(home) {
  const file = secretsFile(home)
  if (!fs.existsSync(file)) return {}
  return parseEnv(fs.readFileSync(file, 'utf8'))
}

// Every env var name fleet treats as belonging to some resource.
function allSecretNames(config) {
  const names = new Set()
  for (const resource of Object.values(config.resources)) {
    for (const name of [...(resource.secrets ?? []), ...(resource.optionalEnv ?? [])]) {
      names.add(name)
    }
  }
  return names
}

// The environment for a child process: the parent env with every known resource secret
// removed, then only the named resources' secrets added back from the secrets file.
function buildChildEnv({ config, secrets, resourceIds, baseEnv = process.env }) {
  const env = { ...baseEnv }
  for (const name of allSecretNames(config)) {
    for (const key of Object.keys(env)) {
      if (key.toUpperCase() === name.toUpperCase()) delete env[key]
    }
  }
  const missing = []
  for (const id of resourceIds) {
    const resource = config.resources[id]
    if (!resource) throw new Error(`Unknown resource "${id}". Known: ${Object.keys(config.resources).join(', ')}`)
    for (const name of resource.secrets ?? []) {
      if (secrets[name]) env[name] = secrets[name]
      else missing.push(`${id}: ${name}`)
    }
    for (const name of resource.optionalEnv ?? []) {
      if (secrets[name]) env[name] = secrets[name]
    }
  }
  return { env, missing }
}

module.exports = { allSecretNames, buildChildEnv, parseEnv, readSecrets, secretsFile }
