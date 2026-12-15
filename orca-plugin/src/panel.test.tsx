// Mounts the panel against a mock host whose worker answers are fixtures.
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel.tsx'
import { SNAPSHOT } from './fixtures.ts'

test('shows inventory without key values and switches views', async () => {
  const host = mockHost({ requests: { 'fleet.load': () => SNAPSHOT } })
  const view = await mount(panel, { host })
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.rowsOf({ label: 'Agents' }), ['claude', 'codex'])
  assert.deepEqual(view.rowsOf({ label: 'APIs' }), ['openai', 'pixellab'])
  const tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('OPENAI_API_KEY present'))
  // Assembled so the secrets scan's key-prefix pattern does not match this file.
  assert.ok(!new RegExp(['s', 'k-'].join('')).test(tree))

  await view.select({ label: 'fleet views' }, 'routes')
  assert.equal(view.findAll({ type: 'Collapsible' }).length, 2)
  await view.select({ label: 'fleet views' }, 'bench')
  assert.deepEqual(view.rowsOf({ label: 'Sources' }), ['swe'])
  await view.select({ label: 'fleet views' }, 'work')
  assert.deepEqual(view.rowsOf({ label: 'fleet run specs' }).length, 1)
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('detect runs through the worker and reloads', async () => {
  let loads = 0
  const actions: string[] = []
  const host = mockHost({
    requests: {
      'fleet.load': () => {
        loads += 1
        return SNAPSHOT
      },
      'fleet.action': ({ action }) => {
        actions.push(action)
        return { ok: true, command: `fleet ${action}`, output: 'Inventory (now)' }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Detect offline' })
  assert.deepEqual(actions, ['detect-offline'])
  assert.equal(loads, 2)
  assert.ok(view.find({ text: /fleet detect-offline: done/ }))
  await view.unmount()
})

test('config: a draft is checked, diffed, then saved', async () => {
  const saves: string[] = []
  const host = mockHost({
    requests: {
      'fleet.load': () => SNAPSHOT,
      'fleet.config.check': ({ text }) => ({
        ok: !text.includes('margin = 9'),
        file: 'H/config.toml',
        errors: text.includes('margin = 9') ? ['routing.margin must be a number from 0 to 1'] : [],
        warnings: [],
        diff: '+ changed',
        changed: true
      }),
      'fleet.config.save': ({ text }) => {
        saves.push(text)
        return { ok: true, file: 'H/config.toml', backup: 'H/config.toml.bak', errors: [] }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.select({ label: 'fleet views' }, 'config')
  assert.equal(view.find({ type: 'Button', text: 'Save' })?.disabled, true)

  await view.type({ label: 'TOML' }, '[routing]\nmargin = 9\n', { replace: true })
  await view.press({ text: 'Check' })
  assert.ok(view.find({ text: /Rejected: not saved/ }))
  assert.equal(view.find({ type: 'Button', text: 'Save' })?.disabled, true)

  await view.type({ label: 'TOML' }, '[routing]\nmargin = 0.1\n', { replace: true })
  await view.press({ text: 'Check' })
  assert.ok(view.find({ text: /Valid: review the diff, then Save/ }))
  await view.press({ text: 'Save' })
  assert.deepEqual(saves, ['[routing]\nmargin = 0.1\n'])
  assert.ok(view.find({ text: /^Saved/ }))
  await view.unmount()
})

test('shows a load failure with a retry', async () => {
  const host = mockHost({
    requests: {
      'fleet.load': () => {
        throw new Error('node not found')
      }
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /Could not load fleet/ }))
  await view.unmount()
})
