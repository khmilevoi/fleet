// The read-only views of the panel, one per tab. Each takes the data the worker loaded.
import {
  Badge,
  Callout,
  Code,
  Collapsible,
  EmptyState,
  KeyValue,
  read,
  RelativeTime,
  set,
  Stack,
  Table,
  Text,
  atom,
  type TableRow
} from 'orca'
import type { BenchView, Inventory, PlanEntry, Route, Section, WorkView } from './protocol.ts'

/** Route classes whose candidate tables are open; closed ones build no tables (see panel.tsx). */
export const openRoutes = atom<string[]>([])

export function SectionError({ section, what }: { section: Section<unknown>; what: string }) {
  if (!section.error) return null
  return (
    <Callout tone="danger" title={`fleet ${what} failed`} icon="error">
      <Text size="xs">{section.error}</Text>
    </Callout>
  )
}

function installed(reason: string | undefined): string {
  if (!reason) return 'yes'
  if (reason.startsWith('not installed')) return 'no'
  if (reason.startsWith('Orca unavailable')) return 'unknown'
  return 'yes'
}

export function InventoryView({ inventory }: { inventory: Inventory | null }) {
  if (!inventory) {
    return <EmptyState icon="search" title="No inventory yet" description="Press Detect (or Detect offline) to build inventory.json." />
  }
  const entries = Object.entries(inventory.resources)
  const agents: TableRow[] = entries
    .filter(([, e]) => e.kind === 'agent')
    .map(([id, e]) => ({
      key: id,
      cells: {
        resource: id,
        installed: installed(e.reason),
        login: e.login ?? 'unknown',
        models: (e.models ?? []).length,
        default: (e.models ?? []).find((m) => m.default)?.id ?? '',
        status: e.available ? 'available' : e.reason ?? 'unavailable'
      }
    }))
  const apis: TableRow[] = entries
    .filter(([, e]) => e.kind === 'api')
    .map(([id, e]) => ({
      key: id,
      cells: {
        resource: id,
        keys: Object.entries(e.keys ?? {}).map(([name, state]) => `${name} ${state}`).join(', '),
        liveness: e.liveness ? `${e.liveness.status}${e.liveness.http ? ` (${e.liveness.http})` : ''}` : '',
        status: e.available ? 'available' : e.reason ?? 'unavailable'
      }
    }))
  const changes = [
    ...Object.entries(inventory.changes?.added ?? {}).map(([id, models]) => `New on ${id}: ${models.join(', ')}`),
    ...Object.entries(inventory.changes?.removed ?? {}).map(([id, models]) => `Vanished on ${id}: ${models.join(', ')}`)
  ]
  return (
    <Stack gap="md">
      <Text muted size="xs">
        Detected <RelativeTime at={Date.parse(inventory.detectedAt)} format="long" />{` · ${inventory.detectedAt}`}
      </Text>
      <Table
        label="Agents"
        columns={[
          { key: 'resource', label: 'Agent' },
          { key: 'installed', label: 'Installed', width: 'xs' },
          { key: 'login', label: 'Login', width: 'xs' },
          { key: 'models', label: 'Models', width: 'xs', align: 'end' },
          { key: 'default', label: 'Default model', hideBelow: 'md' },
          { key: 'status', label: 'Status', hideBelow: 'sm' }
        ]}
        rows={agents}
        emptyText="No agents configured"
      />
      <Table
        label="APIs"
        columns={[
          { key: 'resource', label: 'API' },
          { key: 'keys', label: 'Key' },
          { key: 'liveness', label: 'Liveness', hideBelow: 'sm' },
          { key: 'status', label: 'Status', hideBelow: 'md' }
        ]}
        rows={apis}
        emptyText="No APIs configured"
      />
      <Text muted size="xs">Keys show only present or missing; fleet never stores or prints a key value.</Text>
      {inventory.ignoredAgents.length ? (
        <Text muted size="xs">Ignored Orca agents (not configured): {inventory.ignoredAgents.join(', ')}</Text>
      ) : null}
      {changes.length ? (
        <Callout tone="accent" title="Model changes since the previous detect" icon="info">
          <Text size="xs">{changes.join('\n')}</Text>
        </Callout>
      ) : null}
    </Stack>
  )
}

function percent(quality: number | null): string {
  return quality === null ? '—' : `${(quality * 100).toFixed(1)}%`
}

export function RoutesView({ routes }: { routes: Route[] }) {
  if (!routes.length) return <EmptyState icon="branch" title="No routes" />
  const open = read(openRoutes)
  return (
    <Stack gap="sm">
      {routes.map((route) => {
        const key = route.role ? `${route.class}/${route.role}` : route.class
        const first = route.candidates[0]
        const title = route.role ? `${route.class} (role ${route.role})` : route.class
        const description = first ? `1. ${first.ref}${first.effort ? `@${first.effort}` : ''}` : 'no available candidate'
        return (
          <Collapsible
            title={title}
            description={description}
            open={open.includes(key)}
            onChange={(next) => set(openRoutes, next ? [...open, key] : open.filter((k) => k !== key))}
          >
            {open.includes(key) ? (
              <Stack gap="sm">
                <Table
                  label={`Candidates for ${route.class}`}
                  columns={[
                    { key: 'rank', label: '#', width: 'xs', align: 'end' },
                    { key: 'ref', label: 'Candidate' },
                    { key: 'quality', label: 'Quality', width: 'xs', align: 'end', hideBelow: 'sm' },
                    { key: 'why', label: 'Why here', hideBelow: 'md' }
                  ]}
                  rows={route.candidates.map((c, i) => ({
                    key: `${c.ref}#${i}`,
                    cells: {
                      rank: i + 1,
                      ref: `${c.ref}${c.effort ? `@${c.effort}` : ''}`,
                      quality: percent(c.quality),
                      why: c.notes.join('; ')
                    }
                  }))}
                  emptyText="No available candidate"
                />
                {route.excluded.length ? (
                  <Table
                    label={`Excluded from ${route.class}`}
                    columns={[
                      { key: 'ref', label: 'Excluded' },
                      { key: 'reason', label: 'Why' }
                    ]}
                    rows={route.excluded.map((x, i) => ({ key: `${x.ref}#${i}`, cells: { ref: x.ref, reason: x.reason } }))}
                  />
              ) : null}
              {route.staleScores ? <Text muted size="xs">{route.staleScores} stale score(s) ignored</Text> : null}
            </Stack>
            ) : null}
          </Collapsible>
        )
      })}
    </Stack>
  )
}

export function BenchViewPanel({ bench }: { bench: BenchView }) {
  return (
    <Stack gap="md">
      <KeyValue
        items={[
          { label: 'File', value: bench.file, code: true },
          { label: 'Source', value: bench.seed ? 'shipped seed (run bench refresh to install)' : 'installed' },
          { label: 'Stale after', value: `${bench.maxAgeDays} days` },
          { label: 'Stale scores', value: bench.stale, tone: bench.stale ? 'warning' : 'neutral' }
        ]}
      />
      {bench.errors.length ? (
        <Callout tone="danger" title="The benchmarks file is invalid" icon="error">
          <Text size="xs">{bench.errors.join('\n')}</Text>
        </Callout>
      ) : null}
      <Table
        label="Sources"
        columns={[
          { key: 'id', label: 'Source' },
          { key: 'fetched', label: 'Fetched', width: 'sm' },
          { key: 'scores', label: 'Scores', width: 'xs', align: 'end' },
          { key: 'stale', label: 'Stale', width: 'xs', align: 'end', hideBelow: 'sm' },
          { key: 'classes', label: 'Classes', hideBelow: 'md' }
        ]}
        rows={bench.sources.map((s) => ({
          key: s.id,
          cells: { id: s.id, fetched: s.fetched, scores: s.scores, stale: s.stale, classes: s.classes.join(', ') }
        }))}
        emptyText="No sources"
      />
      <Table
        label="Coverage per class"
        columns={[
          { key: 'cls', label: 'Class' },
          { key: 'models', label: 'Models', width: 'xs', align: 'end' },
          { key: 'scores', label: 'Scores', width: 'xs', align: 'end' },
          { key: 'stale', label: 'Stale', width: 'xs', align: 'end', hideBelow: 'sm' },
          { key: 'sources', label: 'Sources', hideBelow: 'md' }
        ]}
        rows={Object.entries(bench.coverage).map(([cls, c]) => ({
          key: cls,
          cells: { cls, models: c.models, scores: c.scores, stale: c.stale, sources: c.sources.join(', ') }
        }))}
      />
      {bench.uncovered.length ? (
        <Text muted size="xs">No fresh scores (routing falls back to preference order): {bench.uncovered.join(', ')}</Text>
      ) : null}
      {bench.unmapped.length ? (
        <Text muted size="xs">Leaderboard names without an alias: {bench.unmapped.join('; ')}</Text>
      ) : null}
    </Stack>
  )
}

export function PlansView({ plans }: { plans: PlanEntry[] }) {
  if (!plans.length) return <EmptyState icon="gauge" title="No plan measurements" />
  return (
    <Stack gap="sm">
      <Table
        label="Subscription value"
        columns={[
          { key: 'plan', label: 'Plan' },
          { key: 'model', label: 'Model', hideBelow: 'sm' },
          { key: 'price', label: '$/month', width: 'xs', align: 'end' },
          { key: 'api', label: 'API value', width: 'sm', align: 'end', hideBelow: 'md' },
          { key: 'multiplier', label: 'x', width: 'xs', align: 'end' },
          { key: 'date', label: 'Date', width: 'sm', hideBelow: 'md' }
        ]}
        rows={plans.map((p, i) => ({
          key: `${p.plan}/${p.model}#${i}`,
          cells: {
            plan: p.plan,
            model: p.model,
            price: p.price_month_usd,
            api: p.api_equivalent_usd,
            multiplier: p.multiplier,
            date: p.date
          }
        }))}
      />
      <Text muted size="xs">
        What each plan's limit is worth at API prices. Set your plan as <Code>{'resources.<id>.tier'}</Code> in the config tab.
      </Text>
    </Stack>
  )
}

export function WorkPanel({ work, hasProject }: { work: WorkView; hasProject: boolean }) {
  return (
    <Stack gap="md">
      <Table
        label="fleet run specs"
        columns={[
          { key: 'created', label: 'Started', width: 'md' },
          { key: 'name', label: 'Task' },
          { key: 'cls', label: 'Class', width: 'sm', hideBelow: 'sm' },
          { key: 'route', label: 'Route', hideBelow: 'md' }
        ]}
        rows={work.runs.map((r) => ({
          key: r.file,
          cells: { created: { type: 'relative', at: Date.parse(r.created), format: 'long' }, name: r.name, cls: r.cls, route: r.route }
        }))}
        emptyText={`No specs in ${work.runsDir}`}
        maxHeight="md"
      />
      {hasProject ? (
        <Table
          label="Grill logs"
          columns={[
            { key: 'slug', label: 'Grill' },
            { key: 'phase', label: 'Phase', width: 'sm' },
            { key: 'round', label: 'Round', width: 'xs', hideBelow: 'sm' },
            { key: 'stop', label: 'Stopped', hideBelow: 'md' }
          ]}
          rows={work.grills.map((g) => ({
            key: g.dir,
            cells: {
              slug: g.slug,
              phase: g.error ?? g.phase ?? '',
              round: g.round ? `${g.round}/${g.rounds ?? '?'}` : '',
              stop: g.stopReason ?? ''
            }
          }))}
          emptyText={`No grill logs in ${work.grillDir}`}
          maxHeight="md"
        />
      ) : (
        <Text muted size="xs">Focus a local workspace to see its grill logs.</Text>
      )}
      <Text muted size="xs">
        Read-only: start runs and grills from an agent with <Badge>fleet run</Badge> or <Badge>fleet grill</Badge>.
      </Text>
    </Stack>
  )
}
