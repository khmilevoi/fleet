// Pre-commit secrets scan over the files git would commit (tracked + staged).
// The pattern is assembled from parts so this file does not match itself.
const { spawnSync } = require('node:child_process')

const parts = [['s', 'k-'], ['r8', '_'], ['_KEY', '=[^<]'], ['TOKEN', '=[^<]']]
const pattern = parts.map((p) => p.join('')).join('|')
const result = spawnSync('git', ['grep', '--cached', '-nE', pattern], { encoding: 'utf8', cwd: `${__dirname}/..` })

if (result.status === 0) {
  process.stdout.write(result.stdout)
  console.error('Secrets scan: matches found. Remove them before committing.')
  process.exitCode = 1
} else if (result.status === 1) {
  console.log('Secrets scan: clean.')
} else {
  console.error(result.stderr || 'git grep failed')
  process.exitCode = 2
}
