const { runCommand } = require('./proc')

const NOT_IN_ORCA = 3

function orcaCommand(env = process.env) {
  return env.ORCA_CLI_COMMAND || 'orca'
}

function inOrca(env = process.env) {
  return Boolean(env.ORCA_AGENT_SESSION_ID && env.ORCA_CLI_COMMAND)
}

// Calls `orca <args> --json` and returns its `result`. Throws with Orca's error text on failure.
async function orca(args, { env = process.env, run = runCommand, cwd } = {}) {
  const reply = await run(orcaCommand(env), [...args, '--json'], { cwd, env, timeoutMs: 120000 })
  let json = {}
  try {
    json = JSON.parse(reply.stdout || '{}')
  } catch {
    json = {}
  }
  if (reply.code !== 0 || !json.ok) {
    const detail = (json.error && (json.error.message || JSON.stringify(json.error)))
      || reply.error || (reply.stderr || '').trim() || (reply.stdout || '').trim()
    throw new Error(`orca ${args.slice(0, 2).join(' ')} failed: ${detail}`)
  }
  return json.result || {}
}

module.exports = { NOT_IN_ORCA, inOrca, orca, orcaCommand }
