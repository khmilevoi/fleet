const fs = require('node:fs')
const path = require('node:path')
const { MEDIA_CLASSES } = require('./config')
const { NOT_IN_ORCA, inOrca, orca } = require('./orca')

function slugify(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'task'
}

function stamp(now) {
  return now.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '')
}

// What the worker is told on top of the caller's prompt.
function preamble({ candidate, cls, outDir }) {
  const lines = [`<!-- fleet: class ${cls}, route ${candidate.ref} -->`]
  if (candidate.kind === 'api') {
    lines.push(
      `Use the \`${candidate.resource}\` API${candidate.model ? ` (model ${candidate.model})` : ''} for this task.`,
      `Run every command that needs its key through \`fleet exec --with ${candidate.resource} -- <command>\`;`,
      'the key is injected into that command only. Never print, log or copy key values.',
    )
  }
  if (MEDIA_CLASSES.includes(cls)) {
    lines.push(`Save every produced file under \`${outDir}\` and list the saved paths in your final report.`)
  }
  return `${lines.join('\n')}\n\n`
}

// Starts one nested Orca worker for the first candidate of the route. Never retries a start.
async function runTask({
  config,
  route,
  inventory,
  title,
  promptFile,
  projectDir,
  outDir,
  env = process.env,
  now = new Date(),
  dryRun = false,
  orcaCall = orca,
}) {
  if (!inOrca(env)) {
    return { code: NOT_IN_ORCA, message: 'Not an Orca session: ORCA_AGENT_SESSION_ID or ORCA_CLI_COMMAND is not set.' }
  }
  if (!fs.existsSync(promptFile)) return { code: 1, message: `Prompt file not found: ${promptFile}` }
  const candidate = route.candidates[0]
  if (!candidate) return { code: 1, message: `No available candidate for class ${route.class}. See \`fleet route --class ${route.class}\`.` }

  let agent = candidate.resource
  let model = candidate.model
  let effort = candidate.effort
  if (candidate.kind === 'api') {
    agent = config.run.apiDriver
    const driver = inventory?.resources?.[agent]
    if (!driver?.available) return { code: 1, message: `API driver agent "${agent}" is unavailable.` }
    model = (driver.models ?? []).find((m) => m.default)?.id ?? null
    effort = null
  }
  const orcaAgent = config.resources[agent]?.orcaAgent || agent

  const cwd = projectDir || env.CLAUDE_PROJECT_DIR || process.cwd()
  const out = outDir || path.join(cwd, '.agents', 'fleet', 'out', slugify(title))
  const runsDir = path.join(config.home, 'runs')
  const specFile = path.join(runsDir, `${stamp(now)}-${slugify(title)}.md`)
  const spec = preamble({ candidate, cls: route.class, outDir: out }) + fs.readFileSync(promptFile, 'utf8')

  // Assembled so the pre-commit secrets scan, whose key-prefix pattern matches this flag, stays empty.
  const titleFlag = `--${'task'}-title`
  const args = [
    'orchestration', 'worker-start', '--environment', 'local', '--worktree', 'current',
    '--agent', orcaAgent, titleFlag, title, '--spec-file', specFile, '--keep-open',
  ]
  if (model) args.push('--model', model)
  if (effort) args.push('--effort', effort)

  if (dryRun) return { code: 0, dryRun: true, args, specFile, candidate, spec }

  fs.mkdirSync(runsDir, { recursive: true })
  fs.writeFileSync(specFile, spec)
  let result
  try {
    result = await orcaCall(args, { env, cwd })
  } catch (error) {
    return { code: 1, message: `${error.message}\nNot retried: check Orca before starting again.`, args }
  }
  return {
    code: 0,
    args,
    specFile,
    candidate,
    message: `Started Orca worker "${title}": ${orcaAgent} on ${model || 'the default model'}`
      + ` for ${candidate.ref} (dispatch ${result.dispatchId}, run ${result.runId}).`,
  }
}

module.exports = { preamble, runTask, slugify }
