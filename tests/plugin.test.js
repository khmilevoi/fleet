const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')

test('plugin manifest and package agree on name and version', () => {
  const plugin = JSON.parse(read('.claude-plugin/plugin.json'))
  const pkg = JSON.parse(read('package.json'))
  assert.equal(plugin.name, 'fleet')
  assert.equal(plugin.version, pkg.version)
})

test('the skill calls only the CLI and names every command', () => {
  const skill = read('skills/fleet/SKILL.md')
  assert.match(skill, /^---\nname: fleet\n/)
  assert.match(skill, /allowed-tools: Bash\(node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/fleet\.js" \*\)/)
  for (const command of ['fleet detect', 'fleet route', 'fleet run', 'fleet exec', 'fleet bench refresh']) {
    assert.ok(skill.includes(command), `skill mentions ${command}`)
  }
  assert.ok(!/secrets\.env\s*=/.test(skill))
})
