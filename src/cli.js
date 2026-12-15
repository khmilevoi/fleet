const path = require('node:path')
const { fleetHome, loadConfig } = require('./config')
const { readSecrets } = require('./secrets')
const { detect, formatInventory, readInventory } = require('./detect')
const { coverage, loadBenchmarks, refreshBenchmarks, SEED_FILE, validateBenchmarks } = require('./bench')
const { buildRoute, formatRoute, resolveClass } = require('./route')
const { runTask } = require('./run')
const { formatPlans, loadPlans, PLANS_SEED, refreshPlans, validatePlans } = require('./plans')
const { execWithSecrets } = require('./exec')
const { formatPlan, planGrill, startGrill, stepGrill } = require('./grill')
const { describeLayers, layerFile, validateConfigText, writeConfigLayer } = require('./configfile')
const { describeBench, describeWork } = require('./views')

const USAGE = `fleet — route work to the best available AI subscription or API

Usage:
  fleet detect [--offline] [--json]
  fleet inventory [--json]                the last detect result, without detecting again
  fleet bench refresh [--from <file>]     validate a benchmarks file and make it active
  fleet bench validate [--file <file>]
  fleet bench show [--json]               sources, dates, coverage per class, stale scores
  fleet config [show] [--project <dir>] [--json]   defaults and each config file
  fleet config validate --file <file> [--json]     parse and check a config file
  fleet config write --scope <global|project> --from <file> [--project <dir>] [--json]
                                          validate, keep <file>.bak, then write
  fleet work [--project <dir>] [--json]   fleet run specs and the project's grill logs
  fleet route [--class <class|role>] [--project <dir>] [--json]
  fleet plans [--model <id>] [--json]     subscription value per plan and model
  fleet plans refresh [--from <file>]     validate a plans file and make it active
  fleet plans validate [--file <file>]
  fleet run --class <class|role> --title <title> --prompt-file <file>
            [--project <dir>] [--out <dir>] [--dry-run]
  fleet exec --with <resource>[,<resource>] -- <command> [args...]
  fleet grill --input <file> [--class <class>] [--rounds N] [--panel <ref>,<ref>]
              [--author <ref>] [--project <dir>] [--dry-run] [--yes]
  fleet grill step --dir <grill log dir>  (run by the grill coordinator worker)

Files live in FLEET_HOME (default ~/.agents/fleet). Exit code 3: not an Orca session.`

const FLAGS = new Set(['offline', 'json', 'dry-run', 'help', 'yes'])

function parseArgs(argv) {
  const positional = []
  const options = {}
  let rest = null
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--') {
      rest = argv.slice(i + 1)
      break
    }
    if (arg === '-h') {
      options.help = true
    } else if (arg.startsWith('--')) {
      const [name, inline] = arg.slice(2).split(/=(.*)/s)
      if (FLAGS.has(name)) {
        options[name] = true
      } else if (inline !== undefined) {
        options[name] = inline
      } else {
        const value = argv[i + 1]
        if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for --${name}`)
        options[name] = value
        i += 1
      }
    } else {
      positional.push(arg)
    }
  }
  return { positional, options, rest }
}

async function main(argv = process.argv.slice(2), deps = {}) {
  const env = deps.env ?? process.env
  const out = deps.stdout ?? ((text) => process.stdout.write(`${text}\n`))
  const err = deps.stderr ?? ((text) => process.stderr.write(`${text}\n`))
  const now = deps.now ?? new Date()
  let parsed
  try {
    parsed = parseArgs(argv)
  } catch (error) {
    err(error.message)
    return 2
  }
  const { positional, options, rest } = parsed
  const command = positional[0]
  if (!command || options.help || command === 'help') {
    out(USAGE)
    return command || options.help ? 0 : 2
  }

  const home = fleetHome(env)
  const projectDir = options.project ? path.resolve(options.project) : (deps.cwd ?? process.cwd())
  try {
    // Before loadConfig, so a config file that does not parse can still be shown and fixed.
    if (command === 'config') return configCommand({ positional, options, home, projectDir, out, err })
    const config = loadConfig({ home, projectDir })
    if (command === 'inventory') {
      const inventory = readInventory(home)
      if (options.json) out(JSON.stringify(inventory, null, 2))
      else out(inventory ? formatInventory(inventory) : 'No inventory.json yet: run `fleet detect` first.')
      return 0
    }
    if (command === 'work') {
      const work = describeWork({ home, projectDir })
      out(options.json ? JSON.stringify(work, null, 2) : formatWork(work))
      return 0
    }
    if (command === 'detect') {
      const inventory = await detect({
        config,
        secrets: readSecrets(home),
        deps: { env, run: deps.run, fetchImpl: deps.fetchImpl, network: !options.offline },
        now,
      })
      out(options.json ? JSON.stringify(inventory, null, 2) : formatInventory(inventory))
      return 0
    }
    if (command === 'bench') return benchCommand({ positional, options, config, home, out, err })
    if (command === 'plans') return plansCommand({ positional, options, config, home, out, err, now })
    if (command === 'route') {
      const inventory = requireInventory(home)
      const { bench } = loadBenchmarks(home)
      const { plans } = loadPlans(home)
      const names = options.class ? [options.class] : config.classes
      const routes = names.map((name) => {
        const { cls, role } = resolveClass(config, name)
        return { ...buildRoute({ config, inventory, bench, cls, now, plans }), role }
      })
      out(options.json ? JSON.stringify(routes, null, 2) : routes.map(formatRoute).join('\n\n'))
      return 0
    }
    if (command === 'run') {
      for (const name of ['class', 'title', 'prompt-file']) {
        if (!options[name]) throw new Error(`fleet run needs --${name}`)
      }
      const inventory = requireInventory(home)
      const { bench } = loadBenchmarks(home)
      const { cls } = resolveClass(config, options.class)
      const route = buildRoute({ config, inventory, bench, cls, now, plans: loadPlans(home).plans })
      const result = await runTask({
        config,
        route,
        inventory,
        title: options.title,
        promptFile: path.resolve(options['prompt-file']),
        projectDir: options.project ? projectDir : undefined,
        outDir: options.out ? path.resolve(options.out) : undefined,
        env,
        now,
        dryRun: Boolean(options['dry-run']),
        orcaCall: deps.orcaCall,
      })
      if (result.dryRun) {
        out(`Would run: orca ${result.args.join(' ')}`)
        out(`Route: ${result.candidate.ref}; spec file: ${result.specFile}`)
      } else if (result.message) {
        ;(result.code === 0 ? out : err)(result.message)
      }
      return result.code
    }
    if (command === 'grill') return await grillCommand({ positional, options, config, home, projectDir, env, now, deps, out, err })
    if (command === 'exec') {
      const resourceIds = String(options.with ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      const [cmd, ...args] = rest ?? []
      return await execWithSecrets({
        config,
        secrets: readSecrets(home),
        resourceIds,
        command: cmd,
        args,
        baseEnv: env,
        spawnImpl: deps.spawnImpl,
      })
    }
    err(`Unknown command "${command}".\n\n${USAGE}`)
    return 2
  } catch (error) {
    err(error.message)
    return 1
  }
}

function requireInventory(home) {
  const inventory = readInventory(home)
  if (!inventory) throw new Error('No inventory.json yet: run `fleet detect` first.')
  return inventory
}

function benchCommand({ positional, options, config, home, out, err }) {
  const sub = positional[1]
  if (sub === 'refresh') {
    const input = options.from ? path.resolve(options.from) : SEED_FILE
    const report = refreshBenchmarks({ home, input, classes: config.classes })
    return reportBench(report, out, err, `Wrote ${path.join(home, 'benchmarks.json')} from ${input}`)
  }
  if (sub === 'validate') {
    const file = options.file ? path.resolve(options.file) : loadBenchmarks(home).file
    const bench = JSON.parse(require('node:fs').readFileSync(file, 'utf8'))
    return reportBench({ bench, ...validateBenchmarks(bench, config.classes) }, out, err, `${file} is valid`)
  }
  if (sub === 'show') {
    const view = describeBench({ home, classes: config.classes, maxAgeDays: config.routing.maxAgeDays })
    out(options.json ? JSON.stringify(view, null, 2) : formatBench(view))
    return 0
  }
  err('Usage: fleet bench refresh [--from <file>] | fleet bench validate [--file <file>] | fleet bench show [--json]')
  return 2
}

async function grillCommand({ positional, options, config, home, projectDir, env, now, deps, out, err }) {
  const inventory = requireInventory(home)
  if (positional[1] === 'step') {
    if (!options.dir) throw new Error('fleet grill step needs --dir')
    const result = await stepGrill({ config, inventory, dir: path.resolve(options.dir), env, now, orcaCall: deps.orcaCall })
    ;(result.code === 0 ? out : err)(result.message)
    return result.code
  }
  if (positional[1]) throw new Error(`Unknown grill subcommand "${positional[1]}"`)
  if (!options.input) throw new Error('fleet grill needs --input <file>')
  const inputFile = path.resolve(options.input)
  if (!require('node:fs').existsSync(inputFile)) throw new Error(`Input file not found: ${inputFile}`)
  const { bench } = loadBenchmarks(home)
  const { plans } = loadPlans(home)
  const cls = resolveClass(config, options.class || 'docs').cls
  const plan = planGrill({
    config,
    inventory,
    bench,
    plans,
    cls,
    rounds: options.rounds === undefined ? undefined : Number(options.rounds),
    panel: options.panel ? String(options.panel).split(',').map((s) => s.trim()).filter(Boolean) : null,
    author: options.author,
    now,
  })
  out(options.json ? JSON.stringify(plan, null, 2) : formatPlan(plan))
  if (options['dry-run']) {
    out(`Dry run: nothing started. A run logs to ${path.join(projectDir, '.agents', 'fleet', 'grill')}${path.sep}<slug>.`)
    return 0
  }
  if (!options.yes) {
    err('Not started: check the budget above, then re-run with --yes to start.')
    return 1
  }
  const result = await startGrill({ config, inventory, bench, plans, plan, inputFile, projectDir, env, now, orcaCall: deps.orcaCall })
  if (result.message) (result.code === 0 ? out : err)(result.message)
  if (result.dir) out(`Grill log: ${result.dir}`)
  return result.code
}

function plansCommand({ positional, options, config, home, out, err, now }) {
  const sub = positional[1]
  const resources = Object.keys(config.resources)
  const report = (result, okMessage) => {
    for (const warning of result.warnings) err(`warning: ${warning}`)
    if (result.errors.length) {
      for (const error of result.errors) err(`error: ${error}`)
      return 1
    }
    out(okMessage)
    out(`Measurements: ${result.plans.plans.length}`)
    return 0
  }
  if (sub === 'refresh') {
    const input = options.from ? path.resolve(options.from) : PLANS_SEED
    return report(refreshPlans({ home, input, resources }), `Wrote ${path.join(home, 'plans.json')} from ${input}`)
  }
  if (sub === 'validate') {
    const file = options.file ? path.resolve(options.file) : loadPlans(home).file
    const plans = JSON.parse(require('node:fs').readFileSync(file, 'utf8'))
    return report({ plans, ...validatePlans(plans, { resources }) }, `${file} is valid`)
  }
  if (sub) {
    err('Usage: fleet plans [--model <id>] [--json] | fleet plans refresh [--from <file>] | fleet plans validate [--file <file>]')
    return 2
  }
  const { plans } = loadPlans(home)
  if (options.json) {
    out(JSON.stringify(plans.plans.filter((e) => !options.model || e.model === options.model), null, 2))
  } else {
    out(formatPlans(plans, { model: options.model, now, maxAgeDays: config.routing.maxAgeDays }))
  }
  return 0
}

function configCommand({ positional, options, home, projectDir, out, err }) {
  const sub = positional[1] ?? 'show'
  const fs = require('node:fs')
  if (sub === 'show') {
    const view = describeLayers({ home, projectDir })
    out(options.json ? JSON.stringify(view, null, 2) : formatLayers(view))
    return 0
  }
  if (sub === 'validate' || sub === 'write') {
    const source = sub === 'validate' ? options.file : options.from
    if (!source) throw new Error(`fleet config ${sub} needs --${sub === 'validate' ? 'file' : 'from'} <file>`)
    const text = fs.readFileSync(path.resolve(source), 'utf8')
    const report = sub === 'validate'
      ? { ...validateConfigText(text, source), file: path.resolve(source), written: false }
      : writeConfigLayer({ file: layerFile({ scope: options.scope, home, projectDir }), text })
    const ok = report.errors.length === 0
    if (options.json) {
      out(JSON.stringify({ ok, file: report.file, written: report.written, backup: report.backup ?? null, errors: report.errors, warnings: report.warnings }, null, 2))
    } else {
      for (const warning of report.warnings) err(`warning: ${warning}`)
      for (const error of report.errors) err(`error: ${error}`)
      if (ok) out(report.written ? `Wrote ${report.file}${report.backup ? ` (previous kept as ${report.backup})` : ''}` : `${report.file} is valid`)
    }
    return ok ? 0 : 1
  }
  err('Usage: fleet config [show] | fleet config validate --file <f> | fleet config write --scope <global|project> --from <f>')
  return 2
}

function formatLayers(view) {
  const lines = []
  for (const layer of view.layers) {
    if (layer.name === 'defaults') {
      lines.push('defaults: built in')
      continue
    }
    lines.push(`${layer.name}: ${layer.file}${layer.exists ? '' : ' (none)'}`)
    for (const error of layer.errors ?? []) lines.push(`  error: ${error}`)
    for (const warning of layer.warnings ?? []) lines.push(`  warning: ${warning}`)
  }
  return lines.join('\n')
}

function formatBench(view) {
  const lines = [`Benchmarks: ${view.file}${view.seed ? ' (shipped seed)' : ''}; scores older than ${view.maxAgeDays} days are stale`]
  for (const s of view.sources) lines.push(`  ${s.id} ${s.fetched} — ${s.scores} scores${s.stale ? `, ${s.stale} stale` : ''}; ${s.classes.join(', ')}`)
  for (const [cls, c] of Object.entries(view.coverage)) lines.push(`  ${cls}: ${c.models} models, ${c.scores} scores${c.stale ? `, ${c.stale} stale` : ''}`)
  if (view.uncovered.length) lines.push(`No scores: ${view.uncovered.join(', ')}`)
  return lines.join('\n')
}

function formatWork(work) {
  const lines = [`Runs (${work.runsDir}): ${work.runs.length}`]
  for (const r of work.runs) lines.push(`  ${r.created} ${r.name}${r.cls ? ` — ${r.cls} on ${r.route}` : ''}`)
  lines.push(`Grill logs (${work.grillDir ?? 'no project'}): ${work.grills.length}`)
  for (const g of work.grills) lines.push(`  ${g.slug} — ${g.error ?? `${g.phase}, round ${g.round}/${g.rounds}${g.stopReason ? `, stopped: ${g.stopReason}` : ''}`}`)
  return lines.join('\n')
}

function reportBench(report, out, err, okMessage) {
  for (const warning of report.warnings) err(`warning: ${warning}`)
  if (report.errors.length) {
    for (const error of report.errors) err(`error: ${error}`)
    return 1
  }
  out(okMessage)
  const cov = coverage(report.bench)
  out(`Scores per class: ${Object.entries(cov).map(([c, n]) => `${c} ${n}`).join(', ') || 'none'}`)
  if (report.unmapped.length) out(`Unmapped leaderboard names (add to aliases): ${report.unmapped.join('; ')}`)
  return 0
}

module.exports = { USAGE, main, parseArgs }
