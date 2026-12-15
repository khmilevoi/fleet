// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
// Everything here comes from `fleet ... --json`; no key value ever appears in it (fleet stores
// only present/missing and a liveness status).

export type ActionId = 'detect' | 'detect-offline' | 'route' | 'bench-validate' | 'plans-validate'
export type Scope = 'global' | 'project'

export interface Model {
  id: string
  default?: boolean
  efforts?: string[]
}

export interface InventoryEntry {
  kind: 'agent' | 'api'
  billing: string
  tier?: string
  available: boolean
  reason?: string
  orcaAgent?: string
  login?: 'yes' | 'no' | 'unknown'
  loginNote?: string
  models?: Model[]
  modelsError?: string
  keys?: Record<string, 'present' | 'missing'>
  liveness?: { status: string; http?: number; detail?: string }
}

export interface Inventory {
  detectedAt: string
  resources: Record<string, InventoryEntry>
  ignoredAgents: string[]
  changes: { added: Record<string, string[]>; removed: Record<string, string[]> }
}

export interface Candidate {
  ref: string
  resource: string
  model: string | null
  kind: string
  billing: string
  quality: number | null
  effort: string | null
  notes: string[]
}

export interface Route {
  class: string
  role?: string
  candidates: Candidate[]
  excluded: { ref: string; reason: string }[]
  staleScores: number
}

export interface BenchView {
  file: string
  seed: boolean
  maxAgeDays: number
  sources: { id: string; url: string; fetched: string; metric: string | null; classes: string[]; scores: number; stale: number }[]
  coverage: Record<string, { models: number; scores: number; stale: number; sources: string[] }>
  uncovered: string[]
  stale: number
  errors: string[]
  warnings: string[]
  unmapped: string[]
}

export interface PlanEntry {
  plan: string
  provider: string
  resource: string
  price_month_usd: number
  model: string
  api_equivalent_usd: number
  multiplier: number
  source: string
  date: string
}

export interface ConfigLayer {
  name: 'defaults' | Scope
  file: string | null
  exists: boolean
  text?: string
  data?: unknown
  errors?: string[]
  warnings?: string[]
}

export interface ConfigView {
  home: string
  projectDir: string | null
  layers: ConfigLayer[]
}

export interface WorkView {
  runsDir: string
  grillDir: string | null
  runs: { file: string; name: string; created: string; cls: string | null; route: string | null }[]
  grills: {
    slug: string
    dir: string
    created?: string | null
    cls?: string | null
    author?: string | null
    round?: number | null
    rounds?: number | null
    phase?: string | null
    stopReason?: string | null
    workers?: number
    error?: string
  }[]
}

export interface Section<T> {
  data: T | null
  error: string | null
}

export interface Snapshot {
  loadedAt: number
  project: { path: string; name: string } | null
  projectNote: string | null
  inventory: Section<Inventory | null>
  routes: Section<Route[]>
  bench: Section<BenchView>
  plans: Section<PlanEntry[]>
  config: Section<ConfigView>
  work: Section<WorkView>
}

export interface ActionResult {
  ok: boolean
  command: string
  output: string
}

export interface ConfigCheck {
  ok: boolean
  file: string | null
  errors: string[]
  warnings: string[]
  diff: string
  changed: boolean
}

export interface ConfigSave {
  ok: boolean
  file: string | null
  backup: string | null
  errors: string[]
}

declare module 'orca' {
  interface PluginRequests {
    /** Every view at once, from the fleet CLI's read-only JSON commands. */
    'fleet.load': { output: Snapshot }
    /** One of the safe commands; nothing that starts workers or spends limits. */
    'fleet.action': { input: { action: ActionId }; output: ActionResult }
    /** Parses and checks a config draft, and diffs it against the file. Writes nothing. */
    'fleet.config.check': { input: { scope: Scope; text: string }; output: ConfigCheck }
    /** Validates again, keeps <file>.bak, then writes the draft (fleet config write). */
    'fleet.config.save': { input: { scope: Scope; text: string }; output: ConfigSave }
  }
}
