const fs = require('node:fs')
const path = require('node:path')
const { TEXT_CLASSES } = require('./config')
const { NOT_IN_ORCA, inOrca } = require('./orca')
const { buildRoute, parseRef } = require('./route')
const { runTask, slugify } = require('./run')

const FLEET_BIN = path.join(__dirname, '..', 'bin', 'fleet.js')
const SEVERITIES = ['blocker', 'major', 'minor']
const MATERIAL = ['blocker', 'major']

const RUBRIC = `Severity rubric (use exactly one per finding):
- blocker: the input fails its stated goal, is wrong or unsafe, or cannot be used as it is
  (for code: incorrect behaviour, data loss, a security hole, it does not build or run).
- major: a significant defect a careful owner would fix before relying on it (missing case,
  unclear or contradictory requirement, untested risky path, wrong assumption).
- minor: wording, style, naming, nice-to-have improvements. When unsure between two levels,
  pick the lower one.`

// --- panel -------------------------------------------------------------------------------

function vendorOf(config, resource) {
  return config.resources[resource]?.vendor || resource
}

// An agent candidate from a ref such as `claude/claude-opus-5-5@high` (model defaults to the
// agent's default model). Throws when the agent is unknown or unavailable.
function candidateFromRef(config, inventory, ref) {
  const { resource, model, effort } = parseRef(ref)
  const res = config.resources[resource]
  if (!res || res.kind !== 'agent') throw new Error(`grill panel: ${ref} is not an agent resource`)
  const entry = inventory?.resources?.[resource]
  if (!entry?.available) throw new Error(`grill panel: ${resource} is unavailable (${entry?.reason || 'not in inventory'})`)
  const picked = model || (entry.models ?? []).find((m) => m.default)?.id || null
  return {
    ref: picked ? `${resource}/${picked}` : resource,
    resource,
    model: picked,
    effort: effort || null,
    kind: 'agent',
    billing: res.billing,
    vendor: vendorOf(config, resource),
  }
}

function agentCandidates(route, config) {
  return route.candidates
    .filter((c) => c.kind === 'agent')
    .map((c) => ({ ...c, vendor: vendorOf(config, c.resource) }))
}

// Reviewers for one round: rotate through the pool, distinct vendors first.
function pickReviewers(pool, perRound, round) {
  const picked = []
  const start = (round * perRound) % pool.length
  const order = pool.map((_, i) => pool[(start + i) % pool.length])
  for (const c of order) {
    if (picked.length < perRound && !picked.some((p) => p.vendor === c.vendor)) picked.push(c)
  }
  for (const c of order) {
    if (picked.length < perRound && !picked.includes(c)) picked.push(c)
  }
  return picked
}

// Chooses author, reviewer pool and per-round reviewers, and the budget. Throws when vendor
// diversity cannot be met: no round may have author and reviewer from the same vendor.
function planGrill({ config, inventory, bench, plans, cls, rounds, panel, author, now = new Date() }) {
  if (!TEXT_CLASSES.includes(cls) && !config.classes.includes(cls)) throw new Error(`Unknown class ${cls}`)
  if (!TEXT_CLASSES.includes(cls)) throw new Error(`grill works on text classes only, not ${cls}`)
  const g = config.grill
  const total = Number(rounds ?? g.rounds)
  if (!Number.isInteger(total) || total < 1) throw new Error('--rounds must be a positive integer')
  if (total > g.maxRounds) throw new Error(`--rounds ${total} is above the ceiling grill.maxRounds = ${g.maxRounds}`)

  const authorRef = author || g.author
  let authorCand
  if (authorRef) {
    authorCand = candidateFromRef(config, inventory, authorRef)
  } else {
    authorCand = agentCandidates(buildRoute({ config, inventory, bench, cls, now, plans }), config)[0]
    if (!authorCand) throw new Error(`No available agent to author class ${cls}`)
  }

  const panelRefs = panel?.length ? panel : g.panel
  let pool
  if (panelRefs?.length) {
    pool = panelRefs.map((ref) => candidateFromRef(config, inventory, ref))
    const same = pool.filter((c) => c.vendor === authorCand.vendor)
    if (same.length) {
      throw new Error(`Vendor diversity: reviewer ${same.map((c) => c.ref).join(', ')} shares vendor ${authorCand.vendor} with author ${authorCand.ref}`)
    }
  } else {
    const seen = new Set()
    pool = agentCandidates(buildRoute({ config, inventory, bench, cls: 'review', now, plans }), config)
      .filter((c) => c.vendor !== authorCand.vendor)
      .filter((c) => !seen.has(c.resource) && seen.add(c.resource))
  }
  if (!pool.length) {
    throw new Error(`Vendor diversity: no available reviewer from a vendor other than ${authorCand.vendor} (author ${authorCand.ref}). Log in to another agent or set --panel.`)
  }
  const perRound = Math.max(1, Math.min(Number(g.reviewers) || 1, 2, pool.length))
  const schedule = Array.from({ length: total }, (_, r) => pickReviewers(pool, perRound, r).map((c) => c.ref))
  const sessions = total * (perRound + 1) + 1
  return {
    cls,
    rounds: total,
    perRound,
    author: strip(authorCand),
    pool: pool.map(strip),
    schedule,
    vendors: [...new Set([authorCand.vendor, ...pool.map((c) => c.vendor)])],
    budget: { sessions, text: `up to ${total} round(s) x (${perRound} reviewer(s) + 1 author) + 1 coordinator = ${sessions} agent sessions` },
  }
}

function strip(c) {
  return { ref: c.ref, resource: c.resource, model: c.model, effort: c.effort ?? null, kind: 'agent', vendor: c.vendor }
}

function formatPlan(plan) {
  const lines = [
    `Grill plan for class ${plan.cls}:`,
    `  author: ${plan.author.ref} (${plan.author.vendor})`,
    `  reviewer pool: ${plan.pool.map((c) => `${c.ref} (${c.vendor})`).join(', ')}`,
  ]
  plan.schedule.forEach((refs, i) => lines.push(`  round ${i + 1}: ${refs.join(', ')}`))
  lines.push(`  vendors: ${plan.vendors.join(', ')}`)
  lines.push(`Budget: ${plan.budget.text}.`)
  lines.push('Stops early when a round has no blocker or major finding, a finding repeats, or a version does not change.')
  return lines.join('\n')
}

// --- files -------------------------------------------------------------------------------

function grillRoot(projectDir) {
  return path.join(projectDir, '.agents', 'fleet', 'grill')
}

function freeDir(root, slug) {
  let dir = path.join(root, slug)
  for (let n = 2; fs.existsSync(dir); n += 1) dir = path.join(root, `${slug}-${n}`)
  return dir
}

function statePath(dir) {
  return path.join(dir, 'state.json')
}

function readState(dir) {
  const file = statePath(dir)
  if (!fs.existsSync(file)) throw new Error(`No grill state in ${dir}`)
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function saveState(dir, state) {
  fs.writeFileSync(statePath(dir), `${JSON.stringify(state, null, 2)}\n`)
}

function versionFile(dir, state, n) {
  return path.join(dir, `v${n}${state.ext}`)
}

function roundDir(dir, n) {
  return path.join(dir, `round-${n}`)
}

function appendLog(dir, text) {
  fs.appendFileSync(path.join(dir, 'log.md'), `${text}\n`)
}

// Creates the log directory with v0 (a copy of the input), state.json and log.md.
function initGrill({ plan, inputFile, projectDir, now = new Date() }) {
  const ext = path.extname(inputFile)
  const slug = slugify(path.basename(inputFile, ext))
  const dir = freeDir(grillRoot(projectDir), slug)
  fs.mkdirSync(dir, { recursive: true })
  const state = {
    version: 1,
    slug: path.basename(dir),
    created: now.toISOString(),
    input: inputFile,
    ext,
    project: projectDir,
    cls: plan.cls,
    rounds: plan.rounds,
    author: plan.author,
    pool: plan.pool,
    schedule: plan.schedule,
    round: 1,
    phase: 'review',
    findings: {},
    history: [],
    workers: [],
    stopReason: null,
  }
  fs.copyFileSync(inputFile, versionFile(dir, state, 0))
  saveState(dir, state)
  fs.writeFileSync(path.join(dir, 'log.md'), `# Grill: ${path.basename(inputFile)}\n\nStarted ${state.created}. Class ${plan.cls}; author ${plan.author.ref}; ${plan.budget.text}.\n`)
  return { dir, state }
}

// --- prompts -----------------------------------------------------------------------------

function findingsList(state, filter = () => true) {
  const items = Object.values(state.findings).filter(filter)
  if (!items.length) return '(none)'
  return items.map((f) => `- ${f.id} [${f.severity}, ${f.status}${f.reason ? `: ${f.reason}` : ''}] ${f.title}`).join('\n')
}

function reviewerPrompt({ state, dir, k }) {
  const n = state.round
  const out = path.join(roundDir(dir, n), `review-${k}.json`)
  return `# Grill review, round ${n}

You are reviewer ${k} in a multi-vendor review ("grill") of a ${state.cls} document.
Read the current version: \`${versionFile(dir, state, n - 1)}\`.
${n > 1 ? `Judge only the current version and what changed since \`${versionFile(dir, state, n - 2)}\`.\n` : ''}
Findings from earlier rounds (id, severity, status):
${findingsList(state)}

${RUBRIC}

Report only material problems you can justify in one line. Raise an earlier finding again only
with its existing id, and only with a new argument in \`new_argument\`; never re-raise an
accepted or rejected finding without one. New findings get ids \`${n}.${k}.<i>\` (i = 1, 2, ...).

Write exactly this JSON to \`${out}\` and change no other file:

\`\`\`json
{ "findings": [ { "id": "${n}.${k}.1", "severity": "major", "title": "short title", "rationale": "one line", "new_argument": null } ] }
\`\`\`

An empty list means you found nothing material. Then finish with your worker_done.
`
}

function authorPrompt({ state, dir, findings }) {
  const n = state.round
  const out = path.join(roundDir(dir, n), 'author.json')
  const list = findings.map((f) => `- ${f.id} [${f.severity}] ${f.title}: ${f.rationale}${f.new_argument ? ` (new argument: ${f.new_argument})` : ''}`).join('\n')
  return `# Grill author, round ${n}

You are the author in a multi-vendor review ("grill") of a ${state.cls} document.
Current version: \`${versionFile(dir, state, n - 1)}\`.

Reviewer findings for this round:
${list}

1. Write the full revised document to \`${versionFile(dir, state, n)}\`, answering every blocker and
   major finding. Change only what the findings need.
2. You may reject a finding with a stated reason. Record a decision for every finding above in
   \`${out}\`:

\`\`\`json
{ "decisions": [ { "id": "${n}.1.1", "action": "accepted", "reason": "what changed, or why rejected" } ] }
\`\`\`

\`action\` is \`accepted\` or \`rejected\`. Do not edit, build or run anything else in the project,
including the original input. Then finish with your worker_done.
`
}

// --- step --------------------------------------------------------------------------------

function readJson(file) {
  try {
    return { value: JSON.parse(fs.readFileSync(file, 'utf8')) }
  } catch (error) {
    return { error: `${path.basename(file)}: ${fs.existsSync(file) ? error.message : 'missing'}` }
  }
}

function collectReviews(state, dir) {
  const refs = state.schedule[state.round - 1]
  const errors = []
  const findings = []
  refs.forEach((_, i) => {
    const file = path.join(roundDir(dir, state.round), `review-${i + 1}.json`)
    const { value, error } = readJson(file)
    if (error) return errors.push(error)
    if (!Array.isArray(value.findings)) return errors.push(`${path.basename(file)}: findings must be an array`)
    for (const f of value.findings) {
      if (!f.id || !SEVERITIES.includes(f.severity)) {
        errors.push(`${path.basename(file)}: each finding needs an id and a severity in ${SEVERITIES.join('/')}`)
        continue
      }
      findings.push({ ...f, reviewer: refs[i] })
    }
  })
  return { errors, findings }
}

async function startWorker({ config, inventory, state, dir, cand, cls, title, prompt, file, env, now, orcaCall }) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, prompt)
  const route = { class: cls, candidates: [{ ...cand, notes: [] }] }
  const result = await runTask({ config, route, inventory, title, promptFile: file, projectDir: state.project, env, now, orcaCall })
  state.workers.push({ round: state.round, ref: cand.ref, title, ok: result.code === 0 })
  return result
}

function stop(state, dir, reason) {
  state.phase = 'done'
  state.stopReason = reason
  const open = Object.values(state.findings).filter((f) => f.status === 'open')
  const rejected = Object.values(state.findings).filter((f) => f.status === 'rejected')
  const last = state.history.filter((h) => h.version !== undefined).map((h) => h.version).pop() ?? 0
  const report = [
    `# Grill report: ${path.basename(state.input)}`,
    '',
    `Stopped: ${reason}. Rounds run: ${state.history.length}. Latest version: \`${versionFile(dir, state, last)}\``,
    `(the original input is unchanged: \`${state.input}\`).`,
    '',
    '## Open findings',
    findingsList(state, (f) => f.status === 'open'),
    '',
    '## Rejected findings',
    findingsList(state, (f) => f.status === 'rejected'),
    '',
  ].join('\n')
  fs.writeFileSync(path.join(dir, 'report.md'), report)
  appendLog(dir, `\n## Stop\n\n${reason}. Open findings: ${open.length}; rejected: ${rejected.length}.`)
  saveState(dir, state)
  return {
    code: 0,
    done: true,
    message: `DONE: grill stopped (${reason}). Report: ${path.join(dir, 'report.md')}\nOpen findings: ${open.length}; rejected: ${rejected.length}. Send your worker_done with this summary.`,
  }
}

function waitMessage(dir, titles) {
  return `WAIT: started ${titles.join(', ')}. End your turn and wait for each worker_done (Orca wakes you; do not poll). `
    + `When all have reported, run: node "${FLEET_BIN}" grill step --dir "${dir}"`
}

function startFailed(state, dir, result) {
  state.phase = 'failed'
  state.stopReason = `worker start failed: ${result.message}`
  saveState(dir, state)
  appendLog(dir, `\nWorker start failed in round ${state.round}; not retried.`)
  return { code: 1, message: `FAILED: ${result.message}\nNot retried. Send worker_done with outcome failed and this error; workers already started finish on their own.` }
}

async function startReview(ctx) {
  const { state, dir } = ctx
  const refs = state.schedule[state.round - 1]
  const titles = []
  appendLog(dir, `\n## Round ${state.round}\n\nReviewers: ${refs.join(', ')}.`)
  for (const [i, ref] of refs.entries()) {
    const cand = state.pool.find((c) => c.ref === ref)
    const title = `grill ${state.slug} r${state.round} review ${i + 1}`
    const result = await startWorker({
      ...ctx, cand, cls: 'review', title,
      prompt: reviewerPrompt({ state, dir, k: i + 1 }),
      file: path.join(roundDir(dir, state.round), `review-${i + 1}.prompt.md`),
    })
    if (result.code !== 0) return startFailed(state, dir, result)
    titles.push(title)
  }
  state.phase = 'reviewing'
  saveState(dir, state)
  return { code: 0, message: waitMessage(dir, titles) }
}

async function afterReviews(ctx) {
  const { state, dir } = ctx
  const { errors, findings } = collectReviews(state, dir)
  if (errors.length) {
    return { code: 1, message: `Reviews incomplete: ${errors.join('; ')}. If a reviewer finished without writing its file, send worker_done with outcome failed; do not restart workers.` }
  }
  const repeats = findings.filter((f) => {
    const known = state.findings[f.id]
    return known && known.status !== 'open' && !f.new_argument
  })
  const fresh = findings.filter((f) => !repeats.includes(f))
  for (const f of fresh) {
    state.findings[f.id] = { id: f.id, severity: f.severity, title: f.title || '', rationale: f.rationale || '', round: state.round, status: 'open', reason: null }
  }
  state.history.push({ round: state.round, findings: findings.map((f) => ({ id: f.id, severity: f.severity, reviewer: f.reviewer })) })
  appendLog(dir, findings.length
    ? findings.map((f) => `- ${f.id} [${f.severity}] ${f.title || ''} (${f.reviewer})${repeats.includes(f) ? ' — repeat' : ''}`).join('\n')
    : '- no findings')
  if (repeats.length) return stop(state, dir, `repeated finding(s) without a new argument: ${repeats.map((f) => f.id).join(', ')}`)
  const material = fresh.filter((f) => MATERIAL.includes(f.severity))
  if (!material.length) return stop(state, dir, `round ${state.round} has no blocker or major finding`)
  const title = `grill ${state.slug} r${state.round} author`
  const result = await startWorker({
    ...ctx, cand: state.author, cls: state.cls, title,
    prompt: authorPrompt({ state, dir, findings: fresh }),
    file: path.join(roundDir(dir, state.round), 'author.prompt.md'),
  })
  if (result.code !== 0) return startFailed(state, dir, result)
  state.phase = 'authoring'
  saveState(dir, state)
  return { code: 0, message: waitMessage(dir, [title]) }
}

async function afterAuthor(ctx) {
  const { state, dir } = ctx
  const n = state.round
  const decisionsFile = path.join(roundDir(dir, n), 'author.json')
  const { value, error } = readJson(decisionsFile)
  const next = versionFile(dir, state, n)
  if (error || !fs.existsSync(next)) {
    return { code: 1, message: `Author output incomplete: ${[error, fs.existsSync(next) ? null : `${path.basename(next)}: missing`].filter(Boolean).join('; ')}. If the author finished without it, send worker_done with outcome failed; do not restart workers.` }
  }
  const lines = []
  for (const d of Array.isArray(value.decisions) ? value.decisions : []) {
    const f = state.findings[d.id]
    if (!f || !['accepted', 'rejected'].includes(d.action)) continue
    f.status = d.action
    f.reason = d.reason || null
    lines.push(`- ${d.id} ${d.action}${d.reason ? `: ${d.reason}` : ''}`)
  }
  const entry = state.history[state.history.length - 1]
  entry.version = n
  appendLog(dir, `\nAuthor ${state.author.ref} wrote v${n}${state.ext}.\n${lines.join('\n') || '- no decisions recorded'}`)
  const same = fs.readFileSync(next, 'utf8') === fs.readFileSync(versionFile(dir, state, n - 1), 'utf8')
  if (same) return stop(state, dir, `round ${n} did not change the document`)
  if (n >= state.rounds) return stop(state, dir, `rounds ceiling (${state.rounds}) reached`)
  state.round = n + 1
  state.phase = 'review'
  return startReview(ctx)
}

// One step of the grill state machine, run by the coordinator worker. Starts the next workers
// (never retried) or stops with a report. Never waits: the caller waits for worker_done.
async function stepGrill({ config, inventory, dir, env = process.env, now = new Date(), orcaCall }) {
  if (!inOrca(env)) return { code: NOT_IN_ORCA, message: 'Not an Orca session: ORCA_AGENT_SESSION_ID or ORCA_CLI_COMMAND is not set.' }
  const state = readState(dir)
  const ctx = { config, inventory, state, dir, env, now, orcaCall }
  if (state.phase === 'review') return startReview(ctx)
  if (state.phase === 'reviewing') return afterReviews(ctx)
  if (state.phase === 'authoring') return afterAuthor(ctx)
  return { code: state.phase === 'done' ? 0 : 1, done: true, message: `Grill already ${state.phase}: ${state.stopReason}. Report: ${path.join(dir, 'report.md')}` }
}

function coordinatorPrompt(dir) {
  const cli = `node "${FLEET_BIN}"`
  return `# Grill coordinator

You coordinate one fleet grill run. Do not review or edit the document yourself.

1. Run \`${cli} grill step --dir "${dir}"\`.
2. If it prints WAIT, end your turn. Orca wakes you with each started worker's worker_done.
   Do not poll, sleep or run \`orca orchestration check\`. Once every worker it named has
   reported, go back to step 1.
3. If it prints DONE, send your worker_done with outcome succeeded, the report path and the
   summary it printed (open findings and rejections).
4. If it exits non-zero, do not retry and do not start workers yourself: send worker_done with
   outcome failed and the error it printed.
`
}

// Starts the coordinator worker. The caller has already shown the budget and has --yes.
async function startGrill({ config, inventory, bench, plans, plan, inputFile, projectDir, env = process.env, now = new Date(), orcaCall }) {
  if (!inOrca(env)) return { code: NOT_IN_ORCA, message: 'Not an Orca session: ORCA_AGENT_SESSION_ID or ORCA_CLI_COMMAND is not set.' }
  const { dir, state } = initGrill({ plan, inputFile, projectDir, now })
  const coordinator = config.grill.coordinator
    ? candidateFromRef(config, inventory, config.grill.coordinator)
    : agentCandidates(buildRoute({ config, inventory, bench, cls: 'mechanical', now, plans }), config)[0]
  if (!coordinator) return { code: 1, message: 'No available agent for the grill coordinator.' }
  const promptFile = path.join(dir, 'coordinator.prompt.md')
  fs.writeFileSync(promptFile, coordinatorPrompt(dir))
  const route = { class: 'mechanical', candidates: [{ ...coordinator, notes: [] }] }
  const result = await runTask({ config, route, inventory, title: `grill ${state.slug}`, promptFile, projectDir, env, now, orcaCall })
  if (result.code !== 0) {
    state.phase = 'failed'
    state.stopReason = `coordinator start failed: ${result.message}`
    saveState(dir, state)
  }
  return { ...result, dir }
}

module.exports = {
  FLEET_BIN,
  RUBRIC,
  authorPrompt,
  coordinatorPrompt,
  formatPlan,
  initGrill,
  pickReviewers,
  planGrill,
  readState,
  reviewerPrompt,
  startGrill,
  stepGrill,
}
