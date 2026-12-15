const fs = require('node:fs')
const path = require('node:path')
const { DEFAULTS, fleetHome } = require('./config')
const { parseToml } = require('./toml')

const TOP_KEYS = ['classes', 'routing', 'run', 'grill', 'resources', 'preference', 'routes', 'deny', 'roles']

function layerFile({ scope, home = fleetHome(), projectDir }) {
  if (scope === 'global') return path.join(home, 'config.toml')
  if (scope === 'project') {
    if (!projectDir) throw new Error('The project scope needs a project directory')
    return path.join(projectDir, '.agents', 'fleet.toml')
  }
  throw new Error(`Unknown config scope "${scope}": use global or project`)
}

function isTable(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isStringList(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.length > 0)
}

// Checks one config layer (already parsed). Shape errors reject the file; unknown names warn.
function validateConfigData(data) {
  const errors = []
  const warnings = []
  if (!isTable(data)) return { errors: ['not a TOML table'], warnings }
  for (const key of Object.keys(data)) {
    if (!TOP_KEYS.includes(key)) warnings.push(`unknown key "${key}"`)
  }
  if ('classes' in data && !isStringList(data.classes)) errors.push('classes must be a list of names')
  const classes = new Set([...DEFAULTS.classes, ...(isStringList(data.classes) ? data.classes : [])])

  if ('routing' in data) {
    const routing = data.routing
    if (!isTable(routing)) errors.push('[routing] must be a table')
    else {
      if ('margin' in routing && !(typeof routing.margin === 'number' && routing.margin >= 0 && routing.margin <= 1)) {
        errors.push('routing.margin must be a number from 0 to 1')
      }
      if ('maxAgeDays' in routing && !(typeof routing.maxAgeDays === 'number' && routing.maxAgeDays > 0)) {
        errors.push('routing.maxAgeDays must be a positive number')
      }
    }
  }

  if ('roles' in data) {
    if (!isTable(data.roles)) errors.push('[roles] must be a table')
    else {
      for (const [role, cls] of Object.entries(data.roles)) {
        if (typeof cls !== 'string') errors.push(`roles.${role} must be a class name`)
        else if (!classes.has(cls)) warnings.push(`roles.${role}: unknown class "${cls}"`)
      }
    }
  }

  if ('routes' in data) {
    if (!isTable(data.routes)) errors.push('[routes] must be a table')
    else {
      for (const [cls, route] of Object.entries(data.routes)) {
        if (!classes.has(cls)) warnings.push(`routes: unknown class "${cls}"`)
        if (!isTable(route)) {
          errors.push(`routes."${cls}" must be a table`)
          continue
        }
        for (const key of ['pin', 'deny']) {
          if (key in route && !isStringList(route[key])) errors.push(`routes."${cls}".${key} must be a list of refs`)
        }
      }
    }
  }

  if ('deny' in data) {
    if (!isTable(data.deny)) errors.push('[deny] must be a table')
    else {
      for (const key of ['resources', 'models']) {
        if (key in data.deny && !isStringList(data.deny[key])) errors.push(`deny.${key} must be a list of names`)
      }
    }
  }

  if ('resources' in data) {
    if (!isTable(data.resources)) errors.push('[resources] must be a table')
    else {
      for (const [id, resource] of Object.entries(data.resources)) {
        if (!isTable(resource)) {
          errors.push(`resources.${id} must be a table`)
          continue
        }
        if (!(id in DEFAULTS.resources) && !resource.kind) warnings.push(`resources.${id}: not a built-in resource and no kind`)
        if ('tier' in resource && typeof resource.tier !== 'string') errors.push(`resources.${id}.tier must be a plan id`)
        if ('models' in resource && !isStringList(resource.models)) errors.push(`resources.${id}.models must be a list of names`)
      }
    }
  }

  if ('grill' in data) {
    const grill = data.grill
    if (!isTable(grill)) errors.push('[grill] must be a table')
    else {
      const max = Number.isInteger(grill.maxRounds) ? grill.maxRounds : DEFAULTS.grill.maxRounds
      if ('rounds' in grill && !(Number.isInteger(grill.rounds) && grill.rounds >= 1 && grill.rounds <= max)) {
        errors.push(`grill.rounds must be a whole number from 1 to ${max}`)
      }
      if ('reviewers' in grill && !(Number.isInteger(grill.reviewers) && grill.reviewers >= 1 && grill.reviewers <= 2)) {
        errors.push('grill.reviewers must be 1 or 2')
      }
      if ('panel' in grill && !(Array.isArray(grill.panel) && isStringList(grill.panel.length ? grill.panel : ['x']))) {
        errors.push('grill.panel must be a list of refs')
      }
    }
  }
  return { errors, warnings }
}

// Parses TOML text with fleet's reader, then checks its shape.
function validateConfigText(text, source = 'config') {
  let data
  try {
    data = parseToml(text, source)
  } catch (error) {
    return { errors: [error.message], warnings: [], data: null }
  }
  return { ...validateConfigData(data), data }
}

// Writes a config layer after validation. The file it replaces is kept as <file>.bak.
function writeConfigLayer({ file, text }) {
  const report = validateConfigText(text, file)
  if (report.errors.length) return { ...report, written: false, file }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  let backup = null
  if (fs.existsSync(file)) {
    backup = `${file}.bak`
    fs.copyFileSync(file, backup)
  }
  fs.writeFileSync(file, text.replace(/\r\n/g, '\n'))
  return { ...report, written: true, file, backup }
}

// The defaults and each config file as text and data, for display. A file that does not parse
// is reported with its error instead of failing.
function describeLayers({ home = fleetHome(), projectDir } = {}) {
  const layers = [{ name: 'defaults', file: null, exists: true, data: DEFAULTS }]
  const files = [['global', layerFile({ scope: 'global', home })]]
  if (projectDir) files.push(['project', layerFile({ scope: 'project', projectDir })])
  for (const [name, file] of files) {
    const layer = { name, file, exists: fs.existsSync(file) }
    if (layer.exists) {
      layer.text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
      const report = validateConfigText(layer.text, file)
      layer.data = report.data
      layer.errors = report.errors
      layer.warnings = report.warnings
    }
    layers.push(layer)
  }
  return { home, projectDir: projectDir ?? null, layers }
}

module.exports = { describeLayers, layerFile, validateConfigData, validateConfigText, writeConfigLayer }
