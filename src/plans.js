const fs = require('node:fs')
const path = require('node:path')

const PLANS_SEED = path.join(__dirname, '..', 'data', 'plans.json')
const DATE = /^\d{4}-\d{2}-\d{2}$/
// A stored multiplier may be rounded; it must stay this close to api_equivalent / price.
const MULTIPLIER_TOLERANCE = 0.051

function plansFile(home) {
  return path.join(home, 'plans.json')
}

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

// Checks a plans document. Returns { errors, warnings }.
function validatePlans(doc, { resources } = {}) {
  const errors = []
  const warnings = []
  if (!doc || typeof doc !== 'object') return { errors: ['not a JSON object'], warnings }
  if (doc.version !== 1) errors.push('version must be 1')
  if (!Array.isArray(doc.plans)) errors.push('plans must be an array')
  if (errors.length) return { errors, warnings }
  const seen = new Set()
  for (const [i, entry] of doc.plans.entries()) {
    const where = `plans[${i}]`
    for (const field of ['plan', 'provider', 'resource', 'model', 'method']) {
      if (typeof entry[field] !== 'string' || !entry[field].trim()) errors.push(`${where}: ${field} is required`)
    }
    if (!isNumber(entry.price_month_usd) || entry.price_month_usd <= 0) errors.push(`${where}: price_month_usd must be a positive number`)
    if (!isNumber(entry.api_equivalent_usd) || entry.api_equivalent_usd <= 0) errors.push(`${where}: api_equivalent_usd must be a positive number`)
    if (!isNumber(entry.multiplier)) {
      errors.push(`${where}: multiplier must be a number`)
    } else if (isNumber(entry.api_equivalent_usd) && isNumber(entry.price_month_usd) && entry.price_month_usd > 0) {
      const expected = entry.api_equivalent_usd / entry.price_month_usd
      if (Math.abs(expected - entry.multiplier) > MULTIPLIER_TOLERANCE) {
        errors.push(`${where}: multiplier ${entry.multiplier} != api_equivalent_usd / price_month_usd (${expected.toFixed(2)})`)
      }
    }
    if (!/^https?:\/\//.test(entry.source ?? '')) errors.push(`${where}: source must be a URL`)
    if (!DATE.test(entry.date ?? '')) errors.push(`${where}: date must be YYYY-MM-DD`)
    if (resources && entry.resource && !resources.includes(entry.resource)) warnings.push(`${where}: unknown resource ${entry.resource}`)
    const key = [entry.resource, entry.plan, entry.model, entry.source].join('|')
    if (seen.has(key)) errors.push(`${where}: duplicate of an earlier entry (resource, plan, model, source)`)
    seen.add(key)
  }
  return { errors, warnings }
}

function loadPlans(home) {
  const file = home && fs.existsSync(plansFile(home)) ? plansFile(home) : PLANS_SEED
  return { file, plans: JSON.parse(fs.readFileSync(file, 'utf8')) }
}

// Validates an input document and writes it as the active plans.json.
function refreshPlans({ home, input, resources, write = true }) {
  const plans = JSON.parse(fs.readFileSync(input, 'utf8'))
  const report = validatePlans(plans, { resources })
  if (!report.errors.length && write) {
    fs.mkdirSync(home, { recursive: true })
    fs.writeFileSync(plansFile(home), `${JSON.stringify(plans, null, 2)}\n`)
  }
  return { plans, ...report }
}

function ageDays(date, now) {
  return (now.getTime() - Date.parse(`${date}T00:00:00Z`)) / 86400000
}

// Fresh entries only (older than maxAgeDays are dropped), newest first.
function freshPlans(doc, { now = new Date(), maxAgeDays = 365 } = {}) {
  return (doc?.plans ?? [])
    .filter((entry) => DATE.test(entry.date ?? '') && ageDays(entry.date, now) <= maxAgeDays)
    .sort((a, b) => b.date.localeCompare(a.date))
}

// The newest fresh measurement for one resource, plan and model, or null.
function multiplierFor(doc, { resource, plan, model, now, maxAgeDays }) {
  if (!plan || !model) return null
  return freshPlans(doc, { now, maxAgeDays })
    .find((e) => e.resource === resource && e.plan === plan && e.model === model) ?? null
}

function money(value) {
  return `$${Math.round(value).toLocaleString('en-US')}`
}

// A comparison table: plan, model, price, API equivalent, multiplier, source and date.
function formatPlans(doc, { model, now = new Date(), maxAgeDays = 365 } = {}) {
  const entries = (doc?.plans ?? [])
    .filter((e) => !model || e.model === model)
    .sort((a, b) => b.multiplier - a.multiplier || a.plan.localeCompare(b.plan))
  if (!entries.length) {
    return model
      ? `No plan measurements for model ${model}.`
      : 'No plan measurements yet. Gaps stay empty: see data/RESEARCH.md.'
  }
  const rows = entries.map((e) => [
    e.plan,
    e.resource,
    e.model,
    money(e.price_month_usd),
    money(e.api_equivalent_usd),
    `x${e.multiplier.toFixed(1)}`,
    ageDays(e.date, now) > maxAgeDays ? `${e.date} (stale)` : e.date,
    e.source,
  ])
  const head = ['plan', 'resource', 'model', 'price/mo', 'API equiv/mo', 'multiplier', 'date', 'source']
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)))
  const line = (cells) => cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i]))).join('  ')
  return [line(head), ...rows.map(line)].join('\n')
}

module.exports = {
  PLANS_SEED,
  formatPlans,
  freshPlans,
  loadPlans,
  multiplierFor,
  plansFile,
  refreshPlans,
  validatePlans,
}
