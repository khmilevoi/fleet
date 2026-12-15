const crypto = require('node:crypto')

// One cheap, read-only authenticated call per provider: nothing is generated.
// Sources (read 2026-12-15):
//   openai         https://developers.openai.com/api/reference/resources/models/methods/list
//   runware        https://runware.ai/docs/models-api/account-management.md
//   replicate      https://replicate.com/docs/reference/http
//   pixellab       https://api.pixellab.ai/v2/openapi.json
//   retrodiffusion https://github.com/Retro-Diffusion/api-examples
const LIVENESS = {
  openai: (key) => ({
    method: 'GET',
    url: 'https://api.openai.com/v1/models',
    headers: { Authorization: `Bearer ${key}` },
  }),
  runware: (key) => ({
    method: 'POST',
    url: 'https://api.runware.ai/v1',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([
      { taskType: 'accountManagement', taskUUID: crypto.randomUUID(), operation: 'getDetails' },
    ]),
    // Runware may answer 200 with an errors array.
    check: (json) => !(json && Array.isArray(json.errors) && json.errors.length),
  }),
  replicate: (key) => ({
    method: 'GET',
    url: 'https://api.replicate.com/v1/account',
    headers: { Authorization: `Bearer ${key}` },
  }),
  pixellab: (key) => ({
    method: 'GET',
    url: 'https://api.pixellab.ai/v2/balance',
    headers: { Authorization: `Bearer ${key}` },
  }),
  retrodiffusion: (key) => ({
    method: 'GET',
    url: 'https://api.retrodiffusion.ai/v2/inferences/credits',
    headers: { 'X-RD-Token': key },
  }),
}

// Returns { status: 'ok' | 'invalid' | 'error' | 'unchecked', http?, detail? }.
// Never returns the key or the response body.
async function checkLiveness(id, key, { fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const build = LIVENESS[id]
  if (!build) return { status: 'unchecked', detail: 'no liveness call defined' }
  const request = build(key)
  const signal = AbortSignal.timeout(timeoutMs)
  let response
  try {
    response = await fetchImpl(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal,
    })
  } catch (error) {
    return { status: 'error', detail: `network: ${error.name || 'error'}` }
  }
  const http = response.status
  if (http === 401 || http === 403) return { status: 'invalid', http }
  if (http < 200 || http >= 300) return { status: 'error', http }
  if (request.check) {
    let json = null
    try {
      json = await response.json()
    } catch {
      json = null
    }
    if (!request.check(json)) return { status: 'invalid', http, detail: 'provider returned errors' }
  }
  return { status: 'ok', http }
}

module.exports = { LIVENESS, checkLiveness }
