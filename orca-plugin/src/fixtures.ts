// A fleet snapshot with fake values, shared by the panel tests and `orca plugin check`.
import type { Snapshot } from './protocol.ts'

const NOW = Date.parse('2026-12-15T09:00:00Z')

export const SNAPSHOT: Snapshot = {
  loadedAt: NOW,
  project: { path: 'C:/work/game', name: 'game' },
  projectNote: null,
  inventory: {
    error: null,
    data: {
      detectedAt: '2026-12-15T08:55:00.000Z',
      resources: {
        claude: {
          kind: 'agent',
          billing: 'subscription',
          available: true,
          orcaAgent: 'claude',
          login: 'yes',
          models: [{ id: 'claude-opus-5-5', default: true }, { id: 'claude-sonnet-5-5' }]
        },
        codex: { kind: 'agent', billing: 'subscription', available: false, reason: 'not installed in Orca (codex)' },
        openai: {
          kind: 'api',
          billing: 'pay-per-call',
          available: true,
          keys: { OPENAI_API_KEY: 'present' },
          liveness: { status: 'ok', http: 200 }
        },
        pixellab: { kind: 'api', billing: 'pay-per-call', available: false, reason: 'key missing', keys: { PIXELLAB_API_KEY: 'missing' } }
      },
      ignoredAgents: ['gemini'],
      changes: { added: { claude: ['claude-sonnet-5-5'] }, removed: {} }
    }
  },
  routes: {
    error: null,
    data: [
      {
        class: 'implement',
        candidates: [
          {
            ref: 'claude/claude-opus-5-5',
            resource: 'claude',
            model: 'claude-opus-5-5',
            kind: 'agent',
            billing: 'subscription',
            quality: 1,
            effort: null,
            notes: ['quality 100.0% of leader (swe 80)', 'within 5% margin of best', 'subscription']
          }
        ],
        excluded: [{ ref: 'codex', reason: 'not installed in Orca (codex)' }],
        staleScores: 0
      },
      {
        class: 'sprite.pixel',
        candidates: [],
        excluded: [{ ref: 'pixellab', reason: 'key missing' }],
        staleScores: 0
      }
    ]
  },
  bench: {
    error: null,
    data: {
      file: 'C:/fleet/data/benchmarks.json',
      seed: true,
      maxAgeDays: 365,
      sources: [{ id: 'swe', url: 'https://example.test/swe', fetched: '2026-12-01', metric: 'resolved', classes: ['implement'], scores: 2, stale: 0 }],
      coverage: {
        implement: { models: 2, scores: 2, stale: 0, sources: ['swe'] },
        'sprite.pixel': { models: 0, scores: 0, stale: 0, sources: [] }
      },
      uncovered: ['sprite.pixel'],
      stale: 0,
      errors: [],
      warnings: [],
      unmapped: []
    }
  },
  plans: {
    error: null,
    data: [
      {
        plan: 'claude-max',
        provider: 'anthropic',
        resource: 'claude',
        price_month_usd: 200,
        model: 'claude-opus-5-5',
        api_equivalent_usd: 2000,
        multiplier: 10,
        source: 'https://example.test/plans',
        date: '2026-12-01'
      }
    ]
  },
  config: {
    error: null,
    data: {
      home: 'H',
      projectDir: 'C:/work/game',
      layers: [
        { name: 'defaults', file: null, exists: true, data: { routing: { margin: 0.05, maxAgeDays: 365 } } },
        { name: 'global', file: 'H/config.toml', exists: true, text: '[routing]\nmargin = 0.05\n', data: {}, errors: [], warnings: [] },
        { name: 'project', file: 'C:/work/game/.agents/fleet.toml', exists: false }
      ]
    }
  },
  work: {
    error: null,
    data: {
      runsDir: 'H/runs',
      grillDir: 'C:/work/game/.agents/fleet/grill',
      runs: [{ file: 'H/runs/20261215T080000-fix-login.md', name: 'fix-login', created: '2026-12-15T08:00:00Z', cls: 'implement', route: 'claude/claude-opus-5-5' }],
      grills: [{ slug: 'spec', dir: 'C:/work/game/.agents/fleet/grill/spec', phase: 'review', round: 1, rounds: 3, stopReason: null }]
    }
  }
}
