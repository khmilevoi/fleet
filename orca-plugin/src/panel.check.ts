// `orca plugin check` renders the panel once per scenario, with stand-in worker answers.
import { defineCheck } from 'orca/testing'
import { SNAPSHOT } from './fixtures.ts'

export default defineCheck({
  loaded: { requests: { 'fleet.load': () => SNAPSHOT } },
  empty: {
    requests: {
      'fleet.load': () => ({
        ...SNAPSHOT,
        project: null,
        projectNote: 'No workspace is focused: project config and grill logs are not shown.',
        inventory: { data: null, error: null }
      })
    }
  },
  failed: {
    requests: {
      'fleet.load': () => {
        throw new Error('fleet did not finish within 60 s')
      }
    }
  }
})
