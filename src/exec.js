const { spawn } = require('node:child_process')
const { buildChildEnv } = require('./secrets')

function quoteForCmd(arg) {
  return /[\s"&|<>^()%!]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg
}

function spawnInherit(command, args, env) {
  return new Promise((resolve) => {
    const start = (useShell) => {
      const child = useShell
        ? spawn([command, ...args].map(quoteForCmd).join(' '), { env, stdio: 'inherit', shell: true })
        : spawn(command, args, { env, stdio: 'inherit' })
      child.on('error', (error) => {
        // Windows cannot spawn .cmd/.bat shims without a shell.
        if (!useShell && process.platform === 'win32' && ['ENOENT', 'EINVAL'].includes(error.code)) {
          start(true)
          return
        }
        process.stderr.write(`fleet exec: cannot start ${command}: ${error.code || error.message}\n`)
        resolve(127)
      })
      child.on('close', (code, signal) => resolve(code ?? (signal ? 1 : 0)))
    }
    start(false)
  })
}

// Runs a command with only the named resources' secrets in its environment.
async function execWithSecrets({ config, secrets, resourceIds, command, args, baseEnv = process.env, spawnImpl = spawnInherit }) {
  if (!resourceIds.length) throw new Error('fleet exec needs --with <resource>[,<resource>]')
  if (!command) throw new Error('fleet exec needs a command after --')
  const { env, missing } = buildChildEnv({ config, secrets, resourceIds, baseEnv })
  if (missing.length) {
    throw new Error(`Missing secrets in secrets.env: ${missing.join(', ')}`)
  }
  return spawnImpl(command, args, env)
}

module.exports = { execWithSecrets }
