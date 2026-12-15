const { indexScores } = require('./bench')
const { multiplierFor } = require('./plans')

function resolveClass(config, name) {
  if (config.classes.includes(name)) return { cls: name }
  const mapped = config.roles?.[name]
  if (mapped && config.classes.includes(mapped)) return { cls: mapped, role: name }
  throw new Error(`Unknown class or role "${name}". Classes: ${config.classes.join(', ')}`)
}

function parseRef(ref) {
  const [main, effort] = String(ref).split('@')
  const [resource, ...rest] = main.split('/')
  return { resource, model: rest.length ? rest.join('/') : null, effort: effort || null }
}

function matches(ref, candidate) {
  const { resource, model } = parseRef(ref)
  if (resource !== candidate.resource) return false
  return model === null || model === candidate.model
}

// deny and pin lists from each config layer, global first, then project.
function overrideLayers(config, cls) {
  return (config.layers ?? []).map((layer) => ({
    name: layer.name,
    denyResources: layer.data.deny?.resources ?? [],
    denyModels: [...(layer.data.deny?.models ?? []), ...(layer.data.routes?.[cls]?.deny ?? [])],
    pin: layer.data.routes?.[cls]?.pin ?? [],
  }))
}

function average(values) {
  return values.reduce((sum, v) => sum + v, 0) / values.length
}

function candidateModels(id, resource, entry, cls) {
  const scoreAs = resource.scoreAs?.[cls]
  if (resource.kind === 'agent') {
    const models = (entry.models ?? []).map((m) => m.id)
    const fallback = (entry.models ?? []).find((m) => m.default)?.id ?? models[0]
    if (scoreAs) return [{ model: fallback, scoreModel: scoreAs }]
    return models.map((model) => ({ model, scoreModel: model, isDefault: model === fallback }))
  }
  const models = resource.models?.length ? resource.models : [null]
  return models.map((model) => ({ model, scoreModel: model }))
}

function buildRoute({ config, inventory, bench, cls, now = new Date(), plans = null }) {
  const { index, stale } = indexScores(bench, { now, maxAgeDays: config.routing.maxAgeDays })
  const classScores = index[cls] ?? {}
  const preference = config.preference?.[cls] ?? []
  const layers = overrideLayers(config, cls)
  const excluded = []
  let candidates = []

  for (const [id, resource] of Object.entries(config.resources)) {
    if (!(resource.capabilities ?? []).includes(cls)) continue
    const entry = inventory?.resources?.[id]
    if (!entry) {
      excluded.push({ ref: id, reason: 'not in inventory (run `fleet detect`)' })
      continue
    }
    if (!entry.available) {
      excluded.push({ ref: id, reason: entry.reason || 'unavailable' })
      continue
    }
    const deniedBy = layers.find((l) => l.denyResources.includes(id))
    if (deniedBy) {
      excluded.push({ ref: id, reason: `denied by ${deniedBy.name} config` })
      continue
    }
    const options = candidateModels(id, resource, entry, cls)
    const scored = options.filter((o) => classScores[o.scoreModel])
    // An agent with scored models offers those; otherwise only its default model, unscored.
    const picked = resource.kind === 'agent' && !resource.scoreAs?.[cls]
      ? (scored.length ? scored : options.filter((o) => o.isDefault))
      : options
    for (const option of picked) {
      const scores = classScores[option.scoreModel] ?? []
      const candidate = {
        ref: option.model && option.model !== id ? `${id}/${option.model}` : id,
        resource: id,
        model: option.model,
        kind: resource.kind,
        billing: resource.billing,
        quality: scores.length ? average(scores.map((s) => s.normalized)) : null,
        scores,
        effort: null,
        notes: [],
      }
      if (option.scoreModel && option.scoreModel !== option.model && scores.length) {
        candidate.notes.push(`scored as ${option.scoreModel}`)
      }
      const denied = layers.find((l) => l.denyModels.some((ref) => matches(ref, candidate)))
      if (denied) {
        excluded.push({ ref: candidate.ref, reason: `denied by ${denied.name} config` })
        continue
      }
      candidates.push(candidate)
    }
  }

  const prefIndex = (c) => {
    const i = preference.indexOf(c.resource)
    return i === -1 ? preference.length : i
  }
  const billingRank = (c) => (c.billing === 'subscription' ? 0 : 1)
  const best = Math.max(...candidates.map((c) => c.quality ?? -Infinity))
  const margin = config.routing.margin
  const inMargin = (c) => c.quality !== null && c.quality >= best - margin

  candidates.sort((a, b) => {
    const groupA = inMargin(a) ? 0 : a.quality !== null ? 1 : 2
    const groupB = inMargin(b) ? 0 : b.quality !== null ? 1 : 2
    if (groupA !== groupB) return groupA - groupB
    if (groupA !== 1 && billingRank(a) !== billingRank(b)) return billingRank(a) - billingRank(b)
    if (groupA !== 2 && a.quality !== b.quality) return b.quality - a.quality
    if (prefIndex(a) !== prefIndex(b)) return prefIndex(a) - prefIndex(b)
    if (billingRank(a) !== billingRank(b)) return billingRank(a) - billingRank(b)
    return a.ref.localeCompare(b.ref)
  })

  for (const c of candidates) {
    if (c.quality === null) {
      c.notes.unshift(preference.includes(c.resource)
        ? `no benchmark score; default preference #${prefIndex(c) + 1}`
        : 'no benchmark score')
    } else {
      const pct = (c.quality * 100).toFixed(1)
      c.notes.unshift(`quality ${pct}% of leader (${c.scores.map((s) => `${s.source} ${s.score}`).join(', ')})`)
      if (inMargin(c)) c.notes.push(`within ${margin * 100}% margin of best`)
    }
    c.notes.push(c.billing)
  }

  candidates = preferSubscriptionValue({ candidates, config, plans, now, isTied: inMargin })

  // Pins: each layer moves its pinned candidates to the front, in pin order; project last wins.
  for (const layer of layers) {
    if (!layer.pin.length) continue
    const pinned = []
    for (const ref of layer.pin) {
      const { effort } = parseRef(ref)
      for (const c of candidates.filter((x) => matches(ref, x) && !pinned.includes(x))) {
        if (effort) c.effort = effort
        c.notes.push(`pinned by ${layer.name} config`)
        pinned.push(c)
      }
    }
    candidates = [...pinned, ...candidates.filter((c) => !pinned.includes(c))]
  }

  return {
    class: cls,
    candidates,
    excluded,
    staleScores: stale.filter((s) => (bench.sources.find((x) => x.id === s.source)?.classes ?? []).includes(cls)).length,
  }
}

// Routing rule step 3, tie-break: subscription candidates within the margin are a tie on quality.
// Those with a plan measurement for the user's plan (resources.<id>.tier) and their model swap
// slots so the higher multiplier goes first; candidates without data keep their slots.
function preferSubscriptionValue({ candidates, config, plans, now, isTied }) {
  if (!plans) return candidates
  const tied = candidates.filter((c) => c.billing === 'subscription' && isTied(c))
  const measured = []
  for (const c of tied) {
    const plan = config.resources[c.resource]?.tier
    const entry = multiplierFor(plans, { resource: c.resource, plan, model: c.model, now, maxAgeDays: config.routing.maxAgeDays })
    if (!entry) continue
    c.notes.push(`plan ${plan}: x${entry.multiplier.toFixed(1)} API value on ${c.model} (${entry.date})`)
    measured.push({ c, multiplier: entry.multiplier })
  }
  if (measured.length < 2) return candidates
  const slots = measured.map((m) => candidates.indexOf(m.c))
  const reordered = [...measured].sort((a, b) => b.multiplier - a.multiplier)
  const out = [...candidates]
  reordered.forEach((m, i) => {
    out[slots[i]] = m.c
    const passed = measured.slice(0, measured.indexOf(m)).filter((x) => reordered.indexOf(x) > i)
    if (passed.length) m.c.notes.push(`ahead of ${passed.map((x) => x.c.ref).join(', ')} on subscription value`)
  })
  return out
}

function formatRoute(route) {
  const lines = [`${route.class}${route.role ? ` (role ${route.role})` : ''}:`]
  if (!route.candidates.length) lines.push('  (no available candidate)')
  route.candidates.forEach((c, i) => {
    lines.push(`  ${i + 1}. ${c.ref}${c.effort ? `@${c.effort}` : ''} — ${c.notes.join('; ')}`)
  })
  for (const x of route.excluded) lines.push(`  x ${x.ref} — ${x.reason}`)
  if (route.staleScores) lines.push(`  (${route.staleScores} stale score(s) ignored)`)
  return lines.join('\n')
}

module.exports = { buildRoute, formatRoute, parseRef, resolveClass }
