const { spawn } = require('node:child_process')

// Runs a command and collects its output: { code, stdout, stderr, error }.
// Never throws; a missing executable comes back as code null with error set.
function runCommand(command, args, { cwd, env, timeoutMs = 60000, input } = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(command, args, { cwd, env, windowsHide: true })
    } catch (error) {
      resolve({ code: null, stdout: '', stderr: '', error: error.code || error.message })
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish({ code: null, stdout, stderr, error: 'timeout' })
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => finish({ code: null, stdout, stderr, error: error.code || error.message }))
    child.on('close', (code) => finish({ code, stdout, stderr }))
    if (input !== undefined) child.stdin.end(input)
    else child.stdin.end()
  })
}

module.exports = { runCommand }
