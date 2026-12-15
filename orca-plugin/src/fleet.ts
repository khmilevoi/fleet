// Runs the fleet CLI that ships in the same install (bin/fleet.js at the repository root), so
// the panel and the CLI always have the same version. Only this file starts processes.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ActionId } from './protocol.ts'

export interface RunResult {
  code: number | null
  stdout: string
  stderr: string
}

export type Runner = (args: string[], options: { cwd: string; timeoutMs: number }) => Promise<RunResult>

/** The commands the panel may run. Nothing here starts workers or spends limits. */
export const ACTIONS: Record<ActionId, string[]> = {
  detect: ['detect'],
  'detect-offline': ['detect', '--offline'],
  route: ['route'],
  'bench-validate': ['bench', 'validate'],
  'plans-validate': ['plans', 'validate'],
}

// Command -> subcommands the plugin may run ('' is none). run, grill and exec are never here;
// neither are bench refresh and plans refresh, which replace the active data files.
const ALLOWED: Record<string, string[]> = {
  inventory: [''],
  detect: [''],
  route: [''],
  work: [''],
  bench: ['show', 'validate'],
  plans: ['', 'validate'],
  config: ['', 'show', 'validate', 'write'],
}
const OUTPUT_LIMIT = 64 * 1024

export function fleetBin(): string {
  return fileURLToPath(new URL('../../bin/fleet.js', import.meta.url))
}

/** Refuses anything outside the commands this plugin is allowed to run. */
export function assertAllowed(args: readonly string[]): void {
  const command = args[0] ?? ''
  const sub = args[1] && !args[1].startsWith('--') ? args[1] : ''
  const subs = Object.prototype.hasOwnProperty.call(ALLOWED, command) ? ALLOWED[command] : null
  if (!subs || !subs.includes(sub)) throw new Error(`fleet ${[command, sub].filter(Boolean).join(' ')} is not allowed from the panel`)
}

function collect(child: ReturnType<typeof spawn>, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`fleet did not finish within ${Math.round(timeoutMs / 1000)} s`))
    }, timeoutMs)
    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString()
    })
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })
}

/**
 * Starts `node bin/fleet.js <args>`. Node comes from PATH (fleet needs Node 20+); when it is not
 * there, the host's own runtime runs the script as Node.
 */
export const nodeRunner: Runner = async (args, { cwd, timeoutMs }) => {
  assertAllowed(args)
  const script = [fleetBin(), ...args]
  const options = { cwd, env: { ...process.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  try {
    return await collect(spawn('node', script, options), timeoutMs)
  } catch (error) {
    if ((error as { code?: string }).code !== 'ENOENT') throw error
    const env = { ...process.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) }
    return await collect(spawn(process.execPath, script, { ...options, env }), timeoutMs)
  }
}

export function trimOutput(text: string): string {
  return text.length > OUTPUT_LIMIT ? `${text.slice(0, OUTPUT_LIMIT)}\n… (output cut at 64 KiB)` : text
}

/** A line diff of two texts: unchanged lines start with two spaces, removed with "- ", added with "+ ". */
export function lineDiff(before: string, after: string): string {
  const a = before === '' ? [] : before.replace(/\n$/, '').split('\n')
  const b = after === '' ? [] : after.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
  const rows = a.length + 1
  const cols = b.length + 1
  const lcs: number[] = new Array(rows * cols).fill(0)
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i * cols + j] = a[i] === b[j] ? lcs[(i + 1) * cols + j + 1] + 1 : Math.max(lcs[(i + 1) * cols + j], lcs[i * cols + j + 1])
    }
  }
  const out: string[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(`  ${a[i]}`)
      i += 1
      j += 1
    } else if (i < a.length && (j === b.length || lcs[(i + 1) * cols + j] >= lcs[i * cols + j + 1])) {
      out.push(`- ${a[i]}`)
      i += 1
    } else {
      out.push(`+ ${b[j]}`)
      j += 1
    }
  }
  return out.join('\n')
}

export function joinPath(...parts: string[]): string {
  return join(...parts)
}
