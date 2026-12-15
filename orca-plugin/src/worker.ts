// The plugin's worker: answers the panel by running the bundled fleet CLI with --json. It never
// reads ~/.agents/fleet/secrets.env and never logs what fleet prints.
import type { OrcaWorkerApi } from 'orca/worker'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { ACTIONS, joinPath, lineDiff, nodeRunner, trimOutput, type Runner } from './fleet.ts'
import type { ActionResult, ConfigCheck, ConfigSave, ConfigView, Scope, Section, Snapshot } from './protocol.ts'

/** Swapped by tests; Orca always uses the real runner. */
export const deps: { run: Runner } = { run: nodeRunner }

const READ_TIMEOUT = 60_000
const DETECT_TIMEOUT = 110_000

type Project = { path: string; name: string } | null

async function currentProject(orca: OrcaWorkerApi): Promise<{ project: Project; note: string | null }> {
  const context = await orca.host.call('workspace.readContext').catch(() => null)
  if (!context?.workspaceId) return { project: null, note: 'No workspace is focused: project config and grill logs are not shown.' }
  const { workspaces } = await orca.host.call('workspace.list')
  const workspace = workspaces.find((w) => w.id === context.workspaceId)
  if (!workspace) return { project: null, note: 'The focused workspace was not found.' }
  if (workspace.hostId && workspace.hostId !== 'local') {
    return { project: null, note: `The focused workspace is on ${workspace.hostId}; fleet runs on this machine only.` }
  }
  return { project: { path: workspace.path, name: workspace.name }, note: null }
}

function withProject(args: string[], project: Project): string[] {
  return project ? [...args, '--project', project.path] : args
}

// Without a project, fleet must not take the worker's own folder for one.
function cwdFor(project: Project): string {
  return project?.path ?? tmpdir()
}

async function json<T>(args: string[], project: Project): Promise<Section<T>> {
  try {
    const result = await deps.run(withProject([...args, '--json'], project), { cwd: cwdFor(project), timeoutMs: READ_TIMEOUT })
    if (result.code !== 0) {
      // config validate exits 1 on errors but still prints its JSON report.
      try {
        return { data: JSON.parse(result.stdout) as T, error: null }
      } catch {
        return { data: null, error: (result.stderr || result.stdout).trim() || `fleet exited ${result.code}` }
      }
    }
    return { data: JSON.parse(result.stdout) as T, error: null }
  } catch (error) {
    return { data: null, error: (error as Error).message }
  }
}

async function load(orca: OrcaWorkerApi): Promise<Snapshot> {
  const { project, note } = await currentProject(orca)
  const [inventory, routes, bench, plans, config, work] = await Promise.all([
    json<Snapshot['inventory']['data']>(['inventory'], project),
    json<NonNullable<Snapshot['routes']['data']>>(['route'], project),
    json<NonNullable<Snapshot['bench']['data']>>(['bench', 'show'], project),
    json<NonNullable<Snapshot['plans']['data']>>(['plans'], project),
    json<ConfigView>(['config', 'show'], project),
    json<NonNullable<Snapshot['work']['data']>>(['work'], project),
  ])
  return { loadedAt: Date.now(), project, projectNote: note, inventory, routes, bench, plans, config, work }
}

async function action(orca: OrcaWorkerApi, id: keyof typeof ACTIONS): Promise<ActionResult> {
  const args = ACTIONS[id]
  if (!args) throw Object.assign(new Error(`Unknown action ${String(id)}`), { code: 'invalid_params' })
  const { project } = await currentProject(orca)
  const full = withProject(args, project)
  const timeoutMs = args[0] === 'detect' ? DETECT_TIMEOUT : READ_TIMEOUT
  try {
    const result = await deps.run(full, { cwd: cwdFor(project), timeoutMs })
    const output = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n')
    return { ok: result.code === 0, command: `fleet ${args.join(' ')}`, output: trimOutput(output) }
  } catch (error) {
    return { ok: false, command: `fleet ${args.join(' ')}`, output: (error as Error).message }
  }
}

/** Runs fleet with the draft in a temporary file, then removes it. */
async function withDraft<T>(text: string, use: (file: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(joinPath(tmpdir(), 'fleet-orca-'))
  try {
    const file = joinPath(dir, 'draft.toml')
    await writeFile(file, text)
    return await use(file)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function scopeProject(scope: Scope, project: Project): Project {
  if (scope === 'project' && !project) {
    throw Object.assign(new Error('No local workspace is focused: there is no project config to edit.'), { code: 'no_project' })
  }
  return project
}

async function check(orca: OrcaWorkerApi, scope: Scope, text: string): Promise<ConfigCheck> {
  const project = scopeProject(scope, (await currentProject(orca)).project)
  const config = await json<ConfigView>(['config', 'show'], project)
  if (!config.data) return { ok: false, file: null, errors: [config.error ?? 'fleet config show failed'], warnings: [], diff: '', changed: false }
  const layer = config.data.layers.find((l) => l.name === scope)
  const before = layer?.text ?? ''
  const report = await withDraft(text, (file) => json<{ ok: boolean; errors: string[]; warnings: string[] }>(['config', 'validate', '--file', file], project))
  const diff = lineDiff(before, text)
  const changed = before.replace(/\r\n/g, '\n') !== text.replace(/\r\n/g, '\n')
  if (!report.data) {
    return { ok: false, file: layer?.file ?? null, errors: [report.error ?? 'validation failed'], warnings: [], diff, changed }
  }
  return { ok: report.data.ok, file: layer?.file ?? null, errors: report.data.errors, warnings: report.data.warnings, diff, changed }
}

async function save(orca: OrcaWorkerApi, scope: Scope, text: string): Promise<ConfigSave> {
  const project = scopeProject(scope, (await currentProject(orca)).project)
  return withDraft(text, async (file) => {
    const args = withProject(['config', 'write', '--scope', scope, '--from', file, '--json'], project)
    const result = await deps.run(args, { cwd: cwdFor(project), timeoutMs: READ_TIMEOUT })
    try {
      const report = JSON.parse(result.stdout) as { ok: boolean; file: string; backup: string | null; errors: string[] }
      return { ok: report.ok, file: report.file, backup: report.backup, errors: report.errors }
    } catch {
      return { ok: false, file: null, backup: null, errors: [(result.stderr || result.stdout).trim() || `fleet exited ${result.code}`] }
    }
  })
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('fleet.load', () => load(orca))
  orca.panels.handle('fleet.action', ({ action: id }) => action(orca, id))
  orca.panels.handle('fleet.config.check', ({ scope, text }) => check(orca, scope, text))
  orca.panels.handle('fleet.config.save', ({ scope, text }) => save(orca, scope, text))
}
