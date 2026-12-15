const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

function tempDir(prefix = 'fleet-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  return file
}

// A fake `run` for orca and login checks. `table` maps "command arg arg" to a reply.
function fakeRun(table) {
  const calls = []
  const run = async (command, args) => {
    const key = [command, ...args].join(' ')
    calls.push(key)
    for (const [pattern, reply] of Object.entries(table)) {
      if (key.includes(pattern)) return typeof reply === 'function' ? reply(key) : reply
    }
    return { code: null, stdout: '', stderr: '', error: 'ENOENT' }
  }
  run.calls = calls
  return run
}

function okJson(result) {
  return { code: 0, stdout: JSON.stringify({ ok: true, result }), stderr: '' }
}

module.exports = { fakeRun, okJson, tempDir, write }
