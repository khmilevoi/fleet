// The fleet sidebar panel. Everything it shows comes from the worker, which runs the fleet CLI
// bundled with this plugin. No build step: Orca strips the types and compiles the JSX on load.
import {
  atom,
  Button,
  Callout,
  CodeView,
  EmptyState,
  Heading,
  plugin,
  read,
  Row,
  set,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  Toolbar,
  RelativeTime,
  type PanelContext
} from 'orca'
import { ConfigPanel } from './config.tsx'
import type { ActionId, ActionResult, Snapshot } from './protocol.ts'
import { BenchViewPanel, InventoryView, PlansView, RoutesView, SectionError, WorkPanel } from './views.tsx'

export const snapshot = atom<Snapshot | null>(null)
export const loading = atom(false)
export const loadError = atom<string | null>(null)
export const busy = atom<ActionId | null>(null)
export const lastAction = atom<ActionResult | null>(null)
export const tab = atom('tab', 'inventory', { persist: 'plugin' })
// False until the header has drawn: the open tab's content is built one task later.
export const contentReady = atom(false)

// Startup is kept off Orca's first liveness check. Orca pings a panel's guest frame when it is
// ready and every 10 s after, and suspends the panel if a ping goes unanswered for 5 s. On
// Windows that guest runs at idle process priority and can stall for seconds by itself, so the
// panel does nothing heavy until the first ping window has passed, and then does one step per
// task: the request, the header, the open tab. Tests replace both with no-wait versions.
export const startup = { delayMs: 6_000, nextTask }

function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 500 })
    else setTimeout(resolve, 0)
  })
}

function after(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(false)
    const timer = setTimeout(() => resolve(!signal.aborted), ms)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve(false)
    })
  })
}

const ACTION_BUTTONS: { id: ActionId; label: string; tooltip: string }[] = [
  { id: 'detect', label: 'Detect', tooltip: 'fleet detect: login checks and one read-only call per API key' },
  { id: 'detect-offline', label: 'Detect offline', tooltip: 'fleet detect --offline: no network calls' },
  { id: 'route', label: 'Route', tooltip: 'fleet route: every class, as text' },
  { id: 'bench-validate', label: 'Validate bench', tooltip: 'fleet bench validate' },
  { id: 'plans-validate', label: 'Validate plans', tooltip: 'fleet plans validate' }
]

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function reload(): Promise<void> {
  set(loading, true)
  try {
    const next = await plugin.request('fleet.load', undefined, { timeoutMs: 90_000 })
    await startup.nextTask()
    set(snapshot, next)
    set(loadError, null)
  } catch (error) {
    set(loadError, message(error))
  } finally {
    set(loading, false)
  }
}

async function runAction(id: ActionId): Promise<void> {
  set(busy, id)
  try {
    set(lastAction, await plugin.request('fleet.action', { action: id }, { timeoutMs: 120_000 }))
  } catch (error) {
    set(lastAction, { ok: false, command: id, output: message(error) })
  } finally {
    set(busy, null)
  }
  // detect rewrites inventory.json, which every other view reads.
  await reload()
}

async function start(signal: AbortSignal): Promise<void> {
  if (startup.delayMs > 0 && !(await after(startup.delayMs, signal))) return
  await reload()
  if (signal.aborted) return
  await startup.nextTask()
  set(contentReady, true)
}

export function setup(ctx: PanelContext): void {
  void start(ctx.signal)
}

function Actions() {
  const running = read(busy)
  return (
    <Toolbar label="fleet commands" gap="xs">
      <Button icon="refresh" variant="ghost" size="sm" disabled={read(loading)} onPress={reload}>
        Refresh
      </Button>
      {ACTION_BUTTONS.map((a) => (
        <Button size="sm" variant="outline" tooltip={a.tooltip} disabled={running !== null} onPress={() => runAction(a.id)}>
          {running === a.id ? `${a.label}…` : a.label}
        </Button>
      ))}
    </Toolbar>
  )
}

function ActionOutput() {
  const result = read(lastAction)
  if (!result) return null
  return (
    <Stack gap="xs">
      <Row justify="between">
        <Text size="xs" weight="semibold" tone={result.ok ? 'success' : 'danger'}>
          {`${result.command}: ${result.ok ? 'done' : 'failed'}`}
        </Text>
        <Button size="xs" variant="ghost" icon="close" onPress={() => set(lastAction, null)}>
          Hide
        </Button>
      </Row>
      <CodeView label="Output" code={result.output || '(no output)'} maxHeight="sm" wrap />
    </Stack>
  )
}

export default function Panel() {
  const data = read(snapshot)
  const error = read(loadError)
  if (!data) {
    return (
      <Stack gap="md">
        <Heading>fleet</Heading>
        {error ? (
          <Callout tone="danger" title="Could not load fleet" icon="error">
            <Text size="xs">{error}</Text>
          </Callout>
        ) : (
          <Spinner label="Loading fleet" />
        )}
        {error ? <Button icon="refresh" onPress={reload}>Try again</Button> : null}
      </Stack>
    )
  }
  const hasProject = data.project !== null
  // Only the open tab's content is built. A components panel renders in a hidden guest frame
  // that Chromium runs at idle process priority, so on a busy machine every millisecond of render
  // work stretches many times over; Orca suspends a panel whose guest misses a 5 s ping window,
  // and building all six tabs at once after the first load did that about half the time.
  const active = read(tab)
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading>fleet</Heading>
        <Text muted size="xs">
          {data.project ? data.project.name : 'no project'} · <RelativeTime at={data.loadedAt} format="long" />
        </Text>
      </Row>
      <Actions />
      <ActionOutput />
      {error ? (
        <Callout tone="warning" title="Refresh failed; showing the last load" icon="warning">
          <Text size="xs">{error}</Text>
        </Callout>
      ) : null}
      {data.projectNote ? <Text muted size="xs">{data.projectNote}</Text> : null}
      {read(contentReady) ? null : <Spinner label="Loading view" />}
      {read(contentReady) ? (
      <Tabs label="fleet views" value={active} onChange={(value) => set(tab, value)}>
        <Tab value="inventory" label="Inventory" icon="bot">
          {active === 'inventory' ? <SectionError section={data.inventory} what="inventory" /> : null}
          {active === 'inventory' && !data.inventory.error ? <InventoryView inventory={data.inventory.data} /> : null}
        </Tab>
        <Tab value="routes" label="Routes" icon="branch">
          {active === 'routes' ? <SectionError section={data.routes} what="route" /> : null}
          {active === 'routes' && data.routes.data ? <RoutesView routes={data.routes.data} /> : null}
        </Tab>
        <Tab value="bench" label="Benchmarks" icon="bar-chart-3">
          {active === 'bench' ? <SectionError section={data.bench} what="bench show" /> : null}
          {active === 'bench' && data.bench.data ? <BenchViewPanel bench={data.bench.data} /> : null}
        </Tab>
        <Tab value="plans" label="Plans" icon="gauge">
          {active === 'plans' ? <SectionError section={data.plans} what="plans" /> : null}
          {active === 'plans' && data.plans.data ? <PlansView plans={data.plans.data} /> : null}
        </Tab>
        <Tab value="work" label="Work" icon="activity">
          {active === 'work' ? <SectionError section={data.work} what="work" /> : null}
          {active === 'work' && data.work.data ? <WorkPanel work={data.work.data} hasProject={hasProject} /> : null}
        </Tab>
        <Tab value="config" label="Config" icon="settings">
          {active === 'config' ? <SectionError section={data.config} what="config" /> : null}
          {active === 'config' && data.config.data ? <ConfigPanel config={data.config.data} hasProject={hasProject} reload={reload} /> : null}
          {active === 'config' && !data.config.data && !data.config.error ? <EmptyState title="No config view" /> : null}
        </Tab>
      </Tabs>
      ) : null}
    </Stack>
  )
}
