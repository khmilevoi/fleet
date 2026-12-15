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
    set(snapshot, await plugin.request('fleet.load', undefined, { timeoutMs: 90_000 }))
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

export function setup(_ctx: PanelContext): void {
  void reload()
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
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading>fleet</Heading>
        <Text muted size="xs">
          {data.project ? data.project.name : 'no project'} · <RelativeTime at={data.loadedAt} format="short" />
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
      <Tabs label="fleet views" value={read(tab)} onChange={(value) => set(tab, value)}>
        <Tab value="inventory" label="Inventory" icon="bot">
          <SectionError section={data.inventory} what="inventory" />
          {data.inventory.error ? null : <InventoryView inventory={data.inventory.data} />}
        </Tab>
        <Tab value="routes" label="Routes" icon="branch">
          <SectionError section={data.routes} what="route" />
          {data.routes.data ? <RoutesView routes={data.routes.data} /> : null}
        </Tab>
        <Tab value="bench" label="Benchmarks" icon="bar-chart-3">
          <SectionError section={data.bench} what="bench show" />
          {data.bench.data ? <BenchViewPanel bench={data.bench.data} /> : null}
        </Tab>
        <Tab value="plans" label="Plans" icon="gauge">
          <SectionError section={data.plans} what="plans" />
          {data.plans.data ? <PlansView plans={data.plans.data} /> : null}
        </Tab>
        <Tab value="work" label="Work" icon="activity">
          <SectionError section={data.work} what="work" />
          {data.work.data ? <WorkPanel work={data.work.data} hasProject={hasProject} /> : null}
        </Tab>
        <Tab value="config" label="Config" icon="settings">
          <SectionError section={data.config} what="config" />
          {data.config.data ? <ConfigPanel config={data.config.data} hasProject={hasProject} reload={reload} /> : null}
          {!data.config.data && !data.config.error ? <EmptyState title="No config view" /> : null}
        </Tab>
      </Tabs>
    </Stack>
  )
}
